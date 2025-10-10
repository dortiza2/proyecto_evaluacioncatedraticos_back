// Local AI helper (solo para desarrollo)
// Lee configuración desde variables de entorno y llama a un endpoint externo

function mapLabel(x) {
  const s = (x ?? '').toString().toLowerCase().trim();
  const positives = ['positive', 'pos', 'positivo', 'good', 'positivo 👍'];
  const negatives = ['negative', 'neg', 'negativo', 'bad', 'negativo 👎'];
  if (positives.includes(s)) return 'POSITIVO';
  if (negatives.includes(s)) return 'NEGATIVO';
  return 'NEUTRAL';
}

export async function analyzeSentiment(text) {
  const url = process.env.AI_SENTIMENT_URL;
  const method = (process.env.AI_SENTIMENT_METHOD || 'POST').toUpperCase();
  const key = process.env.AI_API_KEY || '';
  const timeout = Number(process.env.TIMEOUT_MS_AI || '6000');

  if (!url) return { label: 'NEUTRAL', reason: '' };

  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeout);

  const headers = { 'Content-Type': 'application/json' };
  if (key) headers['Authorization'] = `Bearer ${key}`;

  let res;
  try {
    if (method === 'GET') {
      const u = new URL(url);
      u.searchParams.set('text', text);
      res = await fetch(u.toString(), { method: 'GET', headers, signal: ctrl.signal });
    } else {
      res = await fetch(url, { method: 'POST', headers, signal: ctrl.signal, body: JSON.stringify({ text }) });
    }
  } finally {
    clearTimeout(to);
  }

  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  return {
    label: mapLabel(data.label || data.sentiment || data.result),
    reason: (data.reason || data.explanation || data.motivo || '').toString(),
  };
}

// Azure Text Analytics proxy removido por hotfix APILayer-only