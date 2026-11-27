/**
 * ingest.js — the pipeline: notification text -> parsed row -> D1.
 *
 * Kept separate from the HTTP handler so it can be exercised directly, and so
 * the parsing/dedupe decisions stay identical to the Sheet build (it reuses
 * SpendParser.duplicateOf rather than reimplementing the comparison).
 */

import { SpendParser } from './parser.js';
import * as store from './store.js';

export const DUPLICATE_WINDOW_MINUTES = 3;
const RAW_MAX = 500;

export async function ingest(db, input) {
  const now = input.now instanceof Date ? input.now : new Date();
  const rawText = String(input.text || '');
  let rules = await store.loadRules(db);
  if (!rules) {
    await store.seedRules(db);
    rules = await store.loadRules(db);
  }

  let parsed = SpendParser.parse({
    app: input.app || 'Unknown',
    text: rawText,
    receivedAt: now,
    rules,
  });
  parsed = applyOverride(parsed, input, rules, now);

  if (parsed.action === 'skip') {
    await store.insertIgnored(db, {
      createdAt: now.toISOString(),
      source: parsed.source,
      reason: parsed.reason,
      raw: rawText.slice(0, RAW_MAX),
    });
    return { ok: true, logged: false, reason: parsed.reason };
  }

  const cents = store.toCents(parsed.amount);

  if (cents !== null) {
    const since = new Date(now.getTime() - DUPLICATE_WINDOW_MINUTES * 60 * 1000).toISOString();
    const existing = await store.candidatesForDedupe(db, {
      amountCents: cents,
      direction: parsed.direction,
      since,
    });
    const dup = SpendParser.duplicateOf(
      { key: parsed.key, amount: cents, direction: parsed.direction, source: parsed.source, time: now },
      existing,
      DUPLICATE_WINDOW_MINUTES
    );
    if (dup) {
      const merged = await enrichDuplicate(db, dup.row, parsed, rules);
      const reason = `duplicate_${dup.kind}${merged ? '_merged' : ''}`;
      await store.insertIgnored(db, {
        createdAt: now.toISOString(),
        source: parsed.source,
        reason,
        raw: rawText.slice(0, RAW_MAX),
      });
      return { ok: true, logged: false, reason, merged };
    }
  }

  const inserted = await store.insertTransaction(db, {
    id: crypto.randomUUID(),
    createdAt: now.toISOString(),
    amount: cents,
    currency: parsed.currency || 'SGD',
    direction: parsed.direction,
    merchant: parsed.merchant,
    category: parsed.category,
    account: parsed.account,
    source: parsed.source,
    status: parsed.status,
    dedupeKey: parsed.key,
    raw: rawText.slice(0, RAW_MAX),
  });

  if (!inserted) {
    // Same key inside the same minute: the UNIQUE index caught a concurrent retry.
    await store.insertIgnored(db, {
      createdAt: now.toISOString(),
      source: parsed.source,
      reason: 'duplicate_exact',
      raw: rawText.slice(0, RAW_MAX),
    });
    return { ok: true, logged: false, reason: 'duplicate_exact' };
  }

  return {
    ok: true,
    logged: true,
    status: parsed.status,
    amount: parsed.amount,
    direction: parsed.direction,
    merchant: parsed.merchant,
    category: parsed.category,
  };
}

/** A merchant is "poor" when it is missing or is just the app's own name. */
function isPoorMerchant(merchant, source) {
  return !merchant || SpendParser.norm(merchant) === SpendParser.norm(source);
}

/**
 * Apple Wallet knows the amount but not the shop; the bank knows both. When the
 * bank's notification arrives seconds later it lands here as a duplicate — merge
 * it into the existing row rather than discarding the better information.
 */
async function enrichDuplicate(db, existing, parsed, rules) {
  if (!existing || !existing.id) return false;
  if (!parsed.merchant || isPoorMerchant(parsed.merchant, parsed.source)) return false;
  if (!isPoorMerchant(existing.merchant, existing.source)) return false;

  const category = parsed.category || SpendParser.categoryFor(parsed.merchant, '', rules);
  const dedupeKey = SpendParser.dedupeKey({
    source: existing.source,
    amount: parsed.amount,
    direction: parsed.direction,
    merchant: parsed.merchant,
  });

  try {
    return await store.enrichTransaction(db, existing.id, {
      merchant: parsed.merchant,
      category,
      account: parsed.account,
      dedupeKey,
    });
  } catch (err) {
    // A key collision must never fail the request; the row simply stays as it was.
    return false;
  }
}

/**
 * Explicit amount/merchant, used by the Apple Pay (Wallet) automation where the
 * trigger already knows both. Mirrors the Apps Script build.
 */
export function applyOverride(parsed, input, rules, receivedAt) {
  if (input.amount === undefined || input.amount === null || String(input.amount).trim() === '') return parsed;
  const n = parseFloat(String(input.amount).replace(/[^0-9.\-]/g, ''));
  if (!Number.isFinite(n) || n <= 0) return parsed;

  if (parsed.action === 'skip') {
    if (parsed.reason !== 'no_amount' && parsed.reason !== 'empty') return parsed;
    const merchant = String(input.merchant || input.app || 'Wallet');
    const row = {
      action: 'log',
      status: 'OK',
      amount: n,
      currency: 'SGD',
      direction: 'spend',
      merchant,
      category: SpendParser.categoryFor(merchant, String(input.text || ''), rules),
      account: null,
      source: String(input.app || 'Wallet'),
      time: receivedAt,
      text: String(input.text || ''),
    };
    row.key = SpendParser.dedupeKey(row);
    return row;
  }

  if (parsed.amount === null) {
    parsed.amount = n;
    parsed.status = 'OK';
    parsed.key = SpendParser.dedupeKey(parsed);
  }
  return parsed;
}
