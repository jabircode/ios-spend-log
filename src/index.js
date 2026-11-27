/**
 * Spend Log — Cloudflare Worker.
 *
 *   POST /log            the iOS Shortcut writes here (token in the form body)
 *   GET  /               dashboard (cookie session)
 *   POST /tx/review      set an amount / drop an unparseable row
 *   POST /rules          add or update a category rule
 *   POST /rules/delete   remove a rule
 *   GET  /health         deploy check, includes a D1 round-trip
 *
 * Every mutation is a plain form POST, so the UI needs no client-side JS and
 * cannot drift from the API.
 */

import { ingest } from './ingest.js';
import * as store from './store.js';
import { renderDashboard, renderLogin } from './views.js';
import {
  telegramConfigured,
  generateCode,
  hashCode,
  sendTelegram,
  messageFor,
  CODE_TTL_MINUTES,
  RESEND_COOLDOWN_SECONDS,
  MAX_SENDS_PER_HOUR,
  MAX_ATTEMPTS,
} from './otp.js';

const SECURITY_HEADERS = {
  'x-content-type-options': 'nosniff',
  'x-frame-options': 'DENY',
  'referrer-policy': 'no-referrer',
  'content-security-policy':
    "default-src 'none'; style-src 'unsafe-inline'; form-action 'self'; frame-ancestors 'none'; base-uri 'none'",
};

// Anything larger than a notification is not a notification.
const MAX_BODY_BYTES = 8192;

const COOKIE = 'spend_session';
const MAX_AGE = 60 * 60 * 24 * 30;
const SESSION_VERSION = 'v2';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    const path = url.pathname;

    try {
      const declared = Number(request.headers.get('content-length') || 0);
      if (request.method === 'POST' && declared > MAX_BODY_BYTES) {
        return json({ ok: false, error: 'BODY_TOO_LARGE', limit: MAX_BODY_BYTES }, 413);
      }

      if (path === '/log' && request.method === 'POST') return await handleLog(request, env);
      if (path === '/log') {
        return json(
          { ok: false, error: 'METHOD_NOT_ALLOWED', hint: 'POST with form fields token, app, text' },
          405
        );
      }
      if (path === '/health') return await handleHealth(env);
      if (path === '/login' && request.method === 'GET') {
        return html(renderLogin({ stage: 'start', telegram: telegramConfigured(env) }));
      }
      if (path === '/login/send' && request.method === 'POST') return await handleLoginSend(request, env);
      if (path === '/login/verify' && request.method === 'POST') return await handleLoginVerify(request, env);
      if (path === '/logout') return redirect('/login', clearCookie());

      if (!(await isAuthed(request, env))) {
        if (request.method === 'GET' || request.method === 'HEAD') {
          return html(renderLogin({ stage: 'start', telegram: telegramConfigured(env) }), 401);
        }
        return json({ ok: false, error: 'UNAUTHORISED' }, 401);
      }

      if (path === '/' && request.method === 'GET') return html(await dashboard(env, url));
      if (path === '/tx/review' && request.method === 'POST') return await handleReview(request, env);
      if (path === '/rules' && request.method === 'POST') return await handleRuleAdd(request, env);
      if (path === '/rules/delete' && request.method === 'POST') return await handleRuleDelete(request, env);

      return new Response('Not found', { status: 404 });
    } catch (err) {
      return json({ ok: false, error: String((err && err.message) || err) }, 500);
    }
  },
};

// ---------------------------------------------------------------------------
// Ingestion
// ---------------------------------------------------------------------------

async function handleLog(request, env) {
  if (!env.LOG_TOKEN) return json({ ok: false, error: 'TOKEN_NOT_CONFIGURED' }, 500);

  const body = await readBody(request);
  const bearer = String(request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '');
  const headerToken = request.headers.get('token') || request.headers.get('x-spend-token') || '';
  const token = String(body.token || headerToken || bearer || '');

  if (!constantTimeEqual(token, env.LOG_TOKEN)) return json({ ok: false, error: 'BAD_TOKEN' }, 403);

  // A body-less POST is the most common wiring mistake: say so instead of
  // returning a cheerful no-op.
  if (!String(body.text || '').trim()) {
    return json(
      { ok: false, error: 'NO_TEXT', hint: 'set Request Body to Form and add text=<notification>, app=<app name>' },
      400
    );
  }

  const result = await ingest(env.DB, {
    app: body.app,
    text: body.text,
    amount: body.amount,
    merchant: body.merchant,
  });
  return json(result, 200);
}

async function handleHealth(env) {
  let db = 'unbound';
  try {
    await env.DB.prepare('SELECT 1 AS ok').first();
    db = 'ok';
  } catch (err) {
    db = `error: ${(err && err.message) || err}`;
  }
  return json({ ok: true, service: 'spend', tokenConfigured: !!env.LOG_TOKEN, db }, 200);
}

// ---------------------------------------------------------------------------
// Dashboard
// ---------------------------------------------------------------------------

async function dashboard(env, url) {
  const requested = url.searchParams.get('m') || '';
  const key = /^\d{4}-\d{2}$/.test(requested) ? requested : store.monthKey();
  const range = store.monthRange(key);

  const [sum, cats, tx, review, ignored, rules] = await Promise.all([
    store.summary(env.DB, range),
    store.categoryTotals(env.DB, range),
    store.listTransactions(env.DB, range),
    store.listReview(env.DB),
    store.listIgnored(env.DB),
    store.listRuleRows(env.DB),
  ]);

  return renderDashboard({
    key: range.key,
    prev: store.shiftMonthKey(range.key, -1),
    next: store.shiftMonthKey(range.key, 1),
    sum,
    cats,
    tx,
    review,
    ignored,
    rules,
  });
}

async function handleReview(request, env) {
  const body = await readBody(request);
  const id = String(body.id || '');
  const back = monthUrl(body.m);
  if (!id) return redirect(back);

  if (String(body.action) === 'dismiss') {
    await store.deleteTransaction(env.DB, id);
    return redirect(back);
  }

  const cents = store.toCents(body.amount);
  if (cents === null || cents < 0) return redirect(back);
  await store.setAmount(env.DB, id, cents);
  return redirect(back);
}

async function handleRuleAdd(request, env) {
  const body = await readBody(request);
  const keyword = String(body.keyword || '').trim();
  const category = String(body.category || '').trim();
  if (keyword && category) await store.upsertRule(env.DB, keyword, category);
  return redirect('/');
}

async function handleRuleDelete(request, env) {
  const body = await readBody(request);
  const keyword = String(body.keyword || '').trim();
  if (keyword) await store.deleteRule(env.DB, keyword);
  return redirect('/');
}

// ---------------------------------------------------------------------------
// Auth: one shared token, exchanged for an HMAC-signed cookie
// ---------------------------------------------------------------------------

async function sign(env, payload) {
  const secret = env.SESSION_SECRET || env.LOG_TOKEN || 'dev-only-secret';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(payload));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

function randomHex(bytes) {
  const buf = new Uint8Array(bytes);
  crypto.getRandomValues(buf);
  return [...buf].map((b) => b.toString(16).padStart(2, '0')).join('');
}

/**
 * A session is a signed payload, not a constant: `v2.<issued>.<nonce>.<mac>`.
 * The issue time is checked on every request, so a stolen cookie dies after
 * MAX_AGE whether or not the browser still holds it, and changing the payload
 * layout or rotating SESSION_SECRET invalidates every existing session.
 */
async function issueSession(env) {
  const payload = `${SESSION_VERSION}.${Date.now().toString(36)}.${randomHex(12)}`;
  return `${payload}.${await sign(env, payload)}`;
}

async function sessionValid(env, value) {
  if (!value) return false;
  const parts = String(value).split('.');
  if (parts.length !== 4) return false;
  const [version, issued, nonce, mac] = parts;
  if (version !== SESSION_VERSION || !issued || !nonce) return false;
  if (!constantTimeEqual(mac, await sign(env, `${version}.${issued}.${nonce}`))) return false;

  const issuedAt = parseInt(issued, 36);
  if (!Number.isFinite(issuedAt)) return false;
  const age = Date.now() - issuedAt;
  if (age > MAX_AGE * 1000) return false;
  if (age < -60 * 1000) return false; // clock sanity: not from the future
  return true;
}

async function isAuthed(request, env) {
  return sessionValid(env, cookieValue(request, COOKIE));
}

async function handleLoginSend(request, env) {
  if (!telegramConfigured(env)) {
    return html(renderLogin({ stage: 'start', telegram: false }), 500);
  }

  const now = new Date();
  const last = await store.latestOtp(env.DB);
  if (last && now.getTime() - new Date(last.created_at).getTime() < RESEND_COOLDOWN_SECONDS * 1000) {
    return html(
      renderLogin({ stage: 'code', error: `Wait ${RESEND_COOLDOWN_SECONDS}s before asking for another code.` }),
      429
    );
  }

  const hourAgo = new Date(now.getTime() - 60 * 60 * 1000).toISOString();
  if ((await store.countOtpsSince(env.DB, hourAgo)) >= MAX_SENDS_PER_HOUR) {
    return html(renderLogin({ stage: 'code', error: 'Too many codes requested in the last hour.' }), 429);
  }

  const code = generateCode();
  const codeHash = await hashCode(env, code);

  await store.invalidateOtps(env.DB);
  await store.createOtp(env.DB, {
    createdAt: now.toISOString(),
    expiresAt: new Date(now.getTime() + CODE_TTL_MINUTES * 60 * 1000).toISOString(),
    codeHash,
  });
  await store.pruneOtps(env.DB, new Date(now.getTime() - 7 * 24 * 60 * 60 * 1000).toISOString());

  const sent = await sendTelegram(env, messageFor(code));
  if (!sent.ok) {
    return html(renderLogin({ stage: 'start', telegram: true, error: `Telegram send failed: ${sent.error}` }), 502);
  }
  return html(renderLogin({ stage: 'code', sent: true }));
}

async function handleLoginVerify(request, env) {
  const body = await readBody(request);
  const code = String(body.code || '').replace(/\s+/g, '');
  const next = safeNext(body.next);

  const row = await store.latestOtp(env.DB);
  if (!row || Number(row.used)) {
    return html(renderLogin({ stage: 'code', error: 'No active code. Request a new one.' }), 401);
  }
  if (new Date(row.expires_at).getTime() < Date.now()) {
    return html(renderLogin({ stage: 'code', error: 'That code expired. Request a new one.' }), 401);
  }
  if (Number(row.attempts) >= MAX_ATTEMPTS) {
    return html(renderLogin({ stage: 'code', error: 'Too many wrong attempts. Request a new code.' }), 429);
  }

  const submitted = await hashCode(env, code);
  if (!/^\d{6}$/.test(code) || !constantTimeEqual(submitted, row.code_hash)) {
    await store.bumpOtpAttempts(env.DB, row.id);
    return html(renderLogin({ stage: 'code', error: 'Wrong code.' }), 401);
  }

  await store.consumeOtp(env.DB, row.id);
  return redirect(next, cookie(await issueSession(env)));
}

function cookie(value) {
  return `${COOKIE}=${value}; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=${MAX_AGE}`;
}

function clearCookie() {
  return `${COOKIE}=; Path=/; HttpOnly; Secure; SameSite=Strict; Max-Age=0`;
}

function cookieValue(request, name) {
  const raw = request.headers.get('cookie') || '';
  for (const part of raw.split(';')) {
    const eq = part.indexOf('=');
    if (eq < 0) continue;
    if (part.slice(0, eq).trim() === name) return decodeURIComponent(part.slice(eq + 1).trim());
  }
  return null;
}

function constantTimeEqual(a, b) {
  const x = String(a == null ? '' : a);
  const y = String(b == null ? '' : b);
  let diff = x.length ^ y.length;
  const n = Math.max(x.length, y.length);
  for (let i = 0; i < n; i++) {
    diff |= (x.charCodeAt(i) || 0) ^ (y.charCodeAt(i) || 0);
  }
  return diff === 0;
}

function safeNext(next) {
  const s = String(next || '/');
  return s.startsWith('/') && !s.startsWith('//') ? s : '/';
}

function monthUrl(m) {
  const key = String(m || '');
  return /^\d{4}-\d{2}$/.test(key) ? `/?m=${key}` : '/';
}

// ---------------------------------------------------------------------------
// Plumbing
// ---------------------------------------------------------------------------

/** Form-encoded (the Shortcut), JSON, or a bare text body. */
async function readBody(request) {
  const type = String(request.headers.get('content-type') || '').toLowerCase();
  if (type.includes('application/json')) {
    const parsed = await request.json().catch(() => null);
    return parsed && typeof parsed === 'object' ? parsed : {};
  }
  if (type.includes('form')) {
    const form = await request.formData();
    const out = {};
    for (const [k, v] of form.entries()) out[k] = typeof v === 'string' ? v : '';
    return out;
  }
  const text = await request.text();
  return text ? { text } : {};
}

function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS },
  });
}

function html(body, status = 200) {
  return new Response(body, {
    status,
    headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', ...SECURITY_HEADERS },
  });
}

function redirect(location, setCookie) {
  const headers = { location };
  if (setCookie) headers['set-cookie'] = setCookie;
  return new Response(null, { status: 303, headers });
}
