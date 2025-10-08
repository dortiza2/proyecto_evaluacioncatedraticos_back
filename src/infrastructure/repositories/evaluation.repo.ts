import { TEvaluationBody } from "../../packages/shared/src";

export async function insertEvaluation(b: TEvaluationBody) {
  const { q } = await import("../db/neon");
  await q/*sql*/`
    INSERT INTO catedraticos.encuestas
    (id_catedratico,manejo_tema,claridad_explicar,dominio_clase,
     interaccion_estudiantes,uso_recursos,comentario)
    VALUES (
      ${b.teacher_id},
      ${b.manejo_tema},
      ${b.claridad_explicar},
      ${b.dominio_clase},
      ${b.interaccion_estudiantes},
      ${b.uso_recursos},
      ${b.comment ?? null}
    )
  `;
}

export async function stats() {
  const { q } = await import("../db/neon");
  const { rows } = await q/*sql*/`
    SELECT c.nombre_catedratico,c.materia,c.curso,
      COUNT(e.id_encuesta)::int AS respuestas,
      ROUND(AVG((e.manejo_tema+e.claridad_explicar+e.dominio_clase+
                 e.interaccion_estudiantes+e.uso_recursos)/5.0)::numeric,2) AS promedio
    FROM catedraticos.encuestas e
    JOIN catedraticos.catedraticos c ON c.id_catedratico=e.id_catedratico
    GROUP BY c.id_catedratico,c.nombre_catedratico,c.materia,c.curso
    ORDER BY promedio DESC
  `;
  return rows;
}

export async function comments(limit = 50) {
  const { q } = await import("../db/neon");
  const { rows } = await q/*sql*/`
    SELECT c.nombre_catedratico,e.comentario,e.creado_en
    FROM catedraticos.encuestas e
    JOIN catedraticos.catedraticos c ON e.id_catedratico=c.id_catedratico
    WHERE e.comentario IS NOT NULL AND e.comentario <> ''
    ORDER BY e.creado_en DESC LIMIT ${limit}
  `;
  return rows;
}

export async function iaView() {
  const { q } = await import("../db/neon");
  try {
    const { rows } = await q/*sql*/`
      SELECT nombre_catedratico,comentario,promedio_calificacion,creado_en
      FROM catedraticos.vista_evaluaciones
      ORDER BY nombre_catedratico,creado_en DESC
    `;
    return rows;
  } catch {
    const { rows } = await q/*sql*/`
      SELECT c.nombre_catedratico,e.comentario,
        ROUND(((e.manejo_tema+e.claridad_explicar+e.dominio_clase+
                e.interaccion_estudiantes+e.uso_recursos)/5.0)::numeric,2)
          AS promedio_calificacion,e.creado_en
      FROM catedraticos.encuestas e
      JOIN catedraticos.catedraticos c ON e.id_catedratico=c.id_catedratico
      ORDER BY c.nombre_catedratico,e.creado_en DESC
    `;
    return rows;
  }
}