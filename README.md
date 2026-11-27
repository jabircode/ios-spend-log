# ios-spend-log

Turn the payment notifications your bank and wallet apps already send you into a
personal spending ledger — automatically, without handing anyone your bank login.

![Architecture](docs/architecture.png)

Your phone forwards the notification text to a Cloudflare Worker. The Worker parses it,
rejects noise (OTPs, promos, statements), dedupes the same payment reported twice, and
writes a row to D1. A small dashboard shows the month, the categories, and anything it
could not read.

## Why this exists

Singapore banks have no personal API, there's no Plaid, and the notification is the only
machine-readable signal you get. Until iOS 27 there was no way for a Shortcut to react to
another app's notifications — so every "automatic expense tracker" actually wanted your
bank password, or an aggregator, or your whole inbox.

iOS 27 added a **"When I receive a notification"** automation trigger. That single feature
is what makes this possible.

## How it works

**Parsing is deliberately conservative.** An amount it cannot read becomes a row marked
`NEEDS_REVIEW` with a blank amount, never a guess. A wrong row silently corrupts a total;
a blank one is recoverable. Every notification's raw text is stored, so a parsing mistake
is diagnosable after the fact rather than a mystery.

**Money has four directions**, not two: `spend`, `income`, `refund`, `cashback`. Cashback
is a rebate, not earnings — it gets its own bucket so it can never inflate income.
Net = income + cashback + refunds − spend.

**Duplicates merge instead of vanishing.** Apple Wallet knows the amount but not the shop;
your bank knows both. When the second notification arrives seconds later it is recognised
as the same payment and *upgrades* the first row with the merchant and category, rather
than being discarded.

**Categories are data, not code.** The `rules` table maps a keyword to a category; the
longest matching keyword wins, so `kopitiam tanjong pagar` beats the seeded `kopitiam`.
Editing a rule is a form POST from the dashboard.

## Quick start

```bash
git clone https://github.com/jabircode/ios-spend-log && cd ios-spend-log
npm install

# 1. database
npx wrangler d1 create spend                 # paste database_id into wrangler.toml
for f in migrations/*.sql; do npx wrangler d1 execute spend --remote --file="$f"; done

# 2. secrets
npx wrangler secret put LOG_TOKEN            # random hex; the Shortcut sends this
npx wrangler secret put SESSION_SECRET       # random hex; signs the login cookie
npx wrangler secret put TELEGRAM_BOT_TOKEN   # from @BotFather
npx wrangler secret put TELEGRAM_CHAT_ID     # your chat with that bot

# 3. ship
npx wrangler deploy
curl https://spend.<your-subdomain>.workers.dev/health
```

Then point an iOS Shortcut at `POST /log` — see [docs/ios-shortcut.md](docs/ios-shortcut.md),
which covers the three settings that are easy to get wrong.

Optional custom domain: uncomment the `[[routes]]` block in `wrangler.toml`.

## The dashboard

`spend.example.com` serves it. Login is a **one-time code delivered over Telegram** —
no password to remember, no shared secret in a browser. The code is stored only as
`HMAC-SHA256(SESSION_SECRET, code)`, is single use, expires in 10 minutes, and is rate
limited (30 s between requests, 10 per hour, 5 wrong attempts).

The ingest endpoint and the dashboard are separate doors: `/log` accepts the token and
ignores cookies; every other route requires a cookie and ignores the token. A leaked
ingest token can append rows and nothing else.

## Testing

```bash
npm test    # parser fixtures: balances, card numbers, OTPs, promos, refunds, cashback
npm run e2e # fresh local D1 + mock Telegram + wrangler dev + HTTP assertions
```

`npm run e2e` wipes `.wrangler/state`, applies every migration, boots the Worker against a
mock Telegram server, and drives it over real HTTP — including the full OTP login and the
merge-on-duplicate behaviour. No account and no network needed.

The dashboard is server-rendered and every mutation is a plain form POST, so it works with
JavaScript disabled and cannot drift out of sync with the API. One test extracts the five
total tiles from the rendered HTML and asserts they satisfy
`net = income + cashback + refunds − spend`.

## Costs

Workers and D1 free tiers cover a personal ledger with room to spare: a few dozen rows a
month and a handful of dashboard loads.

## What this does not do

- **Cash.** No notification, no row.
- **Spending while the phone is offline.** The automation simply doesn't fire; there is no
  retry queue.
- **Merchant names from Apple Wallet.** Wallet's notification is the card name and the
  amount, nothing else. If the card issuer also notifies, the merge fills in the merchant;
  if it doesn't, those rows stay merchant-less.
- **Late bank alerts.** Cross-app dedupe uses amount + direction + 3 minutes. A bank alert
  arriving later than that creates a second row — delete one.
- **Reading your bank app.** It never touches the app, the account, or the password. It
  reads notification text and nothing else.

## Credits

Structure inspired by the decade of "notification scraping" tools that predated the iOS
feature; the parser's test fixtures are synthetic composites of common Singapore bank and
wallet phrasings, not captured from any one provider.

MIT licensed — see [LICENSE](LICENSE).
