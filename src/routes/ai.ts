import { Router } from 'express';
import { analyzeOneWithApilayer, normalizeApilayer } from '../services/apilayerSentiment';

const router = Router();

router.post('/ai/sentiment-batch', async (req, res) => {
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

      const resp = await analyzeOneWithApilayer(text, base, key);

      if (!resp.ok) {
        const reason = resp.payload?.message || `Error ${resp.status}`;
        results.push({ index: i, text, sentiment: 'neutral', score_hint: null, reasons: reason, palabras_clave: [] });
        continue;
      }

      const norm = normalizeApilayer(resp.payload, text);
      results.push({ index: i, text, ...norm });
    }

    return res.status(200).json({ provider: 'apilayer', results });
  } catch (e) {
    return res.status(500).json({ error: e.message || 'Internal error' });
  }
});

export default router;
