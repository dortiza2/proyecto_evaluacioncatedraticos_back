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

// Azure OpenAI: POST /v1/ai/sentiment-batch
router.post("/ai/sentiment-batch", async (req, res, next) => {
  try {
    const { comments, lang = "es" } = (req.body || {}) as { comments?: string[]; lang?: string };
    if (!Array.isArray(comments) || comments.length === 0) {
      return res.status(400).json({ error: "comments[] requerido" });
    }

    const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || "").replace(/\/+$/, "");
    const deployment = process.env.AZURE_OPENAI_DEPLOYMENT || "";
    const apiVersion = process.env.AZURE_OPENAI_API_VERSION || "";
    const apiKey = process.env.AZURE_OPENAI_API_KEY || "";

    if (!endpoint || !deployment || !apiVersion || !apiKey) {
      return res.status(500).json({
        error: "Azure OpenAI env incompleta",
        missing: {
          AZURE_OPENAI_ENDPOINT: !endpoint,
          AZURE_OPENAI_DEPLOYMENT: !deployment,
          AZURE_OPENAI_API_VERSION: !apiVersion,
          AZURE_OPENAI_API_KEY: !apiKey,
        },
      });
    }

    const url = `${endpoint}/openai/deployments/${deployment}/chat/completions?api-version=${apiVersion}`;
    const systemPrompt = `Eres un analista de sentimientos. Analiza CADA comentario por separado.\nDevuelve SOLO JSON válido con la forma:\n{ "results": [ { "index": number, "text": string, "sentiment": "positivo"|"neutral"|"negativo", "score_hint": number, "reasons": string, "palabras_clave": string[] } ] }\nInstrucciones:\n- Idioma de salida: ${lang}.\n- "score_hint" ∈ [0,1].\n- "palabras_clave" deben ser frases literales del comentario.\n- No agregues texto fuera del JSON.`;
    const userContent = JSON.stringify({ comments }, null, 0);

    const r = await fetch(url, {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "api-key": apiKey,
      },
      body: JSON.stringify({
        messages: [
          { role: "system", content: systemPrompt },
          { role: "user", content: userContent },
        ],
        temperature: 0.2,
        max_tokens: 800,
      }),
    });

    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json(data);

    const content = data?.choices?.[0]?.message?.content ?? "";
    let parsed: any;
    try {
      parsed = JSON.parse(content);
    } catch {
      const m = typeof content === "string" ? content.match(/\{[\s\S]*\}$/) : null;
      parsed = m ? JSON.parse(m[0]) : { error: "Formato IA inválido", raw: content };
    }

    return res.status(200).json(parsed);
  } catch (e: any) {
    return res.status(500).json({ error: e?.message || "internal" });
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