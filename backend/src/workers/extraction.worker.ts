import { Worker } from "bullmq";
import { Redis } from "ioredis";
import { env } from "../config/env.js";
import { extractDocument } from "../services/extraction.service.js";

const connection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null
});

export const extractionWorker = new Worker(
  "document-extraction",
  async (job) => {
    const finalAttempt =
      job.attemptsMade + 1 >= (job.opts.attempts ?? 1);

    await extractDocument(job.data.versionId, finalAttempt);
  },
  {
    connection,
    concurrency: 2
  }
);

extractionWorker.on("failed", (job, error) => {
  console.error(`Extraction job ${job?.id} failed:`, error.message);
});

export async function closeExtractionWorker(): Promise<void> {
  await extractionWorker.close();
  await connection.quit();
}
