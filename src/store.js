/**
 * store.js — every D1 query lives here.
 *
 * Amounts are cents everywhere. Times are ISO 8601 UTC strings everywhere;
 * month boundaries are computed in Asia/Singapore (UTC+8, no DST) because that
 * is where the spending happens.
 */

import { SpendParser } from './parser.js';

const SG_OFFSET_MS = 8 * 60 * 60 * 1000;

export function toCents(amount) {
  if (amount === null || amount === undefined || Number.isNaN(Number(amount))) return null;
  return Math.round(Number(amount) * 100);
}

export function fromCents(cents) {
  if (cents === null || cents === undefined) return null;
  return Number(cents) / 100;
}

/** 'YYYY-MM' of a moment, in Singapore terms. */
export function monthKey(date = new Date()) {
  const sg = new Date(date.getTime() + SG_OFFSET_MS);
  return `${sg.getUTCFullYear()}-${String(sg.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** UTC instants bounding a Singapore calendar month. */
export function monthRange(key) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  if (!m) return monthRange(monthKey());
  const year = Number(m[1]);
  const month = Number(m[2]);
  return {
    start: new Date(Date.UTC(year, month - 1, 1) - SG_OFFSET_MS).toISOString(),
    end: new Date(Date.UTC(year, month, 1) - SG_OFFSET_MS).toISOString(),
    key: `${year}-${String(month).padStart(2, '0')}`,
  };
}

export function shiftMonthKey(key, delta) {
  const m = /^(\d{4})-(\d{2})$/.exec(String(key || ''));
  const base = m ? { y: Number(m[1]), m: Number(m[2]) } : (() => {
    const now = monthKey();
    return { y: Number(now.slice(0, 4)), m: Number(now.slice(5)) };
  })();
  const d = new Date(Date.UTC(base.y, base.m - 1 + delta, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export function minuteKey(date) {
  return new Date(date).toISOString().slice(0, 16);
}

// ---------------------------------------------------------------------------
// Writes
// ---------------------------------------------------------------------------

export async function insertTransaction(db, row) {
  const res = await db
    .prepare(
      `INSERT INTO transactions
         (id, created_at, amount, currency, direction, merchant, category, account,
          source, status, dedupe_key, created_minute, raw)
       VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12, ?13)
       ON CONFLICT (dedupe_key, created_minute) DO NOTHING`
    )
    .bind(
      row.id, row.createdAt, row.amount, row.currency, row.direction, row.merchant,
      row.category, row.account, row.source, row.status, row.dedupeKey,
      minuteKey(row.createdAt), row.raw
    )
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function insertIgnored(db, row) {
  await db
    .prepare('INSERT INTO ignored (created_at, source, reason, raw) VALUES (?1, ?2, ?3, ?4)')
    .bind(row.createdAt, row.source, row.reason, row.raw)
    .run();
}

/**
 * Upgrade a row that was captured by a poorer source (Apple Wallet knows the
 * amount but not the merchant) once a richer notification arrives for the same
 * payment.
 */
export async function enrichTransaction(db, id, { merchant, category, account, dedupeKey }) {
  const res = await db
    .prepare(
      `UPDATE transactions
          SET merchant = ?1,
              category = COALESCE(?2, category),
              account  = COALESCE(?3, account),
              dedupe_key = COALESCE(?4, dedupe_key)
        WHERE id = ?5`
    )
    .bind(merchant, category, account, dedupeKey, id)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function setAmount(db, id, cents) {
  const res = await db
    .prepare(`UPDATE transactions SET amount = ?1, status = 'OK' WHERE id = ?2`)
    .bind(cents, id)
    .run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function deleteTransaction(db, id) {
  const res = await db.prepare('DELETE FROM transactions WHERE id = ?1').bind(id).run();
  return (res.meta?.changes ?? 0) > 0;
}

export async function upsertRule(db, keyword, category) {
  const norm = SpendParser.norm(keyword);
  const label = String(keyword || '').trim();
  if (!norm || !category) return false;
  await db
    .prepare(
      `INSERT INTO rules (keyword_norm, keyword, category) VALUES (?1, ?2, ?3)
       ON CONFLICT (keyword_norm) DO UPDATE SET category = excluded.category, keyword = excluded.keyword`
    )
    .bind(norm, label, category)
    .run();
  return true;
}

export async function deleteRule(db, keyword) {
  await db.prepare('DELETE FROM rules WHERE keyword_norm = ?1').bind(SpendParser.norm(keyword)).run();
}

export async function seedRules(db) {
  const existing = await db.prepare('SELECT COUNT(*) AS n FROM rules').first();
  if (existing && Number(existing.n) > 0) return 0;
  const statements = SpendParser.DEFAULT_RULES.map(([kw, cat]) =>
    db.prepare('INSERT OR IGNORE INTO rules (keyword_norm, keyword, category) VALUES (?1, ?2, ?3)')
      .bind(SpendParser.norm(kw), kw, cat)
  );
  if (statements.length) await db.batch(statements);
  return statements.length;
}

// ---------------------------------------------------------------------------
// Reads
// ---------------------------------------------------------------------------

export async function loadRules(db) {
  const { results } = await db.prepare('SELECT keyword_norm, category FROM rules').all();
  const rows = (results || [])
    .filter((r) => r.keyword_norm && r.category)
    .map((r) => [r.keyword_norm, r.category]);
  return rows.length ? rows : null;
}

/**
 * Rows close enough in time to be the same payment. Returns the raw rows so the
 * caller can reuse SpendParser.duplicateOf (same code path as the Sheet build).
 */
export async function candidatesForDedupe(db, { amountCents, direction, since }) {
  const { results } = await db
    .prepare(
      `SELECT id, amount, direction, source, merchant, account, dedupe_key, created_at, status
         FROM transactions
        WHERE amount = ?1 AND direction = ?2 AND created_at >= ?3
        ORDER BY created_at DESC
        LIMIT 20`
    )
    .bind(amountCents, direction, since)
    .all();
  return (results || []).map((r) => ({
    id: r.id,
    key: r.dedupe_key,
    amount: r.amount,
    direction: r.direction,
    source: r.source,
    merchant: r.merchant,
    account: r.account,
    time: new Date(r.created_at),
    status: r.status,
  }));
}

export async function summary(db, { start, end }) {
  const row = await db
    .prepare(
      `SELECT
         COALESCE(SUM(CASE WHEN direction = 'spend'  AND status = 'OK' THEN amount END), 0) AS spend,
         COALESCE(SUM(CASE WHEN direction = 'income' AND status = 'OK' THEN amount END), 0) AS income,
         COALESCE(SUM(CASE WHEN direction = 'refund'   AND status = 'OK' THEN amount END), 0) AS refund,
         COALESCE(SUM(CASE WHEN direction = 'cashback' AND status = 'OK' THEN amount END), 0) AS cashback,
         COALESCE(SUM(CASE WHEN status = 'NEEDS_REVIEW' THEN 1 ELSE 0 END), 0)            AS review,
         COUNT(*)                                                                        AS rows
       FROM transactions
       WHERE created_at >= ?1 AND created_at < ?2`
    )
    .bind(start, end)
    .first();
  return {
    spend: fromCents(row?.spend ?? 0),
    income: fromCents(row?.income ?? 0),
    refund: fromCents(row?.refund ?? 0),
    cashback: fromCents(row?.cashback ?? 0),
    review: Number(row?.review ?? 0),
    rows: Number(row?.rows ?? 0),
  };
}

export async function categoryTotals(db, { start, end }) {
  const { results } = await db
    .prepare(
      `SELECT COALESCE(category, 'Uncategorised') AS category,
              SUM(amount) AS total,
              COUNT(*)    AS n
         FROM transactions
        WHERE direction = 'spend' AND status = 'OK'
          AND created_at >= ?1 AND created_at < ?2
        GROUP BY category
        ORDER BY total DESC`
    )
    .bind(start, end)
    .all();
  return (results || []).map((r) => ({ category: r.category, total: fromCents(r.total), n: Number(r.n) }));
}

export async function listTransactions(db, { start, end, limit = 200 }) {
  const { results } = await db
    .prepare(
      `SELECT id, created_at, amount, currency, direction, merchant, category, account, source, status
         FROM transactions
        WHERE created_at >= ?1 AND created_at < ?2
        ORDER BY created_at DESC
        LIMIT ?3`
    )
    .bind(start, end, limit)
    .all();
  return (results || []).map((r) => ({ ...r, amount: fromCents(r.amount) }));
}

export async function listReview(db, { limit = 50 } = {}) {
  const { results } = await db
    .prepare(
      `SELECT id, created_at, direction, merchant, category, source, raw
         FROM transactions
        WHERE status = 'NEEDS_REVIEW'
        ORDER BY created_at DESC
        LIMIT ?1`
    )
    .bind(limit)
    .all();
  return results || [];
}

export async function listIgnored(db, { limit = 25 } = {}) {
  const { results } = await db
    .prepare(
      `SELECT created_at, source, reason, raw
         FROM ignored
        ORDER BY created_at DESC
        LIMIT ?1`
    )
    .bind(limit)
    .all();
  return results || [];
}

export async function listRuleRows(db) {
  const { results } = await db
    .prepare('SELECT keyword, keyword_norm, category FROM rules ORDER BY category, keyword')
    .all();
  return results || [];
}

// ---------------------------------------------------------------------------
// One-time login codes
// ---------------------------------------------------------------------------

export async function createOtp(db, { createdAt, expiresAt, codeHash }) {
  await db
    .prepare('INSERT INTO otp_codes (created_at, expires_at, code_hash) VALUES (?1, ?2, ?3)')
    .bind(createdAt, expiresAt, codeHash)
    .run();
}

/** A new code supersedes any earlier one, so only the last message can be used. */
export async function invalidateOtps(db) {
  await db.prepare('UPDATE otp_codes SET used = 1 WHERE used = 0').run();
}

export async function latestOtp(db) {
  return db
    .prepare(
      'SELECT id, created_at, expires_at, code_hash, attempts, used FROM otp_codes ORDER BY id DESC LIMIT 1'
    )
    .first();
}

export async function bumpOtpAttempts(db, id) {
  await db.prepare('UPDATE otp_codes SET attempts = attempts + 1 WHERE id = ?1').bind(id).run();
}

export async function consumeOtp(db, id) {
  await db.prepare('UPDATE otp_codes SET used = 1 WHERE id = ?1').bind(id).run();
}

export async function countOtpsSince(db, sinceIso) {
  const row = await db.prepare('SELECT COUNT(*) AS n FROM otp_codes WHERE created_at >= ?1').bind(sinceIso).first();
  return Number(row?.n ?? 0);
}

export async function pruneOtps(db, beforeIso) {
  await db.prepare('DELETE FROM otp_codes WHERE created_at < ?1').bind(beforeIso).run();
}
