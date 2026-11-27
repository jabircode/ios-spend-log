// Mock Telegram Bot API for local e2e runs: records the last sendMessage body
// to a file so the test can read the OTP out of it, and always answers ok.
//
//   MOCK_TELEGRAM_PORT=8788 MOCK_TELEGRAM_OUT=/tmp/spend-telegram.json node scripts/mock-telegram.mjs

import http from 'node:http';
import { writeFileSync } from 'node:fs';

const port = Number(process.env.MOCK_TELEGRAM_PORT || 8788);
const out = process.env.MOCK_TELEGRAM_OUT || '/tmp/spend-telegram.json';

const server = http.createServer((req, res) => {
  let body = '';
  req.on('data', (c) => { body += c; });
  req.on('end', () => {
    let record;
    try {
      // req.url carries /bot<token>/sendMessage — the token is a dev placeholder.
      record = { path: req.url.replace(/\/bot[^/]+\//, '/bot<redacted>/'), ...JSON.parse(body || '{}') };
    } catch {
      record = { path: req.url, raw: body };
    }
    try {
      writeFileSync(out, JSON.stringify(record));
    } catch (err) {
      console.error('mock-telegram: could not write', out, err.message);
    }
    res.writeHead(200, { 'content-type': 'application/json' });
    res.end(JSON.stringify({ ok: true, result: { message_id: 1, date: Math.floor(Date.now() / 1000) } }));
  });
});

server.listen(port, '127.0.0.1', () => console.log(`mock telegram on ${port} -> ${out}`));
