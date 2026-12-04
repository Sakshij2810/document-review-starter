import { Queue } from "bullmq";
import { Redis } from "ioredis";
import { env } from "./config/env.js";

export const redisConnection = new Redis(env.REDIS_URL, {
  maxRetriesPerRequest: null,
  lazyConnect: true
});

export const extractionQueue = new Queue("document-extraction", {
  connection: redisConnection
});
