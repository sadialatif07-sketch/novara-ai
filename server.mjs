
import http from 'node:http';
import { readFileSync } from 'node:fs';
import { createHash, timingSafeEqual } from 'node:crypto';
import { ai, checkInput, checkOutput } from './mod.mjs';

const PORT = Number(process.env.PORT) || 3000;
const hits = [];
const PASS = process.env.APP_PASSWORD || '';
const LIMIT = Number(process.env.DAILY_LIMIT) || 100;

if (PASS.length < 12) {
  console.error('Set APP_PASSWORD (at least 12 characters).');
  process.exit(1);
}

const hash = v => createHash('sha256').update(v).digest();
let day = '';
let used = 0;
const fails = [];

function auth(h = '') {
  const now = Date.now();
  while (fails.length && fails[0] <= now - 900000) fails.shift();
  if (fails.length >= 10) return 429;
  if (!h.startsWith('Basic ')) return 401;

  const d = Buffer.from(h.slice(6), 'base64').toString();
  const password = d.slice(d.indexOf(':') + 1);

  if (timingSafeEqual(hash(password), hash(PASS))) return 200;
  fails.push(now);
  return 401;
}

const SYSTEM =
  'You are NOVARA AI, a friendly, professional assistant. Give clear, structured answers, admit uncertainty and never invent facts. You have no live web access. Respect privacy and decline harmful requests. Reply in the language and script the user writes in.';

function why(status) {
  return ({
    400: 'Google AI refused the request. Check the model and API settings.',
    401: 'API key rejected. Check GEMINI_API_KEY in Render.',
    403: 'API key access is restricted. Check its permissions.',
    404: 'Model not found. Check GEMINI_MODEL in Render.',
    429: 'API quota or rate limit reached. Try again later.',
    500: 'Google AI service error. Try again later.',
    503: 'Google AI is temporarily unavailable. Try again shortly.'
  })[status] || `AI service error (${status}).`;
}

async function chat(messages) {
  if (!process.env.GEMINI_API_KEY) {
    return [500, { error: 'No API key. Add GEMINI_API_KEY in Render settings.' }];
  }

  const now = Date.now();
  while (hits.length && hits[0] < now - 60000) hits.shift();

  if (hits.length >= 8) {
    return [429, { error: 'Test limit: 8 messages a minute.' }];
  }
  hits.push(now);

  const today = new Date().toISOString().slice(0, 10);
  if (today !== day) {
    day = today;
    used = 0;
  }

  if (used >= LIMIT) {
    return [429, { error: 'Daily test limit reached.' }];
  }
  used++;

  let history = messages.slice(-20);
  let size = history.reduce((n, m) => n + m.content.length, 0);

  while (history.length > 1 && size > 30000) {
    size -= history.shift().content.length;
  }

  const bad = await checkInput(history);
  if (bad) {
    return [422, { error: 'Blocked by the safety filter.' }];
  }

  const response = await ai({
    max_tokens: 8000,
    system: SYSTEM,
    messages: history
  }, 90000);

  if (!response.ok) {
    const details = await response.text();
    console.error('Gemini API error:', details);
    return [502, { error: why(response.status) }];
  }

  const data = await response.json();

  if (data.stop_reason === 'refusal') {
    return [422, { error: 'The AI declined this request.' }];
  }

  let reply = data.content.map(c => c.text || '').join('');

  if (!reply) {
    return [502, { error: 'The AI returned an empty reply. Try again.' }];
  }

  if (data.stop_reason === 'max_tokens') {
    reply += '\n[Reply cut off at the length limit]';
  }

  const outputBad = await checkOutput(reply);
  if (outputBad) {
    return [422, { error: 'Reply withheld by the safety filter.' }];
  }

  return [200, { reply }];
}

http.createServer(async (req, res) => {
  const send = (status, data) => {
    res.writeHead(status, { 'content-type': 'application/json' });
    res.end(JSON.stringify(data));
  };

  res.setHeader('x-frame-options', 'DENY');
  res.setHeader('x-content-type-options', 'nosniff');
  res.setHeader('cache-control', 'no-store');

  if (req.url === '/health') {
    return send(200, { ok: true });
  }

  const result = auth(req.headers.authorization);

  if (result !== 200) {
    if (result === 401) {
      res.setHeader(
        'www-authenticate',
        'Basic realm="NOVARA AI", charset="UTF-8"'
      );
    }
    return send(result, {
      error: result === 429
        ? 'Too many wrong passwords. Wait 15 minutes.'
        : 'Password required'
    });
  }

  const origin = req.headers.origin;
  if (origin) {
    try {
      if (new URL(origin).host !== req.headers.host) {
        return send(403, { error: 'Forbidden' });
      }
    } catch {
      return send(403, { error: 'Forbidden' });
    }
  }

  if (req.method === 'GET' && req.url === '/') {
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    return res.end(readFileSync(new URL('index.html', import.meta.url)));
  }

  if (req.method !== 'POST' || req.url !== '/chat') {
    return send(404, { error: 'Not found' });
  }

  if (!req.headers['content-type']?.startsWith('application/json')) {
    return send(415, { error: 'JSON only' });
  }

  let body = '';
  for await (const chunk of req) {
    body += chunk;
    if (body.length > 200000) {
      return send(413, { error: 'Chat too long. Start a new chat.' });
    }
  }

  let messages;
  try {
    messages = JSON.parse(body).messages;
    if (
      !Array.isArray(messages) ||
      !messages.length ||
      !messages.every(m =>
        m &&
        ['user', 'assistant'].includes(m.role) &&
        typeof m.content === 'string' &&
        m.content.length > 0
      ) ||
      messages[messages.length - 1].role !== 'user' ||
      messages[messages.length - 1].content.length > 8000
    ) {
      throw new Error('Invalid messages');
    }
  } catch {
    return send(400, { error: 'Invalid message (maximum 8000 characters).' });
  }

  try {
    send(...await chat(messages));
  } catch (error) {
    console.error(error.message);
    send(502, {
      error: error.name === 'TimeoutError'
        ? 'The AI took too long. Try again.'
        : 'Could not complete the request. Check your settings and retry.'
    });
  }
}).listen(PORT, '0.0.0.0', () => {
  console.log('NOVARA AI preview listening on port ' + PORT);
});
