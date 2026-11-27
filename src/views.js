/**
 * views.js — server-rendered pages. No client-side framework and no fetch
 * code: every mutation is a plain form POST, so the dashboard keeps working
 * with JavaScript disabled and cannot drift out of sync with the API.
 */

export function esc(value) {
  return String(value === null || value === undefined ? '' : value).replace(/[&<>"']/g, (c) => ({
    '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
  }[c]));
}

export function money(n) {
  if (n === null || n === undefined) return '—';
  // Intl would render SGD as "$" in en-SG; bank copy says S$, so build it by hand.
  const v = Number(n);
  const body = new Intl.NumberFormat('en-SG', { minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(
    Math.abs(v)
  );
  return `${v < 0 ? '-' : ''}S$${body}`;
}

function dayTime(iso) {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const day = d.toLocaleDateString('en-SG', { timeZone: 'Asia/Singapore', day: '2-digit', month: 'short' });
  const time = d.toLocaleTimeString('en-SG', { timeZone: 'Asia/Singapore', hour: '2-digit', minute: '2-digit', hour12: false });
  return `${day} · ${time}`;
}

function monthLabel(key) {
  const [y, m] = String(key).split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, 1)).toLocaleDateString('en-SG', { month: 'long', year: 'numeric', timeZone: 'UTC' });
}

const STYLES = `
:root{--bg:#f6f7f9;--card:#fff;--ink:#16181d;--muted:#6b7280;--line:#e5e7eb;
--spend:#b42318;--income:#067647;--accent:#1f3a8a;--warn:#fff4ce}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);
font:15px/1.5 -apple-system,BlinkMacSystemFont,"Segoe UI",Roboto,Helvetica,Arial,sans-serif}
main{max-width:900px;margin:0 auto;padding:18px 16px 64px}
header{display:flex;align-items:center;justify-content:space-between;gap:12px;margin-bottom:18px;flex-wrap:wrap}
h1{font-size:20px;margin:0;letter-spacing:-.01em}
h2{font-size:14px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted);margin:28px 0 10px}
a{color:var(--accent);text-decoration:none}
nav{display:flex;align-items:center;gap:10px;font-weight:600}
nav a{padding:4px 8px;border-radius:8px}
nav a:hover{background:#e8ecf5}
.card{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:16px}
.stats{display:grid;grid-template-columns:repeat(auto-fit,minmax(140px,1fr));gap:10px}
.stat{background:var(--card);border:1px solid var(--line);border-radius:14px;padding:14px}
.stat .k{font-size:12px;text-transform:uppercase;letter-spacing:.06em;color:var(--muted)}
.stat .v{font-size:22px;font-weight:650;margin-top:4px;font-variant-numeric:tabular-nums}
.stat.spend .v{color:var(--spend)}
.stat.income .v{color:var(--income)}
.bar{display:grid;grid-template-columns:130px 1fr 92px;gap:10px;align-items:center;padding:5px 0}
.bar .track{background:#eef0f4;border-radius:999px;height:10px;overflow:hidden}
.bar .fill{height:100%;border-radius:999px;background:var(--accent)}
.bar .amt{text-align:right;font-variant-numeric:tabular-nums;font-size:13px;color:var(--muted)}
table{width:100%;border-collapse:collapse;font-variant-numeric:tabular-nums}
th,td{text-align:left;padding:9px 8px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600}
td.num,th.num{text-align:right}
tr:last-child td{border-bottom:0}
.muted{color:var(--muted)}
.tag{display:inline-block;font-size:11px;padding:1px 7px;border-radius:999px;background:#eef0f4;color:#44506b}
.raw{font-size:12px;color:var(--muted);margin-top:4px;white-space:pre-wrap;word-break:break-word}
form.inline{display:flex;gap:6px;align-items:center;flex-wrap:wrap;margin-top:8px}
input,button,select{font:inherit}
input[type=text],input[type=number],input[type=password],input[name=amount],input[name=keyword],input[name=category]{
padding:7px 10px;border:1px solid var(--line);border-radius:9px;background:#fff;min-width:0}
button{padding:7px 12px;border-radius:9px;border:1px solid var(--line);background:#fff;cursor:pointer;font-weight:560}
button.primary{background:var(--accent);border-color:var(--accent);color:#fff}
button.ghost{color:var(--spend)}
details{margin-top:16px}
summary{cursor:pointer;font-weight:600;color:var(--muted);padding:6px 0}
.review-row{padding:12px 0;border-bottom:1px solid var(--line)}
.review-row:last-child{border-bottom:0}
.empty{color:var(--muted);padding:10px 0}
.login{max-width:360px;margin:14vh auto;padding:0 16px}
.login .card{padding:22px}
.login input{width:100%;margin:10px 0 14px}
.err{color:var(--spend);font-size:13px;margin-top:8px}
@media(max-width:560px){.bar{grid-template-columns:96px 1fr 80px}.hide-sm{display:none}}
`;

function page(title, body) {
  return `<!doctype html><html lang="en"><head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="apple-mobile-web-app-capable" content="yes">
<meta name="theme-color" content="#f6f7f9">
<title>${esc(title)}</title>
<style>${STYLES}</style>
</head><body>${body}</body></html>`;
}

export function renderLogin({ stage = 'start', error, sent, telegram = true, next = '/' } = {}) {
  const hidden = `<input type="hidden" name="next" value="${esc(next)}">`;
  const errorBlock = error ? `<div class="err">${esc(error)}</div>` : '';

  const inner =
    stage === 'code'
      ? `<h1 style="margin-bottom:4px">Enter code</h1>
<div class="muted" style="font-size:13px">
${sent ? 'A 6-digit code was sent to Telegram. ' : ''}It expires in 10 minutes.
</div>
<form method="post" action="/login/verify">
<input type="text" name="code" inputmode="numeric" pattern="[0-9]*" maxlength="6"
placeholder="123456" autocomplete="one-time-code" autofocus
style="letter-spacing:.35em;font-size:20px;text-align:center">
${hidden}
<button class="primary" style="width:100%">Verify</button>
</form>
<form method="post" action="/login/send" style="margin-top:10px">
<button style="width:100%">Send a new code</button>
</form>
${errorBlock}`
      : `<h1 style="margin-bottom:4px">Spend</h1>
<div class="muted" style="font-size:13px">
Sign in with a one-time code sent to Telegram.
</div>
${telegram ? '' : '<div class="err">Telegram is not configured on this Worker.</div>'}
<form method="post" action="/login/send">
${hidden}
<button class="primary" style="width:100%;margin-top:12px">Send code to Telegram</button>
</form>
${errorBlock}`;

  return page('Spend', `<div class="login"><div class="card">${inner}</div></div>`);
}

function statCard(kind, label, value) {
  return `<div class="stat ${kind}"><div class="k">${esc(label)}</div><div class="v">${esc(value)}</div></div>`;
}

function categoryBars(rows) {
  if (!rows.length) return '<div class="empty">No spending logged this month yet.</div>';
  const max = Math.max(...rows.map((r) => r.total || 0), 1);
  return rows
    .map((r) => {
      const pct = Math.max(2, Math.round(((r.total || 0) / max) * 100));
      return `<div class="bar">
<span>${esc(r.category)} <span class="muted" style="font-size:12px">${r.n}</span></span>
<span class="track"><span class="fill" style="width:${pct}%"></span></span>
<span class="amt">${esc(money(r.total))}</span>
</div>`;
    })
    .join('');
}

function reviewSection(rows, key) {
  if (!rows.length) return '';
  const items = rows
    .map(
      (tx) => `<div class="review-row">
<div><span class="tag">${esc(tx.source)}</span> ${esc(tx.merchant || 'Unknown merchant')}
<span class="muted"> · ${esc(dayTime(tx.created_at))} · ${esc(tx.direction)}</span></div>
<div class="raw">${esc(tx.raw)}</div>
<form class="inline" method="post" action="/tx/review">
<input type="hidden" name="id" value="${esc(tx.id)}">
<input type="hidden" name="m" value="${esc(key)}">
<input name="amount" inputmode="decimal" placeholder="0.00" size="8" autocomplete="off">
<button class="primary" name="action" value="save">Save</button>
<button class="ghost" name="action" value="dismiss">Not spending</button>
</form>
</div>`
    )
    .join('');
  return `<h2>Needs review · ${rows.length}</h2><div class="card">${items}</div>`;
}

function transactionTable(rows) {
  if (!rows.length) return '<div class="empty">Nothing in this month.</div>';
  const body = rows
    .map((tx) => {
      const amount = tx.amount === null ? '<span class="muted">unparsed</span>' : money(tx.amount);
      const positive = tx.direction !== 'spend';
      const sign = positive ? '+' : '';
      const style = positive ? 'color:var(--income)' : '';
      return `<tr>
<td class="hide-sm">${esc(dayTime(tx.created_at))}</td>
<td>${esc(tx.merchant || '—')}<div class="muted" style="font-size:12px">${esc(tx.category || 'Uncategorised')} · ${esc(tx.source)}</div></td>
<td class="num" style="${style}">${sign}${amount}</td>
</tr>`;
    })
    .join('');
  return `<table><thead><tr><th class="hide-sm">When</th><th>Merchant</th><th class="num">Amount</th></tr></thead>
<tbody>${body}</tbody></table>`;
}

function ignoredSection(rows) {
  if (!rows.length) return '';
  const body = rows
    .map(
      (r) => `<tr><td class="hide-sm">${esc(dayTime(r.created_at))}</td>
<td><span class="tag">${esc(r.reason)}</span><div class="raw">${esc(r.raw)}</div></td></tr>`
    )
    .join('');
  return `<details><summary>Ignored notifications (${rows.length})</summary>
<div class="card"><table><tbody>${body}</tbody></table></div></details>`;
}

function rulesSection(rows) {
  const body = rows
    .map(
      (r) => `<tr>
<td>${esc(r.keyword)}</td><td>${esc(r.category)}</td>
<td class="num"><form method="post" action="/rules/delete" style="margin:0">
<input type="hidden" name="keyword" value="${esc(r.keyword)}">
<button class="ghost" style="padding:2px 8px;font-size:12px">remove</button>
</form></td></tr>`
    )
    .join('');
  return `<details><summary>Category rules (${rows.length})</summary>
<div class="card">
<div class="muted" style="font-size:13px;margin-bottom:10px">
Keywords are matched case- and punctuation-insensitively against the merchant and the
raw notification. The <strong>longest</strong> matching keyword wins, so a specific rule
beats a broad one.</div>
<form class="inline" method="post" action="/rules">
<input name="keyword" placeholder="e.g. kopitiam tanjong pagar" size="26">
<input name="category" placeholder="Coffee Budget" size="16">
<button class="primary">Add rule</button>
</form>
<table style="margin-top:12px"><tbody>${body}</tbody></table>
</div></details>`;
}

export function renderDashboard(data) {
  const { key, prev, next, sum, cats, tx, review, ignored, rules } = data;
  // Net is true movement: everything that came in, minus everything that went out.
  const net =
    (sum.income || 0) + (sum.cashback || 0) + (sum.refund || 0) - (sum.spend || 0);
  const body = `<main>
<header>
<h1>Spend</h1>
<nav>
<a href="/?m=${esc(prev)}" title="Previous month">‹</a>
<span>${esc(monthLabel(key))}</span>
<a href="/?m=${esc(next)}" title="Next month">›</a>
<span class="muted" style="font-weight:400">·</span>
<a href="/logout" style="font-size:13px;font-weight:400">lock</a>
</nav>
</header>

<div class="stats">
${statCard('spend', 'Spent', money(sum.spend))}
${statCard('income', 'Income', money(sum.income))}
${statCard('', 'Net', money(net))}
${statCard('income', 'Cashback', money(sum.cashback))}
${statCard('', 'Refunds', money(sum.refund))}
</div>

<h2>By category</h2>
<div class="card">${categoryBars(cats)}</div>

${reviewSection(review, key)}

<h2>Transactions · ${sum.rows}</h2>
<div class="card">${transactionTable(tx)}</div>

${ignoredSection(ignored)}
${rulesSection(rules)}
</main>`;
  return page(`Spend · ${monthLabel(key)}`, body);
}
