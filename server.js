import express from 'express';
import cors from 'cors';
import { createSql } from './db.js';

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

// 404 genérico (dejar al final, antes de añadir más rutas en C/3)
app.use((_req, res) => res.status(404).json({ ok: false, error: 'NOT_FOUND' }));

app.listen(PORT, () => console.log(`API running on :${PORT}`));