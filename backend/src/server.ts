import { app } from "./app.js";
import { env } from "./config/env.js";
import { pool, checkDatabaseConnection } from "./db/client.js";
import { extractionQueue, redisConnection } from "./queue.js";
import { extractionWorker, closeExtractionWorker } from "./workers/extraction.worker.js";

let server: ReturnType<typeof app.listen> | undefined;
let shuttingDown = false;

async function recoverJobs(): Promise<void> {
  const pending = await pool.query(
    `SELECT ej.document_version_id
     FROM extraction_jobs ej
     WHERE ej.status IN ('queued', 'extracting')
     ORDER BY ej.created_at`
  );

  for (const row of pending.rows) {
    await extractionQueue.add(
      "extract",
      { versionId: row.document_version_id },
      { jobId: row.document_version_id, attempts: 3, backoff: { type: 'exponential', delay: 2000 }, removeOnComplete: 100, removeOnFail: false }
    );
  }

  await pool.query(
    `UPDATE document_versions v
     SET status = 'queued'
     FROM extraction_jobs j
     WHERE j.document_version_id = v.id
       AND j.status IN ('queued', 'extracting')`
  );

  await pool.query(
    `UPDATE extraction_jobs SET status = 'queued', updated_at = NOW()
     WHERE status = 'extracting'`
  );

  console.log(`Recovery checked ${pending.rowCount} pending extraction jobs.`);
}

async function startServer(): Promise<void> {
  await checkDatabaseConnection();
  console.log("PostgreSQL connected.");

  if (redisConnection.status === "wait") {
    await redisConnection.connect();
  }
  await redisConnection.ping();
  console.log("Redis connected.");

  await extractionWorker.waitUntilReady();
  await recoverJobs();

  server = app.listen(env.PORT, () => {
    console.log(`Document Review API running at http://localhost:${env.PORT}`);
  });
}

async function shutdown(signal: string): Promise<void> {
  if (shuttingDown) return;
  shuttingDown = true;
  console.log(`${signal} received. Shutting down...`);

  try {
    if (server) {
      await new Promise<void>((resolve) => server!.close(() => resolve()));
    }
    await closeExtractionWorker();
    await extractionQueue.close();
    if (redisConnection.status !== "end") await redisConnection.quit();
    await pool.end();
    process.exit(0);
  } catch (error) {
    console.error("Shutdown error:", error);
    process.exit(1);
  }
}

process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));

startServer().catch(async (error) => {
  console.error("Server startup failed:", error);
  try {
    await closeExtractionWorker();
    await extractionQueue.close();
    redisConnection.disconnect();
    await pool.end();
  } finally {
    process.exit(1);
  }
});
