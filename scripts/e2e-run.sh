#!/usr/bin/env bash
# Reproducible end-to-end run: fresh local D1, mock Telegram, fresh Worker.
# Nothing here touches the real Cloudflare account or sends a real message.
set -uo pipefail
cd "$(dirname "$0")/.." || exit 1
export CI=1 WRANGLER_SEND_METRICS=false

PORT="${PORT:-8787}"
MOCK_PORT="${MOCK_PORT:-8788}"
MOCK_OUT="${MOCK_OUT:-/tmp/spend-telegram.json}"
LOG=/tmp/spend-worker.log
MOCK_LOG=/tmp/spend-mock.log

echo "== reset local state =="
echo "  removing $(pwd)/.wrangler/state and $(MOCK_OUT)"
rm -rf .wrangler/state
rm -f "$MOCK_OUT"

echo "== apply schema =="
for f in migrations/*.sql; do
  if ! npx wrangler d1 execute spend --local --file="$f" >/tmp/spend-migrate.log 2>&1; then
    echo "migration failed: $f"; tail -20 /tmp/spend-migrate.log; exit 1
  fi
  echo "  ok $f"
done

echo "== mock telegram =="
MOCK_TELEGRAM_PORT="$MOCK_PORT" MOCK_TELEGRAM_OUT="$MOCK_OUT" node scripts/mock-telegram.mjs >"$MOCK_LOG" 2>&1 &
MOCK=$!

echo "== start worker =="
npx wrangler dev --local --port "$PORT" --ip 127.0.0.1 >"$LOG" 2>&1 &
WORKER=$!
cleanup() { kill "$WORKER" "$MOCK" 2>/dev/null || true; }
trap cleanup EXIT

ready=0
for _ in $(seq 1 60); do
  if curl -sf -m 2 "http://127.0.0.1:$PORT/health" >/dev/null 2>&1; then ready=1; break; fi
  sleep 0.5
done
if [ "$ready" != "1" ]; then
  echo "worker did not start:"; tail -30 "$LOG"; exit 1
fi
echo "  ok"

echo
BASE="http://127.0.0.1:$PORT" MOCK_OUT="$MOCK_OUT" ./test/e2e.sh
STATUS=$?
[ "$STATUS" -eq 0 ] || { echo; echo "worker log tail:"; tail -25 "$LOG"; }
exit "$STATUS"
