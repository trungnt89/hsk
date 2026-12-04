import https from 'https';
import axios from 'axios';

const MAX_BATCH_ITEMS = 40;
const MAX_TEXT_LENGTH = 12000;
const MAX_TOTAL_CHARS = 45000;
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36';
const JA_CHAR_RE = /[\u3040-\u30ff\u3400-\u4dbf\u4e00-\u9fff]/;

const keepAliveAgent = new https.Agent({ keepAlive: true, maxSockets: 24 });
const axiosFast = axios.create({
  httpsAgent: keepAliveAgent,
  headers: { 'User-Agent': UA },
  validateStatus: () => true,
});

const TRANS_CACHE_MAX = 500;
const TRANS_CACHE_TTL_MS = 30 * 60 * 1000;
const GOOGLE_COOLDOWN_MS = 60 * 1000;
const transCache = new Map();
let googleCooldownUntil = 0;

function getCachedTranslation(sl, text) {
  const key = `${sl}::${text}`;
  const entry = transCache.get(key);
  if (!entry) return null;
  if (Date.now() - entry.ts > TRANS_CACHE_TTL_MS) {
    transCache.delete(key);
    return null;
  }
  transCache.delete(key);
  transCache.set(key, entry);
  return entry.val;
}

function setCachedTranslation(sl, text, val) {
  if (!val || !val.text || text.length > 1000) return;
  const key = `${sl}::${text}`;
  if (transCache.has(key)) transCache.delete(key);
  else if (transCache.size >= TRANS_CACHE_MAX) {
    const oldestKey = transCache.keys().next().value;
    if (oldestKey !== undefined) transCache.delete(oldestKey);
  }
  transCache.set(key, { val, ts: Date.now() });
}

function firstNonEmptyResult(promises) {
  if (!promises || promises.length === 0) return Promise.resolve(null);
  return new Promise((resolve) => {
    let settled = false;
    let remaining = promises.length;
    for (const p of promises) {
      Promise.resolve(p)
        .then((val) => {
          if (!settled && val) {
            settled = true;
            resolve(val);
            return;
          }
          remaining--;
          if (!settled && remaining === 0) resolve(null);
        })
        .catch(() => {
          remaining--;
          if (!settled && remaining === 0) resolve(null);
        });
    }
  });
}

function normalizeSourceLang(raw) {
  if (raw === undefined || raw === null || raw === '') return 'auto';
  const val = String(raw).trim().toLowerCase();
  if (val === 'auto') return 'auto';
  if (val === 'en' || val === 'eng' || val === 'english' || val === 'en-vi' || val === 'en2vi' || val === 'envi') {
    return 'en';
  }
  if (val === 'ja' || val === 'jp' || val === 'jpn' || val === 'japanese' || val === 'ja-vi' || val === 'jp-vi' || val === 'ja2vi' || val === 'javi') {
    return 'ja';
  }
  return null;
}

function normalizeTargetLang(raw) {
  if (raw === undefined || raw === null || raw === '') return 'vi';
  const val = String(raw).trim().toLowerCase();
  if (val === 'vi' || val === 'vn' || val === 'vie' || val === 'vietnamese') {
    return 'vi';
  }
  return null;
}

function resolveLangForText(text, requestedSl) {
  if (requestedSl === 'en' || requestedSl === 'ja') return requestedSl;
  return JA_CHAR_RE.test(String(text || '')) ? 'ja' : 'en';
}

function splitTextForTranslate(text, maxLen = 700) {
  const clean = String(text || '').trim();
  if (!clean) return [];
  if (clean.length <= maxLen) return [clean];

  const chunks = [];
  let rest = clean;
  while (rest.length > maxLen) {
    let cut = rest.lastIndexOf('\n', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('. ', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf('。', maxLen);
    if (cut < maxLen * 0.4) cut = rest.lastIndexOf(' ', maxLen);
    if (cut < maxLen * 0.3) cut = maxLen;
    chunks.push(rest.slice(0, cut + 1).trim());
    rest = rest.slice(cut + 1).trim();
  }
  if (rest) chunks.push(rest);
  return chunks;
}

function decodeBasicEntities(str) {
  return String(str || '')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');
}

async function fetchGoogleWithClient(chunks, sl, clientName) {
  const parts = [];
  for (const chunk of chunks) {
    const url = `https://translate.googleapis.com/translate_a/single?client=${clientName}&sl=${encodeURIComponent(sl)}&tl=vi&dt=t&q=${encodeURIComponent(chunk)}`;
    const res = await axiosFast.get(url, {
      timeout: 3000,
      maxRedirects: 0,
    });

    if (res.status === 429 || res.status === 403 || (res.status >= 300 && res.status < 400)) {
      googleCooldownUntil = Date.now() + GOOGLE_COOLDOWN_MS;
      return null;
    }
    if (res.status !== 200 || !Array.isArray(res.data) || !Array.isArray(res.data[0])) {
      return null;
    }

    const translated = res.data[0]
      .map(seg => (Array.isArray(seg) && typeof seg[0] === 'string' ? seg[0] : ''))
      .join('');
    parts.push(translated);
  }
  const merged = parts.join(' ').replace(/\s+\n/g, '\n').trim();
  return merged || null;
}

async function translateViaGoogle(text, sl, reqState) {
  if (reqState.googleBlocked || Date.now() < googleCooldownUntil) return null;
  const chunks = splitTextForTranslate(text, 750);

  const result = await firstNonEmptyResult([
    fetchGoogleWithClient(chunks, sl, 'at'),
    fetchGoogleWithClient(chunks, sl, 'gtx'),
  ]);

  if (result) return result;
  reqState.googleBlocked = true;
  return null;
}

async function lookupMaziiJaWord(query) {
  const clean = String(query || '').trim();
  if (!clean || clean.length > 24 || /[\s\r\n]/.test(clean)) return null;

  try {
    const res = await axiosFast.post(
      'https://mazii.net/api/search/word',
      {
        dict: 'javi',
        limit: 5,
        page: 1,
        query: clean,
        type: 'word',
      },
      {
        timeout: 4500,
        headers: { 'Content-Type': 'application/json' },
      }
    );

    if (res.status !== 200 || !res.data) return null;
    const words = Array.isArray(res.data?.data?.words) ? res.data.data.words : [];
    if (words.length === 0) return null;

    const exact = words.find(w => String(w?.word || '').trim() === clean) || words[0];
    const meanings = Array.isArray(exact?.means)
      ? exact.means.map(m => String(m?.mean || '').trim()).filter(Boolean)
      : [];
    const shortMean = String(exact?.short_mean || '').trim() || meanings.slice(0, 3).join('; ');
    const phonetic = String(exact?.phonetic || '').trim();

    if (!shortMean && meanings.length === 0) return null;
    return {
      shortMean,
      phonetic,
      meanings: meanings.slice(0, 5),
      raw: res.data,
    };
  } catch {
    return null;
  }
}

async function translateViaMyMemory(text, sl) {
  const chunks = splitTextForTranslate(text, 440);
  const parts = [];

  for (const chunk of chunks) {
    const url = `https://api.mymemory.translated.net/get?q=${encodeURIComponent(chunk)}&langpair=${encodeURIComponent(`${sl}|vi`)}`;
    const res = await axiosFast.get(url, { timeout: 5500 });

    if (res.status !== 200 || !res.data) return null;
    const respStatus = Number(res.data?.responseStatus || 0);
    const translated = decodeBasicEntities(String(res.data?.responseData?.translatedText || '').trim());
    if ((respStatus && respStatus !== 200) || !translated || /^MYMEMORY WARNING:/i.test(translated)) {
      return null;
    }
    parts.push(translated);
  }

  const merged = parts.join(' ').replace(/\s+\n/g, '\n').trim();
  return merged || null;
}

async function translateOne(text, requestedSl, reqState) {
  const sl = resolveLangForText(text, requestedSl);
  const cached = getCachedTranslation(sl, text);
  if (cached) return cached;

  let phonetic = '';
  let dictMeanings = [];

  const isShortJaWord = sl === 'ja' && text.length <= 24 && !/[\s\r\n]/.test(text);
  const maziiPromise = isShortJaWord ? lookupMaziiJaWord(text) : Promise.resolve(null);
  const googleActive = !reqState.googleBlocked && Date.now() >= googleCooldownUntil;

  // Start fallback concurrently so a rate-limited Google response causes zero extra wait
  const mmPromise = translateViaMyMemory(text, sl).catch(() => null);
  const googleText = googleActive
    ? await translateViaGoogle(text, sl, reqState).catch(() => null)
    : null;

  if (googleText) {
    const maziiInfo = isShortJaWord
      ? await Promise.race([maziiPromise, new Promise(r => setTimeout(() => r(null), 160))])
      : null;
    if (maziiInfo) {
      phonetic = maziiInfo.phonetic;
      dictMeanings = maziiInfo.meanings;
    }
    const result = { text: googleText, sl, provider: 'google', phonetic, dictMeanings };
    setCachedTranslation(sl, text, result);
    return result;
  }

  if (isShortJaWord) {
    const fastAlt = await firstNonEmptyResult([
      maziiPromise.then(info => (info && info.shortMean ? { kind: 'mazii', info } : null)),
      mmPromise.then(mm => (mm ? { kind: 'mm', text: mm } : null)),
    ]);
    if (fastAlt && fastAlt.kind === 'mazii') {
      const info = fastAlt.info;
      const result = {
        text: info.shortMean,
        sl,
        provider: 'mazii',
        phonetic: info.phonetic || '',
        dictMeanings: info.meanings || [],
      };
      setCachedTranslation(sl, text, result);
      return result;
    }
    if (fastAlt && fastAlt.kind === 'mm') {
      const quickMazii = await Promise.race([maziiPromise, new Promise(r => setTimeout(() => r(null), 80))]);
      const result = {
        text: fastAlt.text,
        sl,
        provider: 'mymemory',
        phonetic: quickMazii?.phonetic || '',
        dictMeanings: quickMazii?.meanings || [],
      };
      setCachedTranslation(sl, text, result);
      return result;
    }
  }

  const mmText = await mmPromise;
  if (mmText) {
    const result = { text: mmText, sl, provider: 'mymemory', phonetic, dictMeanings };
    setCachedTranslation(sl, text, result);
    return result;
  }

  return null;
}

async function mapWithConcurrency(items, concurrency, fn) {
  const results = new Array(items.length);
  let nextIdx = 0;

  async function worker() {
    while (true) {
      const i = nextIdx++;
      if (i >= items.length) break;
      results[i] = await fn(items[i], i);
    }
  }

  const workers = [];
  const count = Math.min(concurrency, items.length);
  for (let i = 0; i < count; i++) workers.push(worker());
  await Promise.all(workers);
  return results;
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type');

  if (req.method === 'OPTIONS') return res.status(200).end();
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ ok: false, error: 'Method Not Allowed' });
  }

  let body = {};
  if (req.method === 'POST') {
    if (typeof req.body === 'string') {
      try {
        body = JSON.parse(req.body || '{}');
      } catch {
        return res.status(400).json({ ok: false, error: 'Invalid JSON body' });
      }
    } else if (req.body && typeof req.body === 'object') {
      body = req.body;
    }
  }

  const params = req.method === 'GET' ? (req.query || {}) : body;

  // Preserve legacy Japanese Kanji & Mazii word dictionary API for /com/japanese-lookup.js
  const hasExplicitTranslationFields =
    params.texts !== undefined ||
    params.text !== undefined ||
    params.sl !== undefined ||
    params.tl !== undefined ||
    params.from !== undefined ||
    params.to !== undefined ||
    params.lang !== undefined;

  if (req.method === 'POST' && !hasExplicitTranslationFields && (params.type === 'kanji' || params.type === 'word')) {
    const queryText = typeof params.query === 'string' ? params.query.trim() : '';
    if (!queryText) return res.status(400).json({ error: 'Missing query' });
    if (queryText.length > 200) return res.status(400).json({ error: 'Query too long' });

    try {
      const headers = { 'Content-Type': 'application/json', 'User-Agent': UA };
      if (params.type === 'kanji') {
        const url = `https://mazii.net/api/mazii/${encodeURIComponent(queryText)}/10`;
        const response = await axios.get(url, { headers, timeout: 8000 });
        return res.status(200).json(response.data);
      }
      const response = await axios.post(
        'https://mazii.net/api/search/word',
        { dict: 'javi', limit: 5, page: 1, query: queryText, type: 'word' },
        { headers, timeout: 8000 }
      );
      return res.status(200).json(response.data);
    } catch (error) {
      return res.status(502).json({ error: 'Mazii lookup failed', message: error.message });
    }
  }

  // Dedicated EN->VI / JA->VI translation API
  const rawSl = params.sl ?? params.from ?? params.lang ?? (params.type && params.type !== 'translate' ? params.type : 'auto');
  const sl = normalizeSourceLang(rawSl);
  if (!sl) {
    return res.status(400).json({
      ok: false,
      error: 'API chỉ hỗ trợ dịch tiếng Anh (en) hoặc tiếng Nhật (ja/jp) sang tiếng Việt (vi).',
    });
  }

  const rawTl = params.tl ?? params.to ?? 'vi';
  const tl = normalizeTargetLang(rawTl);
  if (!tl) {
    return res.status(400).json({
      ok: false,
      error: 'API chỉ hỗ trợ dịch sang tiếng Việt (tl=vi).',
    });
  }

  let inputList = [];
  if (Array.isArray(params.texts)) {
    inputList = params.texts;
  } else if (params.text !== undefined || params.q !== undefined || params.query !== undefined) {
    const single = params.text ?? params.q ?? params.query;
    inputList = [single];
  } else {
    return res.status(400).json({ ok: false, error: 'Missing text or texts' });
  }

  if (inputList.length === 0 || inputList.length > MAX_BATCH_ITEMS) {
    return res.status(400).json({ ok: false, error: `texts must contain 1 to ${MAX_BATCH_ITEMS} items` });
  }

  const normalizedInputs = [];
  let totalChars = 0;
  for (const rawItem of inputList) {
    if (typeof rawItem !== 'string' && typeof rawItem !== 'number') {
      return res.status(400).json({ ok: false, error: 'Each text item must be a string' });
    }
    const clean = String(rawItem).trim();
    if (clean.length > MAX_TEXT_LENGTH) {
      return res.status(400).json({ ok: false, error: `Each text item exceeds ${MAX_TEXT_LENGTH} characters` });
    }
    totalChars += clean.length;
    if (totalChars > MAX_TOTAL_CHARS) {
      return res.status(400).json({ ok: false, error: `Total characters exceed ${MAX_TOTAL_CHARS}` });
    }
    normalizedInputs.push(clean);
  }

  if (normalizedInputs.every(t => !t)) {
    return res.status(400).json({ ok: false, error: 'Empty translation text' });
  }

  const reqState = { googleBlocked: false };

  try {
    const results = await mapWithConcurrency(normalizedInputs, 3, async (itemText) => {
      if (!itemText) {
        return { text: '', sl: sl === 'auto' ? 'en' : sl, provider: 'none', phonetic: '', dictMeanings: [] };
      }
      return await translateOne(itemText, sl, reqState);
    });

    if (results.some((r, i) => normalizedInputs[i] && (!r || !r.text))) {
      return res.status(502).json({
        ok: false,
        error: 'Translation providers temporarily unavailable',
      });
    }

    const translations = results.map(r => r.text);
    const firstValid = results.find(r => r && r.provider !== 'none') || results[0];

    return res.status(200).json({
      ok: true,
      sl: firstValid ? firstValid.sl : (sl === 'auto' ? 'en' : sl),
      tl: 'vi',
      translation: translations[0] || '',
      translations,
      provider: firstValid ? firstValid.provider : 'unknown',
      ...(firstValid && firstValid.phonetic ? { phonetic: firstValid.phonetic } : {}),
      ...(firstValid && Array.isArray(firstValid.dictMeanings) && firstValid.dictMeanings.length > 0
        ? { dictMeanings: firstValid.dictMeanings }
        : {}),
    });
  } catch (error) {
    console.error('[api/mazii] Translation error:', error.message);
    return res.status(500).json({ ok: false, error: 'Translation failed' });
  }
}