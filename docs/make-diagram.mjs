// Generates docs/architecture.svg — the diagram in the README.
//   node docs/make-diagram.mjs
// Kept in the repo so the diagram can be regenerated instead of edited by hand.

import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';

const C = {
  bg: '#ffffff',
  ink: '#0f172a',
  muted: '#5b6b84',
  faint: '#8b9ab0',
  line: '#c7d2e0',
  box: '#f8fafc',
  blue: '#1f3a8a',
  blueSoft: '#eef2ff',
  green: '#047857',
  greenSoft: '#ecfdf5',
  amber: '#b45309',
  amberSoft: '#fffbeb',
};

const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

const rect = (x, y, w, h, { fill = C.box, stroke = C.line, r = 12, dash = null, sw = 1.2 } = {}) =>
  `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${r}" fill="${fill}" stroke="${stroke}" stroke-width="${sw}"` +
  `${dash ? ` stroke-dasharray="${dash}"` : ''}/>`;

const text = (x, y, s, { size = 13, fill = C.ink, weight = 400, anchor = 'start', mono = false } = {}) =>
  `<text x="${x}" y="${y}" font-family="${mono ? 'ui-monospace, SFMono-Regular, Menlo, monospace' : '-apple-system, Segoe UI, Roboto, Helvetica, Arial, sans-serif'}"` +
  ` font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;

function wrap(s, widthChars) {
  const words = s.split(' ');
  const lines = [];
  let line = '';
  for (const w of words) {
    if ((line + ' ' + w).trim().length > widthChars) {
      lines.push(line.trim());
      line = w;
    } else {
      line += ' ' + w;
    }
  }
  if (line.trim()) lines.push(line.trim());
  return lines;
}

const arrowHead = (id, color) =>
  `<marker id="${id}" viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse">` +
  `<path d="M 0 0 L 10 5 L 0 10 z" fill="${color}"/></marker>`;

const path = (d, color, { dash = null, marker = 'arrow-ink', sw = 1.6 } = {}) =>
  `<path d="${d}" fill="none" stroke="${color}" stroke-width="${sw}"${dash ? ` stroke-dasharray="${dash}"` : ''}` +
  ` marker-end="url(#${marker})" stroke-linejoin="round"/>`;

const label = (x, y, s, fill = C.faint) => text(x, y, s, { size: 11, fill, anchor: 'middle' });

function pill(x, y, s, { fill = '#eef2ff', stroke = '#c7d5ff', color = C.blue } = {}) {
  const w = s.length * 6.6 + 18;
  return { svg: rect(x, y, w, 22, { fill, stroke, r: 6 }) + text(x + 9, y + 15, s, { size: 11, mono: true, fill: color }), w };
}

// ---------------------------------------------------------------------------
const parts = [];
parts.push(`<?xml version="1.0" encoding="UTF-8"?>`);
parts.push(`<svg xmlns="http://www.w3.org/2000/svg" width="1440" height="596" viewBox="0 0 1440 596" role="img" aria-label="Architecture: iOS notification to Cloudflare Worker to D1">`);
parts.push(`<defs>${arrowHead('arrow-ink', C.line)}${arrowHead('arrow-blue', C.blue)}</defs>`);
parts.push(rect(0, 0, 1440, 596, { fill: C.bg, stroke: 'none', r: 0 }));

parts.push(text(40, 52, 'How a bank notification becomes a ledger row', { size: 25, weight: 700 }));
parts.push(text(40, 78, 'iOS 27 notification automations → Cloudflare Worker → D1. No bank credentials, no account aggregator.', { size: 13.5, fill: C.muted }));

// ---- row 1: the automated path -------------------------------------------
const top = 120;
const H = 176;

// 1. sources
parts.push(rect(40, top, 236, H));
parts.push(text(60, top + 30, '1  Notification', { size: 15, weight: 600 }));
parts.push(text(60, top + 52, 'Wallet · MariBank', { size: 12, fill: C.muted }));
parts.push(text(60, top + 69, 'DBS · UOB · YouTrip', { size: 12, fill: C.muted }));
wrap('Apple Pay taps and card alerts arrive as push notifications. The text is all the Shortcut can read.', 32)
  .forEach((l, i) => parts.push(text(60, top + 100 + i * 17, l, { size: 12, fill: C.muted })));

// 2. shortcut
parts.push(rect(320, top, 250, H));
parts.push(text(340, top + 30, '2  iOS Shortcut', { size: 15, weight: 600 }));
wrap('When I receive a notification → Get Contents of URL', 30).forEach((l, i) =>
  parts.push(text(340, top + 54 + i * 17, l, { size: 12, fill: C.muted }))
);
let px = 340;
for (const k of ['token', 'app', 'text']) {
  const p = pill(px, top + 104, k);
  parts.push(p.svg);
  px += p.w + 8;
}
wrap('Form body, POST. Nothing else leaves the phone.', 32).forEach((l, i) =>
  parts.push(text(340, top + 150 + i * 16, l, { size: 11.5, fill: C.faint }))
);

parts.push(path(`M 286 ${top + 88} L 310 ${top + 88}`, C.line));
parts.push(path(`M 580 ${top + 88} L 614 ${top + 88}`, C.line));
parts.push(label(597, top + 76, 'HTTPS'));

// 3. worker
parts.push(rect(620, top, 300, H, { fill: C.blueSoft, stroke: '#c7d5ff' }));
parts.push(text(642, top + 30, '3  Cloudflare Worker', { size: 15, weight: 600, fill: C.blue }));
wrap('Parses the text, decides spend / income / refund / cashback, rejects OTPs and promos, then dedupes.', 38).forEach(
  (l, i) => parts.push(text(642, top + 54 + i * 17, l, { size: 12, fill: '#41528a' }))
);
parts.push(text(642, top + 118, 'parse  ▸  dedupe  ▸  merge', { size: 12.5, mono: true, fill: C.blue }));
wrap('An unreachable amount is queued for review instead of guessed.', 38).forEach((l, i) =>
  parts.push(text(642, top + 144 + i * 15, l, { size: 11, fill: '#6b7aa8' }))
);

path; // keep linter quiet about the helper above being used below
parts.push(path(`M 930 ${top + 88} L 966 ${top + 88}`, C.line));
parts.push(label(948, top + 76, 'SQL'));

// 4. d1
parts.push(rect(972, top, 246, H, { fill: C.greenSoft, stroke: '#b7e4cd' }));
parts.push(text(992, top + 30, '4  D1 (SQLite)', { size: 15, weight: 600, fill: C.green }));
['transactions', 'ignored', 'rules', 'otp_codes'].forEach((t, i) =>
  parts.push(text(992, top + 58 + i * 21, t, { size: 12, mono: true, fill: '#2f6b52' }))
);
wrap('Amounts are integer cents. A unique index makes a double-fire impossible.', 28).forEach((l, i) =>
  parts.push(text(992, top + 148 + i * 15, l, { size: 11, fill: '#4d7a66' }))
);

// ---- row 2: the human path -----------------------------------------------
const bot = 372;

parts.push(rect(620, bot, 210, 104, { fill: C.amberSoft, stroke: '#f2d9a8' }));
parts.push(text(640, bot + 28, 'Telegram Bot', { size: 14, weight: 600, fill: C.amber }));
parts.push(text(640, bot + 50, 'delivers the 6-digit', { size: 12, fill: '#8a6420' }));
parts.push(text(640, bot + 67, 'code, hashed in D1', { size: 12, fill: '#8a6420' }));

parts.push(rect(880, bot, 246, 104));
parts.push(text(900, bot + 28, 'You', { size: 14, weight: 600 }));
parts.push(text(900, bot + 50, 'dashboard · review queue', { size: 12, fill: C.muted }));
parts.push(text(900, bot + 67, 'rules · month totals', { size: 12, fill: C.muted }));

// worker -> telegram
parts.push(path(`M 700 ${top + H} L 700 ${bot - 6}`, C.line, { marker: 'arrow-ink' }));
parts.push(label(700, top + H + 26, 'send code'));

// telegram -> you
parts.push(path(`M 838 ${bot + 52} L 872 ${bot + 52}`, C.line));
parts.push(label(855, bot + 42, 'code'));

// you -> worker (elbow under the row)
parts.push(path(`M 1000 ${bot + 104} L 1000 ${bot + 132} L 600 ${bot + 132} L 600 ${top + 104} L 614 ${top + 104}`, C.blue, { marker: 'arrow-blue', dash: '4 3' }));
parts.push(text(800, bot + 124, 'OTP login → 30-day session cookie', { size: 11, fill: C.blue, anchor: 'middle' }));

parts.push(text(40, 566, 'Only /log accepts the ingest token. The dashboard needs an OTP-issued cookie, and /log ignores cookies entirely.', { size: 11.5, fill: C.faint }));

parts.push('</svg>');

const out = join(dirname(fileURLToPath(import.meta.url)), 'architecture.svg');
writeFileSync(out, parts.join('\n'));
console.log('wrote', out);
