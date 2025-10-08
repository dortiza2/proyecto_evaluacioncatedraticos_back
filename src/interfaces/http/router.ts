import { Router } from "express";
import { sentimentAzureHandler } from "../../ai/ai.controller";
import * as UC from "../../application/usecases";
import { pushToIA } from "../../infrastructure/adapters/ia.adapter";

export const router = Router();

// Obtener lista de catedráticos
router.get("/teachers", async (_req, res, next) => {
  try {
    const data = await UC.GetTeachers();
    res.json(data);
  } catch (e) {
    next(e);
  }
});

// Enviar evaluación
router.post("/evaluations", async (req, res, next) => {
  try {
    const result = await UC.SubmitEvaluation(req.body);
    res.json(result);
  } catch (e) {
    next(e);
  }
});

// Estadísticas generales
router.get("/stats", async (_req, res, next) => {
  try {
    const data = await UC.GetStats();
    res.json(data);
  } catch (e) {
    next(e);
  }
});

// Comentarios recientes
router.get("/comments", async (_req, res, next) => {
  try {
    const data = await UC.GetComments();
    res.json(data);
  } catch (e) {
    next(e);
  }
});

// Exportar vista para IA
router.get("/ia/export", async (_req, res, next) => {
  try {
    const data = await UC.ExportIA();
    res.json({ ok: true, count: data.length, data });
  } catch (e) {
    next(e);
  }
});

// Enviar datos a la API IA
router.post("/ia/push", async (req, res, next) => {
  try {
    const payload = Array.isArray(req.body?.data) ? req.body.data : await UC.ExportIA();
    const r = await pushToIA(payload);
    res.status(r.ok ? 200 : 502).json(r);
  } catch (e) {
    next(e);
  }
});

// Azure Sentiment (solo desarrollo): POST /v1/ai/sentiment/azure
router.post("/ai/sentiment/azure", sentimentAzureHandler);