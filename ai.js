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

// Azure Text Analytics proxy v3.1 (solo desarrollo / pruebas locales)
export async function analyzeSentimentAzure(text) {
  const endpoint = (process.env.AZURE_TA_ENDPOINT || '').replace(/\/+$/, '');
  const key = process.env.AZURE_TA_KEY || '';
  const timeout = Number(process.env.TIMEOUT_MS_AI || '7000');

  if (!endpoint || !key) {
    return { label: 'NEUTRAL', reason: 'Faltan AZURE_TA_ENDPOINT/AZURE_TA_KEY', scores: { positive: 0, neutral: 1, negative: 0 } };
  }

  const url = `${endpoint}/text/analytics/v3.1/sentiment?language=es`;
  const body = { documents: [{ id: '1', language: 'es', text }] };
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Ocp-Apim-Subscription-Key': key,
  };

  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeout);
  let res;
  try {
    res = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body), signal: ctrl.signal });
  } finally {
    clearTimeout(to);
  }

  let data = {};
  try {
    data = await res.json();
  } catch {
    data = {};
  }
  const doc = (data?.documents || [])[0] || {};
  const c = doc?.confidenceScores || {};
  return {
    label: mapLabel(doc?.sentiment),
    reason: '',
    scores: { positive: Number(c?.positive || 0), neutral: Number(c?.neutral || 0), negative: Number(c?.negative || 0) },
    raw: data,
  };
}