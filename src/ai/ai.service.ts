type Sentiment = 'POSITIVO'|'NEGATIVO'|'NEUTRAL';
export type AiOut = { label: Sentiment; reason: string; scores?: {positive:number;neutral:number;negative:number}; raw?: any };

function mapAzureLabel(x?: string): Sentiment {
  const s = (x||'').toLowerCase();
  if (s === 'positive') return 'POSITIVO';
  if (s === 'negative') return 'NEGATIVO';
  return 'NEUTRAL';
}

export async function analyzeSentimentAzure(text: string): Promise<AiOut> {
  const endpoint = (process.env.AZURE_TA_ENDPOINT || '').replace(/\/+$/,'');
  const key = process.env.AZURE_TA_KEY || '';
  const timeout = Number(process.env.TIMEOUT_MS_AI || '7000');

  if (!endpoint || !key) {
    return { label:'NEUTRAL', reason:'Faltan AZURE_TA_ENDPOINT/AZURE_TA_KEY', scores:{positive:0,neutral:1,negative:0} };
  }

  const url = `${endpoint}/text/analytics/v3.1/sentiment?language=es`;
  const body = { documents: [{ id:'1', language:'es', text }] };
  const headers = {
    'Content-Type': 'application/json',
    'Accept': 'application/json',
    'Ocp-Apim-Subscription-Key': key,
  } as Record<string,string>;

  const ctrl = new AbortController();
  const to = setTimeout(() => ctrl.abort(), timeout);
  let res: Response;
  try {
    res = await fetch(url, { method:'POST', headers, body: JSON.stringify(body), signal: ctrl.signal } as any);
  } finally {
    clearTimeout(to);
  }

  const data: any = await (res as any).json().catch(()=>({}));
  const doc = data?.documents?.[0] || {};
  const c = doc?.confidenceScores || {};
  return {
    label: mapAzureLabel(doc?.sentiment),
    reason: '',
    scores: { positive: Number(c.positive||0), neutral: Number(c.neutral||0), negative: Number(c.negative||0) },
    raw: data
  };
}