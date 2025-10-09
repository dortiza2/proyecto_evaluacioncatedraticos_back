import express from 'express';
import cors from 'cors';
import { createSql } from './db.js';
import { analyzeSentiment, analyzeSentimentAzure } from './ai.js';

const PORT = process.env.PORT || 10000;
const ALLOW_ORIGINS = [
  process.env.CORS_ORIGIN ?? '',
  'https://proyecto-evaluacioncatedraticos-f5q2.onrender.com',
  'http://localhost:3000',
  'http://localhost:3002',
].filter(Boolean);
const sql = createSql(process.env.DATABASE_URL);

const app = express();
app.use(express.json({ limit: '1mb' }));
app.use(cors({ origin: ALLOW_ORIGINS }));

// Health check
app.get('/v1/health', (_req, res) => res.json({ ok: true }));

// GET /v1/teachers -> lista de catedráticos
app.get('/v1/teachers', async (_req, res) => {
  try {
    const rows = await sql`
      SELECT id_catedratico AS id, nombre_catedratico 
      FROM catedraticos.catedraticos 
      ORDER BY nombre_catedratico ASC
    `;
    res.json(rows);
  } catch (e) {
    console.error('GET /v1/teachers', e);
    res.status(500).json({ ok: false, error: 'DB_ERROR' });
  }
});

app.post('/v1/evaluations', async (req, res) => {
  try {
    const p = req.body || {};
    const toNum = (v) => (typeof v === 'number' ? v : Number(v));
    const need = ['teacher_id','manejo_tema','claridad','dominio','interaccion','recursos'];
    for (const k of need) {
      if (p[k] === undefined || p[k] === null) {
        return res.status(400).json({ ok:false, error:`MISSING_${k}` });
      }
    }
    const teacherId = toNum(p.teacher_id);
    const mt = toNum(p.manejo_tema);
    const cl = toNum(p.claridad);
    const dm = toNum(p.dominio);
    const it = toNum(p.interaccion);
    const ur = toNum(p.recursos);
    if ([mt,cl,dm,it,ur].some(n => isNaN(n) || n < 1 || n > 10)) {
      return res.status(400).json({ ok:false, error:'SCORES_RANGE_1_10' });
    }
    const comment = (p.comment ?? '').toString().trim() || null;

    const rows = await sql`
      INSERT INTO catedraticos.encuestas 
        (id_catedratico, manejo_tema, claridad_explicar, dominio_clase, interaccion_estudiantes, uso_recursos, comentario, creado_en) 
      VALUES (${teacherId}, ${mt}, ${cl}, ${dm}, ${it}, ${ur}, ${comment}, NOW()) 
      RETURNING id_encuesta 
    `;
    res.status(201).json({ ok:true, id: rows?.[0]?.id_encuesta ?? null });
  } catch (e) {
    console.error('POST /v1/evaluations', e);
    res.status(500).json({ ok:false, error:'DB_ERROR' });
  }
});

// GET /v1/stats -> promedio por catedrático y materia + cantidad de calificaciones
app.get('/v1/stats', async (_req, res) => {
  try {
    const rows = await sql`
      SELECT
        c.nombre_catedratico AS teacher,
        c.materia            AS materia,
        ROUND(AVG(((e.manejo_tema + e.claridad_explicar + e.dominio_clase + e.interaccion_estudiantes + e.uso_recursos) / 5.0))::numeric, 2) AS promedio,
        COUNT(*)::int        AS calificaciones
      FROM catedraticos.encuestas e
      JOIN catedraticos.catedraticos c ON e.id_catedratico = c.id_catedratico
      GROUP BY 1,2
      ORDER BY teacher ASC
    `;
    const data = rows.map((r) => ({
      teacher: r.teacher,
      materia: r.materia ?? null,
      promedio: Number(r.promedio),
      calificaciones: Number(r.calificaciones),
    }));
    res.json(data);
  } catch (e) {
    console.error('GET /v1/stats', e);
    res.status(500).json({ error: 'stats_failed' });
  }
});

// GET /v1/comments -> últimos comentarios con promedio y fecha
app.get('/v1/comments', async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 50)));
  try {
    const rows = await sql`
      SELECT
        c.nombre_catedratico AS teacher,
        e.comentario         AS comment,
        ROUND(((e.manejo_tema + e.claridad_explicar + e.dominio_clase + e.interaccion_estudiantes + e.uso_recursos) / 5.0)::numeric, 2) AS promedio,
        e.creado_en          AS created_at
      FROM catedraticos.encuestas e
      JOIN catedraticos.catedraticos c ON e.id_catedratico = c.id_catedratico
      WHERE COALESCE(e.comentario, '') <> ''
      ORDER BY e.creado_en DESC
      LIMIT ${limit}
    `;

    const data = rows.map((r) => ({
      teacher: r.teacher,
      comment: r.comment,
      promedio: Number(r.promedio),
      created_at: r.created_at,
    }));

    res.json(data);
  } catch (e) {
    console.error('GET /v1/comments', e);
    res.status(500).json({ error: 'comments_failed' });
  }
});



// --- IA LOCAL ONLY endpoints (no afectan producción si no configuras AI_* en .env) ---
// POST /v1/ai/sentiment -> analiza un texto y regresa {label, reason}
app.post('/v1/ai/sentiment', async (req, res) => {
  try {
    const text = (req.body?.text || '').toString();
    if (!text.trim()) return res.json({ label: 'NEUTRAL', reason: '' });
    const out = await analyzeSentiment(text.trim());
    res.json(out);
  } catch (e) {
    console.error('POST /v1/ai/sentiment', e);
    res.status(502).json({ label: 'NEUTRAL', reason: '' });
  }
});

// GET /v1/comments-preview -> igual a /v1/comments, pero añade IA “al vuelo”
app.get('/v1/comments-preview', async (req, res) => {
  const limit = Math.min(200, Math.max(1, Number(req.query.limit ?? 30)));
  try {
    const rows = await sql`
      SELECT
        c.nombre_catedratico AS teacher,
        COALESCE(e.comentario,'') AS comment,
        ROUND(((e.manejo_tema + e.claridad_explicar + e.dominio_clase + e.interaccion_estudiantes + e.uso_recursos) / 5.0)::numeric, 2) AS promedio,
        e.creado_en AS created_at
      FROM catedraticos.encuestas e
      JOIN catedraticos.catedraticos c ON e.id_catedratico = c.id_catedratico
      WHERE COALESCE(e.comentario,'') <> ''
      ORDER BY e.creado_en DESC
      LIMIT ${limit}
    `;

    const enriched = await Promise.all(rows.map(async (r) => {
      try {
        const ai = await analyzeSentiment(r.comment);
        return { ...r, promedio: Number(r.promedio), sentiment_label: ai.label, reason: ai.reason };
      } catch {
        return { ...r, promedio: Number(r.promedio), sentiment_label: 'NEUTRAL', reason: '' };
      }
    }));

    res.json(enriched);
  } catch (e) {
    console.error('GET /v1/comments-preview', e);
    res.status(500).json({ error: 'comments_preview_failed' });
  }
});

// POST /v1/ai/sentiment/azure -> llama a Azure TA v3.1 y devuelve label + scores
app.post('/v1/ai/sentiment/azure', async (req, res) => {
  try {
    const text = (req.body?.text || '').toString().trim();
    if (!text) return res.json({ label: 'NEUTRAL', reason: '', scores: { positive: 0, neutral: 1, negative: 0 } });
    const out = await analyzeSentimentAzure(text);
    res.json(out);
  } catch (e) {
    console.error('POST /v1/ai/sentiment/azure', e);
    res.status(502).json({ label: 'NEUTRAL', reason: '', scores: { positive: 0, neutral: 1, negative: 0 } });
  }
});

// Handler reutilizable para batch Azure OpenAI
async function handleSentimentBatch(req, res) {
  try {
    const { comments, lang = 'es' } = req.body || {};
    if (!Array.isArray(comments) || comments.length === 0) {
      return res.status(400).json({ error: 'comments[] requerido' });
    }

    const endpoint = (process.env.AZURE_OPENAI_ENDPOINT || '').replace(/\/+$/, '');
    const deployment = process.env.AZURE_OPENAI_DEPLOYMENT || '';
    const apiVersion = process.env.AZURE_OPENAI_API_VERSION || '';
    const apiKey = process.env.AZURE_OPENAI_API_KEY || '';
    if (!endpoint || !deployment || !apiVersion || !apiKey) {
      return res.status(500).json({
        error: 'Azure OpenAI env incompleta',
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
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'api-key': apiKey,
      },
      body: JSON.stringify({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: userContent },
        ],
        temperature: 0.2,
        max_tokens: 800,
      }),
    });

    const data = await r.json().catch(() => ({}));
    if (!r.ok) return res.status(r.status).json(data);
    const content = data?.choices?.[0]?.message?.content ?? '';
    let parsed;
    try {
      parsed = JSON.parse(content);
    } catch {
      const m = typeof content === 'string' ? content.match(/\{[\s\S]*\}$/) : null;
      parsed = m ? JSON.parse(m[0]) : { error: 'Formato IA inválido', raw: content };
    }
    return res.status(200).json(parsed);
  } catch (e) {
    console.error('POST /ai/sentiment-batch', e);
    return res.status(500).json({ error: e?.message || 'internal' });
  }
}

// POST /v1/ai/sentiment-batch -> Azure OpenAI chat completions (batch)
app.post('/v1/ai/sentiment-batch', handleSentimentBatch);
// Alias según contrato original
app.post('/api/ai/sentiment-batch', handleSentimentBatch);

app.listen(PORT, () => console.log(`API running on :${PORT}`));

// 404 genérico (dejar al final)
app.use((_req, res) => res.status(404).json({ ok: false, error: 'NOT_FOUND' }));