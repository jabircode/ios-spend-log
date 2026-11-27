// Unit tests for src/parser.js — the same fixtures used by the Google Sheet
// build, because it is literally the same parser code.
//
//   node test/parser.test.mjs      exit 0 = green

import { fixtures, dedupeCases } from './fixtures.mjs';
import { SpendParser } from '../src/parser.js';

let pass = 0;
const failures = [];

function eq(got, want, label, problems) {
  if (want === undefined) return;
  if (label === 'amount') {
    if (want === null) {
      if (got !== null && got !== undefined) problems.push(`amount: expected null, got ${JSON.stringify(got)}`);
      return;
    }
    if (typeof got !== 'number' || Math.abs(got - want) > 0.001) {
      problems.push(`amount: expected ${want}, got ${JSON.stringify(got)}`);
    }
    return;
  }
  if (got !== want) problems.push(`${label}: expected ${JSON.stringify(want)}, got ${JSON.stringify(got)}`);
}

function record(ok, name, problems) {
  if (ok) {
    pass++;
    return;
  }
  failures.push(name);
  console.log(`  FAIL ${name}`);
  for (const p of problems) console.log(`         - ${p}`);
}

console.log('\nparse():');
for (const f of fixtures) {
  const problems = [];
  let out;
  try {
    out = SpendParser.parse({ app: f.app, text: f.text, receivedAt: new Date('2026-11-27T09:15:00+08:00') });
  } catch (err) {
    record(false, f.name, [`threw: ${err.message}`]);
    continue;
  }
  if (f.expect.skip) {
    eq(out.action, 'skip', 'action', problems);
    eq(out.reason, f.expect.skip, 'reason', problems);
  } else {
    eq(out.action, 'log', 'action', problems);
    eq(out.status, f.expect.status, 'status', problems);
    eq(out.amount, f.expect.amount, 'amount', problems);
    eq(out.direction, f.expect.direction, 'direction', problems);
    eq(out.merchant, f.expect.merchant, 'merchant', problems);
    eq(out.category, f.expect.category, 'category', problems);
  }
  record(problems.length === 0, f.name, problems);
}

console.log('\nduplicateOf():');
const MIN = 60 * 1000;
const base = new Date('2026-11-27T09:15:00+08:00').getTime();
for (const c of dedupeCases) {
  const problems = [];
  const cand = {
    key: c.candidate.key,
    amount: c.candidate.amount,
    direction: c.candidate.direction,
    source: c.candidate.source,
    time: new Date(base),
  };
  const existing = c.existing.map((r) => ({
    key: r.key,
    amount: r.amount,
    direction: r.direction,
    source: r.source,
    status: r.status,
    time: new Date(base + r.t * MIN),
  }));
  let out;
  try {
    out = SpendParser.duplicateOf(cand, existing, 3);
  } catch (err) {
    record(false, c.name, [`threw: ${err.message}`]);
    continue;
  }
  eq(out ? out.kind : null, c.expect, 'kind', problems);
  record(problems.length === 0, c.name, problems);
}

const total = fixtures.length + dedupeCases.length;
console.log(`\n${pass}/${total} green`);
if (failures.length) {
  console.log(`${failures.length} failing\n`);
  process.exit(1);
}
