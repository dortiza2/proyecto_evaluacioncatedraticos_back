import express from "express";

const app = express();
app.use(express.json({ limit: "1mb" }));
// CORS middleware simple (evita dependencia de 'cors')
const allowOrigin = process.env.CORS_ORIGIN || "*";
app.use((req, res, next) => {
  res.header("Access-Control-Allow-Origin", allowOrigin);
  res.header("Access-Control-Allow-Headers", "Origin, X-Requested-With, Content-Type, Accept, Authorization");
  res.header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS");
  if (req.method === "OPTIONS") {
    return res.sendStatus(204);
  }
  next();
});

// Healthcheck
app.get("/v1/health", (_req, res) => res.json({ ok: true }));

// Router
import { router } from "./interfaces/http/router";
app.use("/v1", router);

// Error handler
app.use((err: any, _req: express.Request, res: express.Response, _next: express.NextFunction) => {
  console.error(err);
  res.status(500).json({ ok: false, error: "internal" });
});

const port = Number(process.env.PORT || 8080);
app.listen(port, () => console.log(`API ready on :${port}`));