import { Pool } from "@neondatabase/serverless";

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  fetchConnectionCache: true,
} as any);

// Tagged template helper: convierte interpolaciones en $1, $2, ...
export const q = async <T = any>(strings: TemplateStringsArray, ...vals: any[]) => {
  // Construir texto con placeholders numerados
  let text = strings[0] || "";
  for (let i = 0; i < vals.length; i++) {
    text += `$${i + 1}` + (strings[i + 1] || "");
  }
  text = text.replace(/\s+/g, " ").trim();

  const res = await pool.query(text, vals);
  return { rows: res.rows as T[] };
};