import { useEffect, useState } from "react";

type Health = { status: string; service: string; timestamp: string };

export default function App() {
  const [health, setHealth] = useState<Health | null>(null);
  const [error, setError] = useState("");

  useEffect(() => {
    fetch("http://localhost:4000/health")
      .then((r) => {
        if (!r.ok) throw new Error("API returned an error");
        return r.json() as Promise<Health>;
      })
      .then(setHealth)
      .catch((e: unknown) => setError(e instanceof Error ? e.message : "API unavailable"));
  }, []);

  return (
    <main className="shell">
      <nav className="nav">
        <div className="brand-mark">DR</div>
        <span>Document Review</span>
        <span className="nav-tag">STARTER</span>
      </nav>

      <section className="hero">
        <p className="eyebrow">PDF INTELLIGENCE WORKSPACE</p>
        <h1>Extract. Review.<br /><span>Keep every version.</span></h1>
        <p className="intro">
          Your document extraction and human-review workspace is ready for implementation.
        </p>
        <div className="status-card">
          <div className={`status-dot ${health ? "online" : error ? "offline" : ""}`} />
          <div>
            <strong>{health ? "API connected" : error ? "API unavailable" : "Connecting to API…"}</strong>
            <p>{health ? `${health.service} · ${health.status}` : error || "Checking localhost:4000"}</p>
          </div>
          <span className="status-label">{health ? "ONLINE" : "LOCAL"}</span>
        </div>
      </section>

      <section className="grid">
        {[
          ["01", "Upload PDF", "Create a document and enqueue extraction."],
          ["02", "Review fields", "Approve or correct extracted values with evidence."],
          ["03", "Track versions", "Carry reviews forward when source evidence is unchanged."]
        ].map(([n, title, description]) => (
          <article className="feature" key={n}>
            <span>{n}</span><h2>{title}</h2><p>{description}</p>
          </article>
        ))}
      </section>
      <footer>Starter scaffold · React + TypeScript · Express API · PostgreSQL · Redis / BullMQ</footer>
    </main>
  );
}
