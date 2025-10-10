import express from 'express';
import cors from 'cors';
import { createSql } from './db.js';
import { analyzeSentiment } from './ai.js';
import { Pool } from 'pg';

const PORT = process.env.PORT || 10000;
const ALLOW_ORIGINS = [
  process.env.CORS_ORIGIN ?? '',
  'https://proyecto-evaluacioncatedraticos-f5q2.onrender.com',
  'http://localhost:3000',
  'http://localhost:3002',
].filter(Boolean);
const HAS_DB = Boolean(process.env.DATABASE_URL);
let sql;
try {
  sql = createSql(process.env.DATABASE_URL);
} catch (e) {
  console.warn('DATABASE_URL no configurada; rutas de BD estarán deshabilitadas');
  sql = async function sqlTag() {
    throw new Error('DB_DISABLED');
  };
}
const pool = HAS_DB ? new Pool({ connectionString: process.env.DATABASE_URL }) : null;

async function ensureQueueSchema() {
  const ddl = `
    CREATE TABLE IF NOT EXISTS ai_sentiment_queue (
      id            BIGSERIAL PRIMARY KEY,
      comment_text  TEXT        NOT NULL,
      status        TEXT        NOT NULL DEFAULT 'pending',
      provider      TEXT        NOT NULL DEFAULT 'apilayer',
      result_json   JSONB,
      error_msg     TEXT,
      created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      processed_at  TIMESTAMPTZ
    );
    CREATE INDEX IF NOT EXISTS idx_ai_sentiment_queue_status ON ai_sentiment_queue(status);
  `;
  try {
    if (!HAS_DB || !pool) {
      console.log('Queue schema skipped: DATABASE_URL no configurada');
      return;
    }
    await pool.query(ddl);
    console.log('Queue schema ready');
  } catch (e) {
    console.error('ensureQueueSchema failed', e);
  }
}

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

// Azure routes removed: APILayer-only hotfix

// --- APILayer Sentiment batch (exclusivo para contrato /api) ---
async function apilayerAnalyzeOne(text, baseUrl, apiKey) {
  const url = `${baseUrl.replace(/\/+$/, '')}/analysis`;
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      apikey: apiKey,
    },
    body: text,
  });
  const payload = await r.json().catch(() => ({}));
  return { ok: r.ok, status: r.status, payload };
}

function extractKeywords(text) {
  const tokens = String(text)
    .split(/[,.;:¡!¿?\s]+/)
    .filter((t) => t && t.length >= 3);
  const cues = [
    'excelente',
    'bueno',
    'claro',
    'no',
    'tarde',
    'tardanza',
    'explica',
    'material',
    'dinámico',
    'dominio',
    'recursos',
    'ayuda',
    'dudas',
    'mal',
    'regular',
    'normal',
    'puntual',
    'lento',
    'rápido',
  ];
  const found = [];
  for (const w of tokens) {
    const lw = w.toLowerCase();
    if (cues.includes(lw)) found.push(lw);
  }
  return Array.from(new Set(found)).slice(0, 8);
}

function buildReasons(sentiment, palabras, lang) {
  const base = lang === 'es'
    ? {
        positivo: 'Se detectan expresiones favorables.',
        negativo: 'Se detectan críticas o valoraciones desfavorables.',
        neutral: 'Juicio equilibrado o sin carga afectiva marcada.',
      }
    : {
        positivo: 'Positive cues detected.',
        negativo: 'Negative cues detected.',
        neutral: 'Balanced judgment or no clear polarity.',
      };
  const extras = palabras.length ? ` Palabras clave: ${palabras.join(', ')}.` : '';
  return base[sentiment] + extras;
}

function hasNegativeCues(text) {
  const t = String(text).toLowerCase();
  const cues = [
    'llega tarde','impuntual','tarde','no explica','no entrega',
    'malo','pésimo','terrible','deficiente','incomprensible',
    'falta de','molesto','irrespetuoso','nada claro','se tarda'
  ];
  return cues.some((c) => t.includes(c));
}

function normalizeApilayer(payload, originalText, lang) {
  const raw = String(payload?.label ?? payload?.result ?? payload?.sentiment ?? '').toLowerCase();
  let sentiment = 'neutral';
  if (raw.includes('pos')) sentiment = 'positivo';
  else if (raw.includes('neg')) sentiment = 'negativo';

  let scoreRaw = null;
  if (typeof payload?.probability === 'number') scoreRaw = payload.probability;
  else if (typeof payload?.score === 'number') scoreRaw = payload.score;

  let score_hint = null;
  if (typeof scoreRaw === 'number') {
    score_hint = (scoreRaw > 1) ? Math.max(0, Math.min(1, scoreRaw / 4)) : scoreRaw;
  }

  const palabras = extractKeywords(originalText);
  const reasonsBase = buildReasons(sentiment, palabras, lang);

  const negCues = hasNegativeCues(originalText);
  let finalSentiment = sentiment;
  let finalScore = score_hint;

  if (sentiment === 'neutral' && negCues) {
    finalSentiment = 'negativo';
    if (finalScore === null || finalScore < 0.55) finalScore = 0.6;
  }

  const reasons = (finalSentiment !== sentiment)
    ? (reasonsBase + ' Reglas internas detectaron indicios negativos explícitos.')
    : reasonsBase;

  return { sentiment: finalSentiment, score_hint: finalScore, reasons, palabras_clave: palabras };
}

app.post('/api/ai/sentiment-batch', async (req, res) => {
  try {
    const { comments, lang = process.env.AI_LANG || 'es' } = req.body || {};
    if (!Array.isArray(comments) || comments.length === 0) {
      return res.status(400).json({ error: 'comments[] requerido' });
    }
    const base = process.env.APILAYER_SENTIMENT_BASE_URL;
    const key = process.env.APILAYER_API_KEY;
    if (!base || !key) {
      return res.status(500).json({ error: 'APILayer no configurado' });
    }
    const results = [];
    for (let i = 0; i < comments.length; i++) {
      const text = String(comments[i] ?? '').trim();
      if (!text) {
        results.push({ index: i, text, sentiment: 'neutral', score_hint: null, reasons: 'Vacío', palabras_clave: [] });
        continue;
      }
      const resp = await apilayerAnalyzeOne(text, base, key);
      if (!resp.ok) {
        const reason = resp.payload?.message || `Error ${resp.status}`;
        results.push({ index: i, text, sentiment: 'neutral', score_hint: null, reasons: reason, palabras_clave: [] });
        continue;
      }
      const norm = normalizeApilayer(resp.payload, text, lang);
      results.push({ index: i, text, ...norm });
    }
    return res.status(200).json({ provider: 'apilayer', results });
  } catch (e) {
    return res.status(500).json({ error: e?.message || 'Internal error' });
  }
});

// --- Cola de análisis de comentarios ---
app.post('/api/ai/enqueue', async (req, res) => {
  try {
    if (!HAS_DB || !pool) return res.status(500).json({ error: 'DATABASE_URL requerida' });
    const { comment } = req.body || {};
    const text = String(comment || '').trim();
    if (!text) return res.status(400).json({ error: 'comment requerido' });
    await pool.query('INSERT INTO ai_sentiment_queue (comment_text) VALUES ($1)', [text]);
    return res.status(201).json({ ok: true });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'enqueue_failed' });
  }
});

app.post('/api/ai/enqueue-bulk', async (req, res) => {
  try {
    if (!HAS_DB || !pool) return res.status(500).json({ error: 'DATABASE_URL requerida' });
    const { comments } = req.body || {};
    if (!Array.isArray(comments) || comments.length === 0) return res.status(400).json({ error: 'comments[] requerido' });
    const values = comments.map((c) => String(c || '').trim()).filter((c) => !!c);
    const client = await pool.connect();
    try {
      await client.query('BEGIN');
      for (const c of values) {
        await client.query('INSERT INTO ai_sentiment_queue (comment_text) VALUES ($1)', [c]);
      }
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
    return res.status(201).json({ ok: true, enqueued: values.length });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'enqueue_bulk_failed' });
  }
});

async function processBatch(limit = 25) {
  if (!HAS_DB || !pool) throw new Error('DATABASE_URL requerida');
  const base = process.env.APILAYER_SENTIMENT_BASE_URL;
  const key = process.env.APILAYER_API_KEY;
  if (!base || !key) throw new Error('APILayer no configurado');
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query(
      `SELECT id, comment_text
         FROM ai_sentiment_queue
        WHERE status = 'pending'
        ORDER BY id
        LIMIT $1
        FOR UPDATE SKIP LOCKED`, [limit]
    );
    for (const row of rows) {
      await client.query(`UPDATE ai_sentiment_queue SET status='processing' WHERE id=$1`, [row.id]);
      const resp = await apilayerAnalyzeOne(row.comment_text, base, key);
      if (!resp.ok) {
        await client.query(
          `UPDATE ai_sentiment_queue
              SET status='error', error_msg=$2, processed_at=NOW()
            WHERE id=$1`,
          [row.id, resp.payload?.message || `Error ${resp.status}`]
        );
        continue;
      }
      const norm = normalizeApilayer(resp.payload, row.comment_text, process.env.AI_LANG || 'es');
      await client.query(
        `UPDATE ai_sentiment_queue
            SET status='done', result_json=$2, processed_at=NOW()
          WHERE id=$1`,
        [row.id, JSON.stringify(norm)]
      );
    }
    await client.query('COMMIT');
    return rows.length;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

app.post('/api/ai/process-now', async (_req, res) => {
  try {
    const processed = await processBatch(parseInt(process.env.AI_SCHED_BATCH_SIZE || '25', 10));
    return res.status(200).json({ ok: true, processed });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'process_failed' });
  }
});

const ENABLE_SCHED = (process.env.AI_SCHED_ENABLE || 'true') === 'true';
const BATCH_SIZE = parseInt(process.env.AI_SCHED_BATCH_SIZE || '25', 10);
const EVERY_MS = parseInt(process.env.AI_SCHED_EVERY_MS || '60000', 10);

ensureQueueSchema().then(() => {
  if (ENABLE_SCHED && HAS_DB) {
    setInterval(async () => {
      try { await processBatch(BATCH_SIZE); } catch { /* noop */ }
    }, EVERY_MS);
    console.log(`Scheduler enabled: batch=${BATCH_SIZE} every=${EVERY_MS}ms`);
  } else if (!HAS_DB) {
    console.log('Scheduler disabled: DATABASE_URL no configurada');
  }
});

app.listen(PORT, () => console.log(`API running on :${PORT}`));

// 404 genérico (dejar al final)
app.use((_req, res) => res.status(404).json({ ok: false, error: 'NOT_FOUND' }));