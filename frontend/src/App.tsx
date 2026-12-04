import { useCallback, useEffect, useState } from "react";

const API = "http://localhost:4000";

type Field = {
  id: string;
  field_key: string;
  field_label: string;
  value: unknown;
  evidence_quote: string | null;
  evidence_valid: boolean;
  gap_reason: string | null;
  review_status: string;
  previous_value: unknown;
  previous_evidence_quote: string | null;
};

type DocumentData = {
  id: string;
  name: string;
  document_type: string;
  version_id: string;
  version_number: number;
  status: string;
  error_message: string | null;
  values: Field[];
};

type Progress = {
  total: number;
  pending: number;
  approved: number;
  corrected: number;
  carried_over: number;
};

const inputClass =
  "w-full rounded-xl border border-white/10 bg-[#0b1220] px-4 py-3 text-sm text-slate-100 outline-none transition placeholder:text-slate-600 focus:border-lime-300/60 focus:ring-2 focus:ring-lime-300/10";

const labelClass = "grid gap-2 text-xs font-semibold text-slate-400";

const primaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl bg-lime-300 px-5 py-3 text-sm font-bold text-slate-950 transition hover:bg-lime-200 disabled:cursor-not-allowed disabled:opacity-40";

const secondaryButton =
  "inline-flex items-center justify-center gap-2 rounded-xl border border-white/10 bg-white/5 px-4 py-3 text-sm font-semibold text-slate-200 transition hover:bg-white/10";

function StatusBadge({ status }: { status: string }) {
  const styles: Record<string, string> = {
    extracted: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
    approved: "border-emerald-400/20 bg-emerald-400/10 text-emerald-300",
    carried_over: "border-teal-400/20 bg-teal-400/10 text-teal-300",
    failed: "border-rose-400/20 bg-rose-400/10 text-rose-300",
    pending: "border-amber-400/20 bg-amber-400/10 text-amber-300",
    extracting: "border-violet-400/20 bg-violet-400/10 text-violet-300",
    queued: "border-sky-400/20 bg-sky-400/10 text-sky-300",
    corrected: "border-blue-400/20 bg-blue-400/10 text-blue-300"
  };

  return (
    <span className={`inline-flex shrink-0 rounded-full border px-3 py-1.5 text-[10px] font-bold uppercase tracking-wider ${styles[status] ?? "border-white/10 bg-white/5 text-slate-400"}`}>
      {status.replace("_", " ")}
    </span>
  );
}

function Metric({ label, value }: { label: string; value: number }) {
  return (
    <div className="rounded-xl border border-white/[0.07] bg-[#0b1220] p-3">
      <p className="font-display text-2xl font-semibold text-white">{value}</p>
      <p className="mt-1 text-[10px] font-medium uppercase tracking-wider text-slate-500">{label}</p>
    </div>
  );
}

export default function App() {
  const [document, setDocument] = useState<DocumentData | null>(null);
  const [progress, setProgress] = useState<Progress | null>(null);
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState("");
  const [type, setType] = useState("invoice");
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [edits, setEdits] = useState<Record<string, string>>({});

  const loadDocument = useCallback(async (id: string) => {
    const [docResponse, progressResponse] = await Promise.all([
      fetch(`${API}/documents/${id}`),
      fetch(`${API}/documents/${id}/progress`)
    ]);

    if (!docResponse.ok) throw new Error("Unable to load document");

    const data = await docResponse.json() as DocumentData;
    setDocument(data);

    if (progressResponse.ok) {
      setProgress(await progressResponse.json() as Progress);
    }
  }, []);

  useEffect(() => {
    if (!document?.id || !["queued", "extracting"].includes(document.status)) return;

    const timer = window.setInterval(() => {
      loadDocument(document.id).catch(() => undefined);
    }, 3000);

    return () => window.clearInterval(timer);
  }, [document?.id, document?.status, loadDocument]);

  async function upload(event: React.FormEvent) {
    event.preventDefault();
    if (!file) return;

    setLoading(true);
    setError("");
    setNotice("");

    try {
      const body = new FormData();
      body.append("file", file);
      body.append("name", name || file.name);
      body.append("documentType", type);

      const response = await fetch(`${API}/documents`, {
        method: "POST",
        body
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Upload failed");

      await loadDocument(result.documentId);
      setNotice("PDF uploaded. Extraction has been queued.");
      setFile(null);
      setName("");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Upload failed");
    } finally {
      setLoading(false);
    }
  }

  async function review(field: Field, action: "approved" | "corrected") {
    if (!document) return;

    setError("");
    setNotice("");

    try {
      let value: unknown = field.value;

      if (action === "corrected") {
        const raw = edits[field.id] ?? JSON.stringify(field.value ?? "");
        try {
          value = JSON.parse(raw);
        } catch {
          value = raw;
        }
      }

      const response = await fetch(`${API}/documents/values/${field.id}/review`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action, value })
      });

      const result = await response.json();
      if (!response.ok) throw new Error(result.error || "Review failed");

      await loadDocument(document.id);
      setNotice(action === "approved" ? "Field approved." : "Correction saved.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Review failed");
    }
  }

  async function openExisting() {
    const id = window.prompt("Enter document ID");
    if (!id) return;

    try {
      await loadDocument(id.trim());
      setError("");
      setNotice("Document loaded.");
    } catch (e) {
      setError(e instanceof Error ? e.message : "Document not found");
    }
  }

  return (
    <main className="min-h-screen overflow-x-hidden bg-[#090d18] text-slate-100">
      <div className="pointer-events-none fixed inset-0 bg-[radial-gradient(ellipse_at_50%_0%,rgba(51,65,105,0.35),transparent_55%)]" />

      <div className="relative mx-auto max-w-[1440px] px-5 py-6 sm:px-8 lg:px-12">
        <nav className="flex items-center gap-3 border-b border-white/[0.07] pb-6">
          <div className="grid size-10 place-items-center rounded-xl bg-lime-300 font-display text-sm font-bold text-slate-950 shadow-lg shadow-lime-300/10">
            DR
          </div>
          <div>
            <p className="font-display text-sm font-bold tracking-tight text-white">Document Review</p>
            <p className="text-[10px] uppercase tracking-[0.2em] text-slate-500">Intelligence workspace</p>
          </div>
          <span className="ml-auto rounded-full border border-white/10 bg-white/[0.03] px-3 py-1.5 text-[9px] font-bold tracking-[0.18em] text-slate-400">
            BETA · LOCAL
          </span>
        </nav>

        <header className="max-w-3xl py-12 sm:py-16">
          <div className="mb-5 flex items-center gap-2">
            <span className="size-1.5 rounded-full bg-lime-300" />
            <p className="text-[10px] font-bold uppercase tracking-[0.24em] text-lime-300">
              AI-powered document intelligence
            </p>
          </div>

          <h1 className="font-display text-4xl font-semibold leading-[1.08] tracking-[-0.055em] text-white sm:text-6xl lg:text-7xl">
            Evidence first.
            <br />
            <span className="text-slate-500">Every field verified.</span>
          </h1>

          <p className="mt-6 max-w-xl text-sm leading-7 text-slate-400 sm:text-base">
            Extract structured information from PDFs, verify its source, and carry trusted human reviews across document versions.
          </p>

          <div className="mt-7 flex flex-wrap items-center gap-3 text-[10px] font-medium uppercase tracking-wider text-slate-500">
            <span className="rounded-md border border-white/10 px-2.5 py-1.5">01 · Ingest</span>
            <span className="text-slate-700">/</span>
            <span className="rounded-md border border-white/10 px-2.5 py-1.5">02 · Extract</span>
            <span className="text-slate-700">/</span>
            <span className="rounded-md border border-white/10 px-2.5 py-1.5">03 · Verify</span>
          </div>
        </header>

        <section className="grid items-start gap-5 lg:grid-cols-[350px_minmax(0,1fr)]">
          <aside className="space-y-5">
            <div className="rounded-2xl border border-white/[0.08] bg-[#101725]/90 p-5 shadow-2xl shadow-black/10 sm:p-6">
              <div className="mb-6 flex items-start justify-between">
                <div>
                  <p className="mb-2 text-[9px] font-bold tracking-[0.2em] text-lime-300">01 / INGEST</p>
                  <h2 className="font-display text-xl font-semibold text-white">New document</h2>
                </div>
                <span className="rounded-lg border border-white/10 px-2 py-1 text-[9px] text-slate-500">PDF</span>
              </div>

              <form onSubmit={upload} className="grid gap-5">
                <label className={labelClass}>
                  Document name
                  <input
                    className={inputClass}
                    value={name}
                    onChange={e => setName(e.target.value)}
                    placeholder="e.g. Acme invoice"
                  />
                </label>

                <label className={labelClass}>
                  Document type
                  <select className={inputClass} value={type} onChange={e => setType(e.target.value)}>
                    <option value="invoice">Invoice</option>
                    <option value="lease">Lease</option>
                    <option value="contract">Contract</option>
                    <option value="market_report">Market report</option>
                    <option value="general">General</option>
                  </select>
                </label>

                <label className={labelClass}>
                  PDF file
                  <span className="grid min-h-32 cursor-pointer place-items-center rounded-xl border border-dashed border-slate-600 bg-[#0b1220] p-5 text-center transition hover:border-lime-300/60 hover:bg-lime-300/[0.03]">
                    <span>
                      <span className="mx-auto mb-3 grid size-10 place-items-center rounded-xl bg-lime-300/10 text-xl text-lime-300">↑</span>
                      <span className="block text-xs font-semibold text-slate-200">
                        {file ? file.name : "Choose a PDF file"}
                      </span>
                      <span className="mt-1 block text-[10px] text-slate-500">PDF · Maximum 20 MB</span>
                    </span>
                    <input
                      className="sr-only"
                      type="file"
                      accept="application/pdf,.pdf"
                      onChange={e => setFile(e.target.files?.[0] ?? null)}
                    />
                  </span>
                </label>

                <button className={primaryButton} disabled={!file || loading}>
                  {loading ? "Uploading…" : "Upload & extract"}
                  <span>↗</span>
                </button>
              </form>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-white/[0.07]" />
                <span className="text-[9px] uppercase tracking-widest text-slate-600">or</span>
                <div className="h-px flex-1 bg-white/[0.07]" />
              </div>

              <button onClick={openExisting} className={`${secondaryButton} w-full`}>
                Open existing document <span className="text-lime-300">↗</span>
              </button>
            </div>

            <div className="rounded-2xl border border-white/[0.07] bg-[#101725]/60 p-5">
              <p className="mb-3 text-[9px] font-bold uppercase tracking-[0.2em] text-slate-500">Processing pipeline</p>
              <div className="space-y-4">
                {[
                  ["01", "PDF ingestion", "Persistent source storage"],
                  ["02", "Gemini extraction", "Structured fields + evidence"],
                  ["03", "Evidence validation", "Exact quote verification"],
                  ["04", "Human review", "Approve or correct values"]
                ].map(([number, title, description], index) => (
                  <div className="flex gap-3" key={number}>
                    <span className="grid size-7 shrink-0 place-items-center rounded-lg border border-white/10 font-display text-[10px] text-lime-300">{number}</span>
                    <div>
                      <p className="text-xs font-semibold text-slate-200">{title}</p>
                      <p className="mt-1 text-[10px] text-slate-500">{description}</p>
                    </div>
                    {index < 3 && <span className="sr-only">Next stage</span>}
                  </div>
                ))}
              </div>
            </div>
          </aside>

          <section className="min-h-[550px] rounded-2xl border border-white/[0.08] bg-[#101725]/80 p-5 shadow-2xl shadow-black/10 sm:p-7">
            <div className="mb-7 flex flex-wrap items-center justify-between gap-4">
              <div>
                <p className="mb-2 text-[9px] font-bold tracking-[0.2em] text-lime-300">02 / REVIEW</p>
                <h2 className="font-display text-xl font-semibold text-white">Extraction review</h2>
              </div>
              {document && <StatusBadge status={document.status} />}
            </div>

            {!document ? (
              <div className="grid min-h-[400px] place-items-center rounded-xl border border-dashed border-white/10 bg-[#0b1220]/50 p-8 text-center">
                <div>
                  <div className="mx-auto mb-5 grid size-16 place-items-center rounded-2xl border border-lime-300/20 bg-lime-300/[0.06] font-display text-3xl text-lime-300">⌁</div>
                  <h3 className="font-display text-lg font-semibold text-white">Your workspace is ready</h3>
                  <p className="mx-auto mt-2 max-w-xs text-xs leading-6 text-slate-500">
                    Upload a PDF to begin extraction. Your structured fields and source evidence will appear here.
                  </p>
                </div>
              </div>
            ) : (
              <>
                <div className="flex flex-wrap items-start justify-between gap-4 rounded-xl border border-white/[0.07] bg-[#0b1220] p-4">
                  <div className="min-w-0">
                    <h3 className="truncate text-sm font-semibold text-white">{document.name}</h3>
                    <p className="mt-1 text-[10px] capitalize text-slate-500">
                      {document.document_type.replace("_", " ")} · Version {document.version_number}
                    </p>
                    <p className="mt-2 break-all font-mono text-[9px] text-slate-600">{document.id}</p>
                  </div>
                  <button onClick={() => loadDocument(document.id)} className={secondaryButton}>Refresh ↻</button>
                </div>

                {progress && (
                  <div className="my-5 grid grid-cols-3 gap-2 sm:grid-cols-5">
                    <Metric label="Total" value={progress.total} />
                    <Metric label="Pending" value={progress.pending} />
                    <Metric label="Approved" value={progress.approved} />
                    <Metric label="Corrected" value={progress.corrected} />
                    <Metric label="Carried" value={progress.carried_over} />
                  </div>
                )}

                {document.status === "failed" && (
                  <div className="my-5 rounded-xl border border-rose-400/20 bg-rose-400/[0.06] p-4 text-xs text-rose-300">
                    Extraction failed: {document.error_message || "Unknown error"}
                  </div>
                )}

                {["queued", "extracting"].includes(document.status) && (
                  <div className="my-5 flex items-center gap-3 rounded-xl border border-violet-400/20 bg-violet-400/[0.05] p-4">
                    <span className="size-4 animate-spin rounded-full border-2 border-violet-300/20 border-t-lime-300" />
                    <div>
                      <p className="text-xs font-semibold text-violet-200">
                        {document.status === "queued" ? "Waiting for extraction worker…" : "Gemini is extracting fields…"}
                      </p>
                      <p className="mt-1 text-[10px] text-slate-500">This panel refreshes automatically.</p>
                    </div>
                  </div>
                )}

                {document.status === "extracted" && document.values.length === 0 && (
                  <div className="my-5 rounded-xl border border-white/10 p-6 text-center">
                    <p className="text-sm font-semibold text-white">No fields returned</p>
                    <p className="mt-2 text-xs text-slate-500">Extraction completed without structured fields.</p>
                  </div>
                )}

                <div className="space-y-4">
                  {document.values.map(field => (
                    <article key={field.id} className="rounded-xl border border-white/[0.08] bg-[#0b1220] p-4 sm:p-5">
                      <div className="mb-5 flex flex-wrap items-start justify-between gap-3">
                        <div>
                          <p className="mb-1 font-mono text-[9px] uppercase tracking-wider text-slate-500">{field.field_key}</p>
                          <h3 className="font-display text-base font-semibold text-white">{field.field_label}</h3>
                        </div>
                        <StatusBadge status={field.review_status} />
                      </div>

                      <label className={labelClass}>
                        Extracted value
                        <textarea
                          rows={2}
                          className={`${inputClass} resize-y font-mono text-xs leading-6`}
                          value={edits[field.id] ?? JSON.stringify(field.value ?? "", null, 2)}
                          onChange={e => setEdits(prev => ({ ...prev, [field.id]: e.target.value }))}
                        />
                      </label>

                      <div className={`mt-4 rounded-xl border p-4 ${field.evidence_valid ? "border-emerald-400/20 bg-emerald-400/[0.045]" : "border-amber-400/20 bg-amber-400/[0.045]"}`}>
                        <div className="mb-2 flex items-center gap-2">
                          <span className={field.evidence_valid ? "text-emerald-300" : "text-amber-300"}>{field.evidence_valid ? "✓" : "⚠"}</span>
                          <p className={`text-[9px] font-bold tracking-[0.15em] ${field.evidence_valid ? "text-emerald-300" : "text-amber-300"}`}>
                            {field.evidence_valid ? "VERIFIED SOURCE EVIDENCE" : "EVIDENCE GAP"}
                          </p>
                        </div>
                        <p className="text-xs leading-6 text-slate-300">
                          {field.evidence_quote || field.gap_reason || "No evidence quote provided."}
                        </p>
                      </div>

                      {field.previous_value !== null && field.previous_value !== undefined && (
                        <div className="mt-3 rounded-xl border border-white/[0.07] bg-white/[0.025] p-4">
                          <p className="mb-2 text-[9px] font-bold tracking-widest text-slate-500">PREVIOUS VERSION VALUE</p>
                          <p className="text-xs text-slate-300">{JSON.stringify(field.previous_value)}</p>
                          {field.previous_evidence_quote && (
                            <p className="mt-2 border-l-2 border-slate-600 pl-3 text-[11px] italic leading-5 text-slate-500">
                              “{field.previous_evidence_quote}”
                            </p>
                          )}
                        </div>
                      )}

                      {field.review_status === "pending" && (
                        <div className="mt-4 flex flex-wrap gap-2">
                          <button className={primaryButton} onClick={() => review(field, "approved")}>✓ Approve</button>
                          <button className={secondaryButton} onClick={() => review(field, "corrected")}>Save correction</button>
                        </div>
                      )}
                    </article>
                  ))}
                </div>
              </>
            )}
          </section>
        </section>

        <footer className="mt-10 flex flex-wrap items-center justify-between gap-3 border-t border-white/[0.07] py-6 text-[9px] font-medium uppercase tracking-[0.15em] text-slate-600">
          <span>Document Review · Human-in-the-loop extraction</span>
          <span>React · Tailwind · Express · PostgreSQL · BullMQ · Gemini</span>
        </footer>
      </div>

      {error && (
        <div role="alert" className="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border border-rose-400/20 bg-[#321d27] px-5 py-4 text-xs text-rose-200 shadow-2xl">
          {error}
          <button className="ml-4 text-rose-300" onClick={() => setError("")}>✕</button>
        </div>
      )}

      {notice && (
        <div role="status" className="fixed bottom-5 right-5 z-50 max-w-sm rounded-xl border border-emerald-400/20 bg-[#163329] px-5 py-4 text-xs text-emerald-200 shadow-2xl">
          {notice}
          <button className="ml-4 text-emerald-300" onClick={() => setNotice("")}>✕</button>
        </div>
      )}
    </main>
  );
}
