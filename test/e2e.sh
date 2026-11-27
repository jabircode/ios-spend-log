#!/usr/bin/env bash
# End-to-end check against a locally running Worker (wrangler dev --local) with
# a real D1 and a mock Telegram Bot API. Real HTTP, real cookies, real OTP.
#
#   ./scripts/e2e-run.sh        (starts everything, then calls this)
set -uo pipefail

BASE="${BASE:-http://127.0.0.1:8787}"
TOKEN="${TOKEN:-dev-token}"
MOCK_OUT="${MOCK_OUT:-/tmp/spend-telegram.json}"
TMP="${TMPDIR:-/tmp}"
MONTH="$(date -u -d '+8 hours' +%Y-%m 2>/dev/null || date -u +%Y-%m)"
pass=0
fail=0

ok()  { pass=$((pass+1)); printf '  ok   %s\n' "$1"; }
bad() { fail=$((fail+1)); printf '  FAIL %s\n         - %s\n' "$1" "$2"; }
# No `echo "$x" | grep -q`: under pipefail grep's early exit SIGPIPEs echo and
# the pipeline reports 141 even on a match.
has() { case "$1" in *"$2"*) return 0;; *) return 1;; esac; }

field() {
  printf '%s' "$1" | python3 -c '
import json,sys
try: d=json.load(sys.stdin)
except Exception: print("__badjson__"); raise SystemExit
for p in sys.argv[1].split("."):
    if isinstance(d,dict) and p in d: d=d[p]
    else: print(""); raise SystemExit
print(json.dumps(d) if isinstance(d,(dict,list)) else d)' "$2"
}

expect() {
  local got; got="$(field "$2" "$3")"
  if [ "$got" = "$4" ]; then ok "$1"; else bad "$1" "expected $3=$4, got '$got' (body: $2)"; fi
}

post_log() {
  curl -sS -X POST "$BASE/log" --data-urlencode "token=$TOKEN" \
    --data-urlencode "app=$1" --data-urlencode "text=$2"
}

echo
echo "health:"
r=$(curl -sS "$BASE/health")
expect "db round-trip" "$r" db ok
expect "token configured" "$r" tokenConfigured True

echo
echo "ingest:"
r=$(post_log DBS 'DBS: Your card ending 1234 was charged SGD 12.40 at KOPITIAM on 27 Nov 2026. Available balance: SGD 1,234.56.')
expect "card spend is logged" "$r" logged True
expect "  amount"            "$r" amount 12.4
expect "  merchant"          "$r" merchant Kopitiam
expect "  category"          "$r" category "Food & Drink"
expect "  balance not taken" "$r" status OK

r=$(post_log DBS 'DBS: Your card ending 1234 was charged SGD 12.40 at KOPITIAM on 27 Nov 2026. Available balance: SGD 1,234.56.')
expect "identical retry is deduped" "$r" logged False
expect "  reason"                  "$r" reason duplicate_exact

r=$(post_log Grab 'GrabPay: You paid S$7.50 to GRAB*FOOD. Your GrabPay balance is S$3.20.')
expect "wallet payment is logged" "$r" logged True

r=$(post_log DBS 'Your card ending 1234 was charged S$7.50 at GRAB*FOOD.')
expect "bank copy of same payment deduped" "$r" logged False
expect "  reason"                         "$r" reason duplicate_soft

# Apple Wallet knows the amount but not the shop; the bank knows both.
r=$(post_log Wallet 'MariBank\r\n$17.00')
expect "wallet alert logs with no merchant" "$r" logged True

r=$(post_log MariBank 'MariBank: You have spent S$17.00 at KOUFU using your card ending 4321.')
expect "richer bank alert merges instead of duplicating" "$r" logged False
expect "  reason"                                       "$r" reason duplicate_soft_merged

r=$(post_log DBS 'Your one-time password is 483920. Do not share it with anyone.')
expect "OTP notification is not spending" "$r" logged False
expect "  reason"                        "$r" reason otp

r=$(post_log MariBank 'Your cashback is on its way! You will receive cashback of SGD 0.26 when your Mari Credit Card transaction is confirmed within a few days.')
expect "cashback is tracked, not discarded" "$r" logged True
expect "  direction"                        "$r" direction cashback
expect "  category"                         "$r" category Cashback

r=$(post_log DBS 'Your card ending 1234 was charged at KOPITIAM. Log in to view details.')
expect "unparsed spend is queued" "$r" logged True
expect "  status"                "$r" status NEEDS_REVIEW

code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/log" -d "token=wrong" -d "app=DBS" -d "text=x")
[ "$code" = "403" ] && ok "wrong ingest token is refused (403)" || bad "wrong ingest token is refused" "http $code"

r=$(curl -sS -X POST "$BASE/log" -H "token: $TOKEN"   --data-urlencode "app=DBS" --data-urlencode "text=Charged S\$2.00 at KOPITIAM BEDOK")
expect "token accepted from a header" "$r" logged True

code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/log" -H "token: $TOKEN")
[ "$code" = "400" ] && ok "body-less POST is a clear 400" || bad "body-less POST is a clear 400" "http $code"

code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/log")
[ "$code" = "405" ] && ok "GET /log says method not allowed" || bad "GET /log says method not allowed" "http $code"

echo
echo "login gate:"
code=$(curl -sS -o /dev/null -w '%{http_code}' "$BASE/")
[ "$code" = "401" ] && ok "dashboard is closed without a session" || bad "dashboard closed" "http $code"

HDRS=$(curl -sS -D - -o /dev/null "$BASE/login" | tr "[:upper:]" "[:lower:]")
for h in 'content-security-policy' 'x-frame-options: deny' 'x-content-type-options: nosniff' 'referrer-policy: no-referrer'; do
  case "$HDRS" in
    *"$h"*) ok "header: $h" ;;
    *) bad "header: $h" "missing" ;;
  esac
done

head -c 9000 /dev/zero | tr '\0' 'a' > "$TMP/big.txt"
code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/log" -H "token: $TOKEN" \
  --data-urlencode "app=X" --data-urlencode "text@$TMP/big.txt")
[ "$code" = "413" ] && ok "oversized body rejected (413)" || bad "oversized body rejected" "http $code"

code=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/log" -d "token=$TOKEN" -d "app=DBS" -d "text=Charged S\$1.00 at KOPITIAM")
[ "$code" = "200" ] && ok "/log needs no session (Shortcut path stays open)" || bad "/log needs no session" "http $code"

echo
echo "telegram OTP:"
PAGE=$(curl -sS "$BASE/login")
has "$PAGE" 'Send code to Telegram' && ok "login page offers a Telegram code" || bad "login page offers a Telegram code" "button missing"

rm -f "$MOCK_OUT"
HTTP=$(curl -sS -o "$TMP/send.html" -w '%{http_code}' -X POST "$BASE/login/send")
[ "$HTTP" = "200" ] && ok "code request accepted" || bad "code request accepted" "http $HTTP"
has "$(cat "$TMP/send.html")" 'Enter code' && ok "code entry screen shown" || bad "code entry screen shown" "stage missing"

CODE=""
if [ -f "$MOCK_OUT" ]; then
  CODE=$(python3 -c "
import json,re
d=json.load(open('$MOCK_OUT'))
m=re.search(r'(\d{6})', d.get('text',''))
print(m.group(1) if m else '')" 2>/dev/null)
fi
[ -n "$CODE" ] && ok "Telegram received a 6-digit code" || bad "Telegram received a 6-digit code" "no code in $MOCK_OUT"

CHAT=$(python3 -c "import json;print(json.load(open('$MOCK_OUT')).get('chat_id',''))" 2>/dev/null)
[ -n "$CHAT" ] && ok "code was addressed to the configured chat" || bad "code addressed to configured chat" "chat_id missing"

if [ -n "$CODE" ]; then
  WRONG=$(python3 -c "c='$CODE';print(('1' if c[0]!='1' else '2')+c[1:])")
  HTTP=$(curl -sS -o "$TMP/verify-wrong.html" -w '%{http_code}' -X POST "$BASE/login/verify" -d "code=$WRONG")
  [ "$HTTP" = "401" ] && ok "wrong code is rejected" || bad "wrong code is rejected" "http $HTTP"
  has "$(cat "$TMP/verify-wrong.html")" 'Wrong code' && ok "  failure is explained" || bad "  failure is explained" "message missing"

  curl -sS -D "$TMP/headers" -o /dev/null -X POST "$BASE/login/verify" -d "code=$CODE" -d "next=/"
  COOKIE=$(grep -i '^set-cookie:' "$TMP/headers" | sed 's/.*spend_session=\([^;]*\).*/\1/' | tr -d '\r')
  [ -n "$COOKIE" ] && ok "correct code issues a session" || bad "correct code issues a session" "no set-cookie"

  case "$COOKIE" in
    v2.*.*.*) ok "session is a versioned signed payload" ;;
    *) bad "session is a versioned signed payload" "cookie=$COOKIE" ;;
  esac

  HTTP=$(curl -sS -o /dev/null -w '%{http_code}' -H "Cookie: spend_session=v2.zzz.abc.deadbeef" "$BASE/")
  [ "$HTTP" = "401" ] && ok "a forged session cookie is rejected" || bad "forged cookie rejected" "http $HTTP"

  HTTP=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/login/verify" -d "code=$CODE")
  [ "$HTTP" = "401" ] && ok "code is single-use" || bad "code is single-use" "http $HTTP"

  HTTP=$(curl -sS -o /dev/null -w '%{http_code}' -X POST "$BASE/login/send")
  [ "$HTTP" = "429" ] && ok "resend is rate limited" || bad "resend is rate limited" "http $HTTP"
else
  bad "OTP verification" "skipped: no code captured"
  COOKIE=""
fi

echo
echo "dashboard:"
HTML=$(curl -sS -H "Cookie: spend_session=$COOKIE" "$BASE/?m=$MONTH")
has "$HTML" 'Kopitiam' && ok "lists the transaction" || bad "lists the transaction" "merchant missing"
has "$HTML" 'Needs review' && ok "surfaces the review queue" || bad "surfaces the review queue" "section missing"
has "$HTML" 'By category' && ok "renders the category breakdown" || bad "renders the category breakdown" "section missing"
has "$HTML" 'Koufu' && ok "merged row carries the real merchant" || bad "merged row carries the real merchant" "merchant missing"
has "$HTML" 'S$12.40' && ok "formats money as S\$" || bad "formats money as S\$" "amount missing"
has "$HTML" 'Cashback' && ok "dashboard shows a cashback figure" || bad "dashboard shows a cashback figure" "tile missing"

# Invariant rather than a magic number: the tiles must agree with each other.
if printf '%s' "$HTML" | python3 "$(dirname "$0")/net-invariant.py"
then ok "Net = income + cashback + refunds - spend"; else bad "Net identity" "tiles disagree"; fi

echo
echo "review workflow:"
ID=$(grep -o 'name="id" value="[^"]*"' <<< "$HTML" | head -1 | sed 's/.*value="//;s/"//')
if [ -n "$ID" ]; then
  curl -sS -o /dev/null -H "Cookie: spend_session=$COOKIE" -X POST "$BASE/tx/review" \
    -d "id=$ID" -d "action=save" -d "amount=3.20" -d "m=$MONTH"
  HTML2=$(curl -sS -H "Cookie: spend_session=$COOKIE" "$BASE/?m=$MONTH")
  has "$HTML2" 'Needs review' && bad "reviewed row leaves the queue" "still present" || ok "reviewed row leaves the queue"
  has "$HTML2" 'S$3.20' && ok "corrected amount shows up" || bad "corrected amount shows up" "amount missing"
else
  bad "review workflow" "could not find a review row id"
fi

echo
echo "rules:"
curl -sS -o /dev/null -H "Cookie: spend_session=$COOKIE" -X POST "$BASE/rules" \
  -d "keyword=kopitiam tanjong pagar" -d "category=Coffee Budget"
r=$(post_log DBS 'Charged S$9.10 at KOPITIAM TANJONG PAGAR.')
expect "longer rule beats the broad one" "$r" category "Coffee Budget"

r=$(post_log DBS 'Charged S$9.10 at KOPITIAM BEDOK.')
expect "broad rule still applies" "$r" category "Food & Drink"

echo
TOTAL=$((pass+fail))
echo "$pass/$TOTAL green"
[ "$fail" -eq 0 ] || { echo "$fail failing"; exit 1; }
