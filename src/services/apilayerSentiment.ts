export async function analyzeOneWithApilayer(text, baseUrl, apiKey) {
  const url = `${baseUrl}/analysis`;
  const r = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'text/plain',
      'apikey': apiKey,
    },
    body: text,
  });

  const payload = await r.json().catch(() => ({}));

  return { ok: r.ok, status: r.status, payload };
}

export function normalizeApilayer(payload, originalText) {
  const raw = String(
    payload?.label ?? payload?.result ?? payload?.sentiment ?? ''
  ).toLowerCase();

  let sentiment = 'neutral';
  if (raw.includes('pos')) sentiment = 'positivo';
  else if (raw.includes('neg')) sentiment = 'negativo';

  // Score puede venir en distintas escalas: probability/score
  let scoreRaw = null;
  if (typeof payload?.probability === 'number') scoreRaw = payload.probability;
  else if (typeof payload?.score === 'number') scoreRaw = payload.score;

  // Normalización: si >1 asumimos escala 0..4 y dividimos por 4; si 0..1 dejamos tal cual
  let score_hint = null;
  if (typeof scoreRaw === 'number') {
    score_hint = (scoreRaw > 1) ? Math.max(0, Math.min(1, scoreRaw / 4)) : scoreRaw;
  }

  const palabras = extractKeywords(originalText);
  const reasonsBase = buildReasons(sentiment, palabras, 'es');

  // Refuerzo negativo: si proveedor dice neutral pero hay señales negativas, bajamos a "negativo"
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
    'pésimo',
    'terrible',
    'deficiente',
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