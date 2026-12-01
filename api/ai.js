import crypto from 'crypto';
import * as util from './com/sheet.js';

const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-2.5-flash';
const DEEPSEEK_MODEL = 'deepseek-chat';
const DEEPSEEK_URL = 'https://api.deepseek.com/chat/completions';

function isAuthorized(req) {
  const expected = process.env.PWTOKEN;
  if (!expected) return true;
  const raw = String(req.headers?.authorization || '').replace(/^Bearer\s+/i, '').trim();
  const a = Buffer.from(raw, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function normalizeAiProvider(raw) {
  const val = String(raw ?? 'deepseek').trim().toLowerCase();
  if (val === 'gemini' || val === 'gemine') return 'gemini';
  if (val === 'deepseek') return 'deepseek';
  return null;
}

async function callGemini(prompt, systemInstruction) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw Object.assign(new Error('GEMINI_API_KEY is not configured'), { statusCode: 500 });
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(GEMINI_MODEL)}:generateContent`;
  const payload = {
    contents: [{ parts: [{ text: prompt }] }],
  };
  if (systemInstruction) {
    payload.systemInstruction = { parts: [{ text: systemInstruction }] };
  }

  const response = await fetch(url, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-goog-api-key': apiKey,
    },
    body: JSON.stringify(payload),
    signal: AbortSignal.timeout(45000),
  });

  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }

  if (!response.ok) {
    const msg = json?.error?.message || response.statusText || 'Gemini upstream error';
    throw Object.assign(new Error(`Gemini Error: ${msg}`), {
      statusCode: response.status >= 400 ? response.status : 502,
    });
  }

  const parts = json?.candidates?.[0]?.content?.parts;
  const text = Array.isArray(parts)
    ? parts.map((p) => p?.text || '').join('').trim()
    : '';
  if (!text) {
    const finishReason = json?.candidates?.[0]?.finishReason;
    const msg = finishReason
      ? `Gemini returned an empty response (${finishReason})`
      : 'Gemini returned an empty response';
    throw Object.assign(new Error(msg), { statusCode: 502 });
  }

  return { ai: 'gemini', model: GEMINI_MODEL, result: text };
}

async function callDeepSeek(prompt, systemInstruction) {
  const apiKey = process.env.DEEPSEEK_API_KEY;
  if (!apiKey) {
    throw Object.assign(new Error('DEEPSEEK_API_KEY is not configured'), { statusCode: 500 });
  }

  const messages = [];
  if (systemInstruction) {
    messages.push({ role: 'system', content: systemInstruction });
  }
  messages.push({ role: 'user', content: prompt });

  const response = await fetch(DEEPSEEK_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${apiKey}`,
    },
    body: JSON.stringify({
      model: DEEPSEEK_MODEL,
      messages,
      temperature: 0.7,
    }),
    signal: AbortSignal.timeout(45000),
  });

  let json = null;
  try {
    json = await response.json();
  } catch {
    json = null;
  }

  if (!response.ok) {
    const msg = json?.error?.message || response.statusText || 'DeepSeek upstream error';
    throw Object.assign(new Error(`DeepSeek Error: ${msg}`), { statusCode: response.status >= 400 ? response.status : 502 });
  }

  const text = json?.choices?.[0]?.message?.content?.trim();
  if (!text) {
    throw Object.assign(new Error('DeepSeek returned an empty response'), { statusCode: 502 });
  }

  return { ai: 'deepseek', model: DEEPSEEK_MODEL, result: text };
}

export default async function handler(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET,POST,OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization');

  if (req.method === 'OPTIONS') {
    return res.status(200).end();
  }

  const reqId = crypto.randomBytes(4).toString('hex');
  const startedAt = Date.now();

  if (req.method !== 'POST' && req.method !== 'GET') {
    const errMsg = `[${reqId}] Error: Method ${req.method} not allowed`;
    console.error(`[api/ai]${errMsg}`);
    await writeLog(errMsg);
    return res.status(405).json({ success: false, error: `Method ${req.method} not allowed` });
  }

  if (!isAuthorized(req)) {
    const errMsg = `[${reqId}] Error: Unauthorized`;
    console.error(`[api/ai]${errMsg}`);
    await writeLog(errMsg);
    return res.status(401).json({ success: false, error: 'Unauthorized' });
  }

  let body = req.body;
  if (typeof body === 'string') {
    try {
      body = body.trim() ? JSON.parse(body) : {};
    } catch (parseErr) {
      const errMsg = `[${reqId}] Error: Invalid JSON in request body - ${parseErr.message}`;
      console.error(`[api/ai]${errMsg}`);
      await writeLog(errMsg);
      return res.status(400).json({ success: false, error: 'Invalid JSON in request body' });
    }
  }
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    body = {};
  }

  const params = { ...(req.query || {}), ...body };
  const rawPrompt = params.prompt ?? params.promt;
  const prompt = typeof rawPrompt === 'string' ? rawPrompt.trim() : '';

  if (!prompt) {
    const errMsg = `[${reqId}] Error: Missing required field: prompt`;
    console.error(`[api/ai]${errMsg}`);
    await writeLog(errMsg);
    return res.status(400).json({ success: false, error: 'Missing required field: prompt' });
  }
  if (prompt.length > 100000) {
    const errMsg = `[${reqId}] Error: Prompt exceeds maximum length (${prompt.length} chars)`;
    console.error(`[api/ai]${errMsg}`);
    await writeLog(errMsg);
    return res.status(400).json({ success: false, error: 'Prompt exceeds maximum length (100000 chars)' });
  }

  const provider = normalizeAiProvider(params.ai ?? params.provider ?? 'deepseek');
  if (!provider) {
    const errMsg = `[${reqId}] Error: Invalid ai parameter (${String(params.ai ?? params.provider)})`;
    console.error(`[api/ai]${errMsg}`);
    await writeLog(errMsg);
    return res.status(400).json({
      success: false,
      error: "Invalid ai parameter. Supported values: 'deepseek', 'gemini'",
    });
  }

  const rawSystem = params.systemInstruction ?? params.system;
  const systemInstruction = typeof rawSystem === 'string' && rawSystem.trim() ? rawSystem.trim() : '';
  if (systemInstruction.length > 20000) {
    const errMsg = `[${reqId}] Error: systemInstruction exceeds maximum length (${systemInstruction.length} chars)`;
    console.error(`[api/ai]${errMsg}`);
    await writeLog(errMsg);
    return res.status(400).json({ success: false, error: 'systemInstruction exceeds maximum length' });
  }

  const enableFallback = params.fallback === true || String(params.fallback).toLowerCase() === 'true';

  const reqLog = `[${reqId}] Request | ai=${provider} | fallback=${enableFallback} | system=${systemInstruction || '(none)'}\nPrompt:\n${prompt}`;
  console.log(`[api/ai]${reqLog}`);
  await writeLog(reqLog);

  const invoke = (target) => (target === 'deepseek'
    ? callDeepSeek(prompt, systemInstruction)
    : callGemini(prompt, systemInstruction));

  try {
    const output = await invoke(provider);
    const ms = Date.now() - startedAt;
    const resLog = `[${reqId}] Response (${ms}ms) | ai=${output.ai} | model=${output.model}\nText:\n${output.result}`;
    console.log(`[api/ai]${resLog}`);
    await writeLog(resLog);
    return res.status(200).json({ success: true, ...output });
  } catch (primaryErr) {
    const primaryErrLog = `[${reqId}] ${provider} error (${Date.now() - startedAt}ms): ${primaryErr.message}`;
    console.error(`[api/ai]${primaryErrLog}`, primaryErr.stack || '');
    await writeLog(`${primaryErrLog}${primaryErr.stack ? `\n${primaryErr.stack}` : ''}`);

    if (enableFallback) {
      const secondary = provider === 'deepseek' ? 'gemini' : 'deepseek';
      try {
        const fallbackOutput = await invoke(secondary);
        const ms = Date.now() - startedAt;
        const fbLog = `[${reqId}] Fallback response (${ms}ms) | ai=${fallbackOutput.ai} (from ${provider}) | model=${fallbackOutput.model}\nText:\n${fallbackOutput.result}`;
        console.log(`[api/ai]${fbLog}`);
        await writeLog(fbLog);
        return res.status(200).json({ success: true, ...fallbackOutput, fallbackFrom: provider });
      } catch (secondaryErr) {
        const fbErrLog = `[${reqId}] Fallback ${secondary} error (${Date.now() - startedAt}ms): ${secondaryErr.message}`;
        console.error(`[api/ai]${fbErrLog}`, secondaryErr.stack || '');
        await writeLog(`${fbErrLog}${secondaryErr.stack ? `\n${secondaryErr.stack}` : ''}`);
        return res.status(502).json({
          success: false,
          error: `${provider} failed (${primaryErr.message}); ${secondary} failed (${secondaryErr.message})`,
        });
      }
    }

    const status = Number.isInteger(primaryErr.statusCode) && primaryErr.statusCode >= 400 && primaryErr.statusCode < 600
      ? primaryErr.statusCode
      : 500;
    return res.status(status).json({ success: false, error: primaryErr.message });
  }
}

/**
 * Hàm ghi Log được đưa ra ngoài scope export để tận dụng tối đa cơ chế Hoisting
 */
function writeLog(message) {
  const safeMsg = String(message ?? '');
  return util.writeLog(safeMsg.length > 49000 ? safeMsg.slice(0, 49000) : safeMsg, 'AI ANALYSIS');
}
