import express from "express";
import cors from "cors";
import { healthRouter } from "./routes/health.routes.js";
import { documentRouter } from "./routes/document.routes.js";

export const app = express();

app.use(cors({ origin: "http://localhost:5173" }));
app.use(express.json({ limit: "2mb" }));

app.get("/", (_req, res) => {
  res.json({ message: "Document Review API is running" });
});

app.use("/health", healthRouter);
app.use("/documents", documentRouter);

app.use((error: unknown, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(error);
  res.status(500).json({ error: "Internal server error" });
});

app.use((req, res) => {
  res.status(404).json({ error: `Route not found: ${req.method} ${req.path}` });
});
