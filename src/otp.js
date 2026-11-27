/**
 * otp.js — one-time login codes delivered over Telegram.
 *
 * The code is never stored in plaintext: D1 keeps HMAC(SESSION_SECRET, code).
 * A code is single-use, expires after CODE_TTL_MINUTES, and a new send
 * invalidates any previous one.
 */

export const CODE_TTL_MINUTES = 10;
export const RESEND_COOLDOWN_SECONDS = 30;
export const MAX_SENDS_PER_HOUR = 10;
export const MAX_ATTEMPTS = 5;

export function telegramConfigured(env) {
  return Boolean(env.TELEGRAM_BOT_TOKEN && env.TELEGRAM_CHAT_ID);
}

export function generateCode() {
  const buf = new Uint32Array(1);
  crypto.getRandomValues(buf);
  // Uniform enough for 6 digits; rejection sampling is overkill at this scale.
  return String(buf[0] % 1000000).padStart(6, '0');
}

export async function hashCode(env, code) {
  const secret = env.SESSION_SECRET || env.LOG_TOKEN || 'dev-only-secret';
  const key = await crypto.subtle.importKey(
    'raw',
    new TextEncoder().encode(secret),
    { name: 'HMAC', hash: 'SHA-256' },
    false,
    ['sign']
  );
  const sig = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(String(code)));
  return [...new Uint8Array(sig)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function messageFor(code) {
  return [
    `Spend login code: ${code}`,
    '',
    `Expires in ${CODE_TTL_MINUTES} minutes. If you did not ask to sign in, ignore this message.`,
  ].join('\n');
}

export async function sendTelegram(env, text) {
  if (!telegramConfigured(env)) return { ok: false, error: 'TELEGRAM_NOT_CONFIGURED' };

  const base = String(env.TELEGRAM_API_BASE || 'https://api.telegram.org').replace(/\/+$/, '');
  const url = `${base}/bot${env.TELEGRAM_BOT_TOKEN}/sendMessage`;

  try {
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        chat_id: String(env.TELEGRAM_CHAT_ID),
        text,
        disable_web_page_preview: true,
      }),
    });
    const body = await res.json().catch(() => null);
    if (!res.ok || !body || body.ok !== true) {
      // Deliberately never echo `url`: it contains the bot token.
      return { ok: false, error: (body && body.description) || `telegram http ${res.status}` };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String((err && err.message) || err) };
  }
}
