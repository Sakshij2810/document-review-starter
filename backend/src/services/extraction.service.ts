import { GoogleGenAI } from "@google/genai";
import { PDFParse } from "pdf-parse";
import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import pool from "../db/client.js";
import { env } from "../config/env.js";

const ai = new GoogleGenAI({ apiKey: env.GEMINI_API_KEY });

export async function extractDocument(versionId: string, finalAttempt = true): Promise<void> {
  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const result = await client.query(
      `SELECT v.*, d.document_type
       FROM document_versions v
       JOIN documents d ON d.id = v.document_id
       WHERE v.id = $1 FOR UPDATE OF v`,
      [versionId]
    );

    if (!result.rowCount) throw new Error("Document version not found");

    const version = result.rows[0];

    if (version.status === "extracted") {
      await client.query("COMMIT");
      return;
    }

    await client.query(
      `UPDATE document_versions
       SET status = 'extracting', attempt_count = attempt_count + 1,
           extraction_started_at = NOW(), error_message = NULL
       WHERE id = $1`,
      [versionId]
    );

    await client.query(
      `UPDATE extraction_jobs
       SET status = 'extracting', attempt_count = attempt_count + 1,
           started_at = NOW(), updated_at = NOW()
       WHERE document_version_id = $1`,
      [versionId]
    );

    await client.query("COMMIT");

    const buffer = await readFile(version.storage_path);
    const parser = new PDFParse({ data: buffer });

    let text: string;
    try {
      const parsed = await parser.getText();
      text = parsed.text;
    } finally {
      await parser.destroy();
    }

    if (!text.trim()) throw new Error("No readable text found in PDF");

    const prompt = `
You are a precise document data extraction system.

Document type: ${version.document_type}

Extract relevant fields from this document. Return JSON with this exact structure:
{
  "fields": [
    {
      "key": "stable_snake_case_key",
      "label": "Human readable label",
      "value": "extracted value or null",
      "evidenceQuote": "exact verbatim quote from document or null",
      "missingReason": "reason if value is missing or evidence unavailable"
    }
  ]
}

Rules:
- Extract only information explicitly present in the document.
- Never infer or invent values.
- Every non-null value must have an exact evidenceQuote copied from the document.
- Quotes must be short, exact substrings.
- For missing fields, return null value and explain why.
- Include relevant fields for the document type.
- Return JSON only.

DOCUMENT TEXT:
${text.slice(0, 100000)}
`;

    const response = await ai.models.generateContent({
      model: env.GEMINI_MODEL,
      contents: prompt,
      config: { responseMimeType: "application/json" }
    });

    const raw = response.text ?? "";
    const parsed = JSON.parse(raw) as {
      fields?: Array<{
        key: string;
        label: string;
        value: unknown;
        evidenceQuote: string | null;
        missingReason?: string;
      }>;
    };

    if (!Array.isArray(parsed.fields)) {
      throw new Error("Gemini returned an invalid extraction structure");
    }

    const previous = await pool.query(
      `SELECT ev.*
       FROM extracted_values ev
       JOIN document_versions pv ON pv.id = ev.document_version_id
       WHERE pv.document_id = $1 AND pv.version_number < $2
       ORDER BY pv.version_number DESC`,
      [version.document_id, version.version_number]
    );

    const previousByKey = new Map<string, typeof previous.rows[number]>();
    for (const row of previous.rows) {
      if (!previousByKey.has(row.field_key)) previousByKey.set(row.field_key, row);
    }

    const writeClient = await pool.connect();

    try {
      await writeClient.query("BEGIN");

      for (const field of parsed.fields) {
        if (!field.key || !field.label) continue;

        const quote = field.evidenceQuote?.trim() || null;
        const valid = Boolean(
          field.value !== null &&
          field.value !== undefined &&
          quote &&
          text.includes(quote)
        );

        const value = valid ? field.value : null;
        const fingerprint = valid
          ? createHash("sha256")
              .update(quote!)
              .digest("hex")
          : null;

        const old = previousByKey.get(field.key);
        const unchanged = Boolean(
          old &&
          old.evidence_fingerprint &&
          old.evidence_fingerprint === fingerprint
        );

        const carry = unchanged &&
          ["approved", "corrected", "carried_over"].includes(old.review_status);

        await writeClient.query(
          `INSERT INTO extracted_values (
            document_version_id, field_key, field_label, value,
            evidence_quote, evidence_valid, gap_reason, evidence_fingerprint,
            review_status, carried_over_from_id, previous_value,
            previous_evidence_quote
          ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
          ON CONFLICT (document_version_id, field_key) DO NOTHING`,
          [
            versionId,
            field.key,
            field.label,
            JSON.stringify(value),
            valid ? quote : null,
            valid,
            valid ? null : (field.missingReason || "Missing or invalid evidence quote"),
            fingerprint,
            carry ? "carried_over" : "pending",
            carry ? old.id : null,
            old ? JSON.stringify(old.value) : null,
            old?.evidence_quote ?? null
          ]
        );
      }

      await writeClient.query(
        `UPDATE document_versions
         SET status = 'extracted', extracted_text = $2,
             extraction_prompt = $3, raw_llm_response = $4,
             extraction_completed_at = NOW(), error_message = NULL
         WHERE id = $1`,
        [versionId, text, prompt, JSON.stringify(parsed)]
      );

      await writeClient.query(
        `UPDATE extraction_jobs
         SET status = 'completed', completed_at = NOW(),
             updated_at = NOW(), last_error = NULL
         WHERE document_version_id = $1`,
        [versionId]
      );

      await writeClient.query("COMMIT");
    } catch (error) {
      await writeClient.query("ROLLBACK");
      throw error;
    } finally {
      writeClient.release();
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : "Extraction failed";

    const nextStatus = finalAttempt ? "failed" : "queued";

    await pool.query(
      `UPDATE document_versions
       SET status = $2, error_message = $3
       WHERE id = $1`,
      [versionId, nextStatus, message]
    );

    await pool.query(
      `UPDATE extraction_jobs
       SET status = $2, last_error = $3, updated_at = NOW()
       WHERE document_version_id = $1`,
      [versionId, nextStatus, message]
    );

    throw error;
  } finally {
    client.release();
  }
}
