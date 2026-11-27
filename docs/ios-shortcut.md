# The iOS Shortcut

The Worker is the easy half. This is the part where three innocent-looking settings
silently produce an automation that does nothing.

## What you need

- iPhone on **iOS 27 or later** (the notification trigger does not exist before it)
- the ingest token you set as `LOG_TOKEN`
- notifications enabled for the bank/wallet app you want to capture

## Build it

**1. Shortcuts → Automation → + → "When I receive a notification".**

**2. Tap `App` and pick one app.** One automation per app. If the trigger offers a variable
holding the app name, use that in the `app` field below and you can merge several apps into
one automation — but a hardcoded `app` for several apps breaks duplicate detection, because
dedupe only collapses a duplicate reported by a *different* source.

**3. Leave the filters empty at first.** The Worker already rejects OTPs, promos and
statement notices, and it records what it dropped in the `Ignored` table so you can see
whether it was right. Add a filter later if the noise bothers you.

**4. Add action → Text.** Insert the trigger's `Notification` variable. If iOS gives you
Title and Body separately, put both, one per line. Whitespace is collapsed during parsing.

**5. Add action → Get Contents of URL.** This is where it goes wrong:

| Field | Value |
|---|---|
| URL | `https://<your-worker>/log` |
| **Method** | **POST** ← not GET |
| **Request Body** | **Form** ← only appears once Method is POST |

Form fields:

| Key | Value |
|---|---|
| `token` | your `LOG_TOKEN` |
| `app` | the app name, e.g. `DBS` |
| `text` | the **Text** action from step 4 |

**6. Name it and turn it on.** iOS adds new automations **switched off**. This is the single
most common reason "it doesn't work". Turn off *Ask Before Running* if it is offered.

## The three ways this fails silently

- **Method left as GET.** No body is sent at all. The Worker answers `405` with a hint, but
  the automation never shows you the response, so it looks like nothing happened.
- **Token in a header instead of the body.** Works — the Worker accepts `token` as a header
  or `Authorization: Bearer` — but only if you *also* send the body. A header alone gets
  `403 BAD_TOKEN`; a body without text gets `400 NO_TEXT`.
- **A hardcoded `app` shared across many apps.** Everything is attributed to one source, so
  a wallet and a card reporting the same payment are no longer recognised as the same
  payment.

## Test it without spending money

Duplicate the shortcut as a normal shortcut (not an automation), replace the Text action
with a literal like `Charged S$0.10 at TEST CAFE`, and run it by hand. Then:

```bash
curl -s https://<your-worker>/health          # {"ok":true,...,"db":"ok"}
```

Check the dashboard for the row, then delete it. Debugging the automation itself is faster
if you add a **Quick Look** action after *Get Contents of URL* — the JSON response appears
on screen (`{"ok":true,"logged":true,...}` or an error), and you remove it afterwards.

## Apple Wallet is different

Wallet's notification contains only the card name and the amount:

```
MariBank
$17.00
```

No merchant, ever. If your card issuer also pushes per-transaction alerts, add that app as
its own automation too — the Worker merges the two, keeping the amount from whichever
arrived first and taking the merchant from the richer one. If the issuer has a threshold
setting (many default to S$1.00), lower it so small purchases are covered as well.
