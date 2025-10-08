export async function listTeachers() {
  const { q } = await import("../db/neon");
  const { rows } = await q/*sql*/`
    SELECT
      c.id_catedratico AS id,
      c.nombre_catedratico AS name,
      c.materia,
      c.curso
    FROM catedraticos.catedraticos c
    ORDER BY c.nombre_catedratico ASC
  `;
  return rows;
}