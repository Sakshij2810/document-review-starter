import { Router } from "express";

export const healthRouter = Router();

healthRouter.get("/", (_req, res) => {
  res.json({
    status: "ok",
    service: "document-review-api",
    timestamp: new Date().toISOString()
  });
});
