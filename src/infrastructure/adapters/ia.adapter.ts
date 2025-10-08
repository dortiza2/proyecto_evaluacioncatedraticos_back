export async function pushToIA(data: any[]) {
  const url = process.env.IA_COMMENTS_ENDPOINT;
  if (!url) return { ok: false, error: "IA_COMMENTS_ENDPOINT not configured" };
  const key = process.env.IA_COMMENTS_API_KEY;
  const res = await fetch(url, {
    method: "POST",
    headers: {
      "Content-Type": "application/json",
      ...(key ? { Authorization: `Bearer ${key}` } : {}),
    },
    body: JSON.stringify({ source: "evaluaciones-catedraticos", data }),
  });
  const text = await res.text();
  try {
    return { ok: res.ok, status: res.status, data: JSON.parse(text) };
  } catch {
    return { ok: res.ok, status: res.status, raw: text };
  }
}