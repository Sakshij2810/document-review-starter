import { Router } from "express";
import multer from "multer";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import pool from "../db/client.js";
import { extractionQueue } from "../queue.js";

export const documentRouter = Router();

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 20 * 1024 * 1024 },
  fileFilter: (_req, file, callback) => {
    callback(null, file.mimetype === "application/pdf");
  }
});

async function createVersion(
  documentId: string,
  file: Express.Multer.File,
  documentType: string,
  name: string,
  isNew: boolean
) {
  const uploadDir = path.resolve(process.cwd(), "uploads");
  await mkdir(uploadDir, { recursive: true });

  const id = randomUUID();
  const storagePath = path.join(uploadDir, `${id}.pdf`);
  const hash = createHash("sha256").update(file.buffer).digest("hex");

  if (file.buffer.subarray(0, 5).toString() !== "%PDF-") {
    throw new Error("Uploaded file is not a valid PDF");
  }

  await writeFile(storagePath, file.buffer);

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    let versionNumber = 1;

    if (!isNew) {
      const lock = await client.query(
        "SELECT id FROM documents WHERE id = $1 FOR UPDATE",
        [documentId]
      );
      if (!lock.rowCount) throw new Error("Document not found");

      const latest = await client.query(
        "SELECT COALESCE(MAX(version_number), 0) + 1 AS next FROM document_versions WHERE document_id = $1",
        [documentId]
      );
      versionNumber = Number(latest.rows[0].next);
    } else {
      await client.query(
        "INSERT INTO documents (id, name, document_type) VALUES ($1,$2,$3)",
        [documentId, name, documentType]
      );
    }

    const version = await client.query(
      `INSERT INTO document_versions (
        id, document_id, version_number, original_filename,
        storage_path, file_size_bytes, file_sha256
      ) VALUES ($1,$2,$3,$4,$5,$6,$7)
      RETURNING id`,
      [id, documentId, versionNumber, file.originalname, storagePath, file.size, hash]
    );

    await client.query(
      "UPDATE documents SET current_version_id = $2, updated_at = NOW() WHERE id = $1",
      [documentId, id]
    );

    await client.query(
      "INSERT INTO extraction_jobs (document_version_id) VALUES ($1)",
      [id]
    );

    await client.query(
      `INSERT INTO outbox_events (event_type, aggregate_id, payload)
       VALUES ('document.extraction.requested', $1, $2)`,
      [id, JSON.stringify({ versionId: id })]
    );

    await client.query("COMMIT");

    try {
      await extractionQueue.add(
        "extract",
        { versionId: id },
        { jobId: id, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 100, removeOnFail: false }
      );
      await pool.query(
        "UPDATE outbox_events SET published_at = NOW() WHERE aggregate_id = $1 AND published_at IS NULL",
        [id]
      );
    } catch (error) {
      console.error("Queue publish deferred to recovery:", error);
    }

    return { documentId, versionId: version.rows[0].id, versionNumber };
  } catch (error) {
    await client.query("ROLLBACK");
    throw error;
  } finally {
    client.release();
  }
}

documentRouter.post("/", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "A PDF file is required (field: file)" });
      return;
    }

    const documentId = randomUUID();
    const result = await createVersion(
      documentId,
      req.file,
      String(req.body.documentType || "general"),
      String(req.body.name || req.file.originalname),
      true
    );

    res.status(202).json({ status: "queued", ...result });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Upload failed" });
  }
});

documentRouter.post("/:id/versions", upload.single("file"), async (req, res) => {
  try {
    if (!req.file) {
      res.status(400).json({ error: "A PDF file is required (field: file)" });
      return;
    }

    const document = await pool.query(
      "SELECT document_type, name FROM documents WHERE id = $1",
      [req.params.id]
    );

    if (!document.rowCount) {
      res.status(404).json({ error: "Document not found" });
      return;
    }

    const result = await createVersion(
      String(req.params.id),
      req.file,
      document.rows[0].document_type,
      document.rows[0].name,
      false
    );

    res.status(202).json({ status: "queued", ...result });
  } catch (error) {
    res.status(400).json({ error: error instanceof Error ? error.message : "Version upload failed" });
  }
});

documentRouter.get("/:id", async (req, res) => {
  const result = await pool.query(
    `SELECT d.id, d.name, d.document_type, d.created_at,
            v.id AS version_id, v.version_number, v.status,
            v.original_filename, v.error_message,
            v.extraction_started_at, v.extraction_completed_at
     FROM documents d
     LEFT JOIN document_versions v ON v.id = d.current_version_id
     WHERE d.id = $1`,
    [req.params.id]
  );

  if (!result.rowCount) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  const document = result.rows[0];
  const values = document.version_id
    ? await pool.query(
        `SELECT id, field_key, field_label, value, evidence_quote,
                evidence_valid, gap_reason, review_status,
                previous_value, previous_evidence_quote, carried_over_from_id
         FROM extracted_values WHERE document_version_id = $1
         ORDER BY field_key`,
        [document.version_id]
      )
    : { rows: [] };

  res.json({ ...document, values: values.rows });
});

documentRouter.get("/:id/progress", async (req, res) => {
  const result = await pool.query(
    `SELECT v.status,
      COUNT(ev.id)::int AS total,
      COUNT(ev.id) FILTER (WHERE ev.review_status = 'pending')::int AS pending,
      COUNT(ev.id) FILTER (WHERE ev.review_status = 'approved')::int AS approved,
      COUNT(ev.id) FILTER (WHERE ev.review_status = 'corrected')::int AS corrected,
      COUNT(ev.id) FILTER (WHERE ev.review_status = 'carried_over')::int AS carried_over
     FROM documents d
     JOIN document_versions v ON v.id = d.current_version_id
     LEFT JOIN extracted_values ev ON ev.document_version_id = v.id
     WHERE d.id = $1
     GROUP BY v.id`,
    [req.params.id]
  );

  if (!result.rowCount) {
    res.status(404).json({ error: "Document not found" });
    return;
  }

  res.json(result.rows[0]);
});

documentRouter.post("/values/:id/review", async (req, res) => {
  const { action, value, comment } = req.body ?? {};

  if (!["approved", "corrected"].includes(action)) {
    res.status(400).json({ error: "action must be approved or corrected" });
    return;
  }

  if (action === "corrected" && value === undefined) {
    res.status(400).json({ error: "Corrected value is required" });
    return;
  }

  const client = await pool.connect();

  try {
    await client.query("BEGIN");

    const current = await client.query(
      "SELECT * FROM extracted_values WHERE id = $1 FOR UPDATE",
      [req.params.id]
    );

    if (!current.rowCount) {
      await client.query("ROLLBACK");
      res.status(404).json({ error: "Extracted value not found" });
      return;
    }

    const row = current.rows[0];
    const updatedValue = action === "corrected" ? value : row.value;

    await client.query(
      `INSERT INTO value_reviews (
        extracted_value_id, action, original_value, corrected_value, comment
      ) VALUES ($1,$2,$3,$4,$5)`,
      [
        row.id,
        action,
        JSON.stringify(row.value),
        action === "corrected" ? JSON.stringify(value) : null,
        comment || null
      ]
    );

    const updated = await client.query(
      `UPDATE extracted_values
       SET value = $2, review_status = $3, updated_at = NOW()
       WHERE id = $1 RETURNING *`,
      [row.id, JSON.stringify(updatedValue), action]
    );

    await client.query("COMMIT");
    res.json(updated.rows[0]);
  } catch (error) {
    await client.query("ROLLBACK");
    res.status(500).json({ error: error instanceof Error ? error.message : "Review failed" });
  } finally {
    client.release();
  }
});
