/**
 * Parser.gs — pure notification parsing for Spend Log.
 *
 * Deliberately contains NO Apps Script APIs so it can be unit-tested in Node
 * (see test/run.mjs). Code.gs does all the Spreadsheet work.
 *
 * Design rule: precision over recall. A missed notification lands in the
 * review queue and is recoverable; a wrong row silently corrupts the totals.
 */

export var SpendParser = (function () {
  'use strict';

  // -------------------------------------------------------------------------
  // Noise: notifications that must never become expenses
  // -------------------------------------------------------------------------
  var NOISE_RULES = [
    { reason: 'otp', re: /\b(one[\s-]?time\s+(?:password|pin|code|passcode)|otp\b|verification\s+code|authentication\s+code|2fa\b)/i },
    { reason: 'otp', re: /\b(?:do\s+not|never)\s+(?:share|disclose|reveal)\b/i },
    { reason: 'statement', re: /\b(?:e-?statement|statement\s+(?:is\s+)?ready|monthly\s+statement)\b/i },
    { reason: 'due', re: /\b(?:payment\s+due|minimum\s+payment|due\s+(?:on|by|date)|due\s+date)\b/i },
    { reason: 'promo', re: /\b(?:promo(?:tion)?\b|apply\s+now|limited[\s-]?time|sign\s*up|stand\s+to\s+win)\b/i },
    { reason: 'promo', re: /(?:\d+\s*%\s*(?:off|rebate|cashback)|cashback\s+(?:offer|up\s+to)|up\s+to\s*\$?\d+|enjoy\s+up\s+to)/i },
    { reason: 'promo', re: /\bcontinue\s+spending\b|\b(?:save|get)\s*\$\s?\d+(?:\.\d{2})?\s*(?:off|discount|voucher)\b/i },
  ];

  // Words that mean "this number is not the money you just spent".
  var BAL_CTX = /\b(balance|bal|available|avail|limit|outstanding|remaining|rewards?|points|miles|spent\s+this|total\s+spent|monthly\s+total|ytd|year\s+to\s+date)\b/i;

  var CURRENCY_RE = /\b(USD|MYR|EUR|GBP|JPY|HKD|AUD|CNY)\b/i;

  // -------------------------------------------------------------------------
  // Amount extraction
  // -------------------------------------------------------------------------
  var NUM = '([0-9][0-9,]*(?:\\.[0-9]{1,2})?)';

  // "charged SGD 12.40", "Amount: 45.90", "paid S$7.50"
  var RE_LABELED = new RegExp(
    '(?:transaction\\s+amount|txn\\s+amount|amount|amt|charged|debited|deducted|paid|spent|purchase|payment|refund|deposit|credited)\\b([^0-9\\n]{0,28}?)(?:SGD|S\\s?\\$|\\$)?\\s*' + NUM,
    'gi'
  );
  // "S$12.40" / "SGD 1,299.00"
  var RE_CUR_PRE = new RegExp('(?:SGD|S\\s?\\$|\\$)\\s*' + NUM, 'gi');
  // "12.40 SGD"
  var RE_CUR_POST = new RegExp(NUM + '\\s*(?:SGD|S\\s?\\$|\\$)', 'gi');

  function toNum(s) {
    if (s === null || s === undefined) return null;
    var n = parseFloat(String(s).replace(/,/g, ''));
    return isFinite(n) ? n : null;
  }

  function isBalanceCtx(text, idx, span) {
    var start = Math.max(0, idx - (span || 45));
    return BAL_CTX.test(text.slice(start, idx));
  }

  // A bare 4+ digit number with no decimal point and no currency marker is a
  // card ending / reference, not an amount.
  function looksLikeMoney(raw, between) {
    if (/[.,]/.test(raw)) return true;
    if (/(?:SGD|S\$|S\s?\$)/i.test(between || '')) return true;
    return String(raw).replace(/[^0-9]/g, '').length < 4;
  }

  function pickAmount(text) {
    var m;
    // 1. Currency-prefixed. In a spend alert the amount is almost always the
    //    first S$ figure that is not a balance, so this beats every heuristic.
    RE_CUR_PRE.lastIndex = 0;
    while ((m = RE_CUR_PRE.exec(text)) !== null) {
      if (isBalanceCtx(text, m.index)) continue;
      var v1 = toNum(m[1]);
      if (v1 !== null) return { value: v1, how: 'currency' };
    }
    // 2. Currency-suffixed.
    RE_CUR_POST.lastIndex = 0;
    while ((m = RE_CUR_POST.exec(text)) !== null) {
      if (isBalanceCtx(text, m.index)) continue;
      var v2 = toNum(m[1]);
      if (v2 !== null) return { value: v2, how: 'currency_suffix' };
    }
    // 3. Labelled amount ("Transaction amount: 45.90"). Only trusted when the
    //    text carries no currency marker at all — otherwise a label can bind to
    //    a later unrelated number ("has been deducted for Bus 197").
    RE_LABELED.lastIndex = 0;
    while ((m = RE_LABELED.exec(text)) !== null) {
      var between = m[1] || '';
      var raw = m[2];
      if (isBalanceCtx(text, m.index)) continue;
      if (/\b(ending|card|acct|account|ref(?:erence)?|no\.?|code|otp)\b/i.test(between)) continue;
      if (!looksLikeMoney(raw, between)) continue;
      var v3 = toNum(raw);
      if (v3 !== null) return { value: v3, how: 'labeled' };
    }
    return null;
  }

  /**
   * An amount bound to "cashback"/"rebate" — "cashback of SGD 0.26" or
   * "S$0.02 cashback". Returns null when the word is mentioned in passing.
   */
  function cashbackAmount(text) {
    var m = /(?:cashback|rebate)\b[^.]{0,40}?(?:SGD|S\s?\$|\$)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)/i.exec(text);
    if (m) return toNum(m[1]);
    m = /(?:SGD|S\s?\$|\$)\s*([0-9][0-9,]*(?:\.[0-9]{1,2})?)\s*(?:of\s+)?(?:cashback|rebate)\b/i.exec(text);
    if (m) return toNum(m[1]);
    return null;
  }

  // -------------------------------------------------------------------------
  // Direction
  // -------------------------------------------------------------------------
  function pickDirection(text) {
    if (/\b(refund(?:ed)?|reversal|reversed|chargeback|credited?\s+back)\b/i.test(text)) return 'refund';
    if (/\b(received|incoming|credited?\s+to|deposit(?:ed)?|salary|payroll|giro\s+credit|transfer\s+from)\b/i.test(text)) return 'income';
    return 'spend';
  }

  // -------------------------------------------------------------------------
  // Merchant
  // -------------------------------------------------------------------------
  var STOP_CUT = /\s+(?:on|via|using|ref|reference|txn|trx|transaction|dated|has|have|was|were|is|are|been|will|please|thank|thanks|for|from|to|at|amount|balance|total|with|by)\b[\s\S]*$/i;

  var ACRONYMS = {
    NTUC: 'NTUC', DBS: 'DBS', POSB: 'POSB', UOB: 'UOB', OCBC: 'OCBC', KFC: 'KFC',
    MRT: 'MRT', ATM: 'ATM', GST: 'GST', ERP: 'ERP', SPC: 'SPC', AIA: 'AIA',
    HDB: 'HDB', CDG: 'CDG', M1: 'M1', AXS: 'AXS', NETS: 'NETS', PTE: 'Pte', LTD: 'Ltd',
  };

  function titleCase(s) {
    return String(s).split(' ').map(function (word) {
      if (!word) return word;
      return word.split('*').map(function (part) {
        if (!/[A-Za-z]/.test(part)) return part;
        var up = part.toUpperCase();
        if (ACRONYMS[up]) return ACRONYMS[up];
        return up.charAt(0) + part.slice(1).toLowerCase();
      }).join('*');
    }).join(' ');
  }

  function cleanMerchant(raw) {
    var s = String(raw || '').replace(/\r/g, '');
    s = s.split(/[.!?](?:\s|$)/)[0];              // first sentence only
    s = s.replace(STOP_CUT, '');                   // drop trailing context
    s = s.replace(/\s{2,}/g, ' ');
    s = s.replace(/^[\s,;:|\-\u2013\u2014]+|[\s,;:|\-\u2013\u2014]+$/g, '');
    if (s.length > 48) s = s.slice(0, 48).replace(/\s+\S*$/, '');
    s = s.trim();
    if (!/[A-Za-z]{2}/.test(s)) return null;
    if (s === s.toUpperCase() || s === s.toLowerCase()) s = titleCase(s);
    return s || null;
  }

  var MERCHANT_PATTERNS = [
    /\bmerchant\s*[:\-]\s*([^\n;|!?]{2,60})/i,
    /\b(?:at|@)\s+([^\n;|!?]{2,48})/i,
    /\bto\s+([A-Z][A-Z0-9 .&'*\/\-]{2,48})/,
    /\bfrom\s+([A-Z][A-Z0-9 .&'*\/\-]{2,48})/,
  ];

  function pickMerchant(text, fallbackApp) {
    for (var i = 0; i < MERCHANT_PATTERNS.length; i++) {
      var m = MERCHANT_PATTERNS[i].exec(text);
      if (!m) continue;
      var cleaned = cleanMerchant(m[1]);
      if (cleaned) return cleaned;
    }
    return fallbackApp || null;
  }

  // -------------------------------------------------------------------------
  // Categories — first match wins, so specific rules must come first
  // ('food' before 'grab'; 'coffee' before 'fee').
  // -------------------------------------------------------------------------
  var DEFAULT_RULES = [
    ['kopitiam', 'Food & Drink'], ['food', 'Food & Drink'], ['hawker', 'Food & Drink'],
    ['foodcourt', 'Food & Drink'], ['koufu', 'Food & Drink'], ['cafe', 'Food & Drink'],
    ['coffee', 'Food & Drink'], ['starbucks', 'Food & Drink'], ['coffeebean', 'Food & Drink'],
    ['toastbox', 'Food & Drink'], ['yakun', 'Food & Drink'], ['mcdonald', 'Food & Drink'],
    ['kfc', 'Food & Drink'], ['burgerking', 'Food & Drink'], ['subway', 'Food & Drink'],
    ['pizzahut', 'Food & Drink'], ['dominos', 'Food & Drink'], ['sushi', 'Food & Drink'],
    ['ramen', 'Food & Drink'], ['restaurant', 'Food & Drink'], ['eatery', 'Food & Drink'],
    ['bakery', 'Food & Drink'], ['canteen', 'Food & Drink'], ['bubbletea', 'Food & Drink'],
    ['foodpanda', 'Food & Drink'], ['deliveroo', 'Food & Drink'], ['milkbar', 'Food & Drink'],

    ['fairprice', 'Groceries'], ['ntuc', 'Groceries'], ['coldstorage', 'Groceries'],
    ['shengsiong', 'Groceries'], ['giant', 'Groceries'], ['redmart', 'Groceries'],
    ['donki', 'Groceries'], ['jasons', 'Groceries'], ['groceries', 'Groceries'],
    ['supermarket', 'Groceries'], ['haomart', 'Groceries'],

    ['grab', 'Transport'], ['gojek', 'Transport'], ['comfortdelgro', 'Transport'],
    ['taxi', 'Transport'], ['simplygo', 'Transport'], ['smrt', 'Transport'],
    ['sbstransit', 'Transport'], ['ezlink', 'Transport'], ['transitan', 'Transport'],
    ['shell', 'Transport'], ['caltex', 'Transport'], ['esso', 'Transport'],
    ['sinopec', 'Transport'], ['petrol', 'Transport'], ['parking', 'Transport'],
    ['erp', 'Transport'], ['lalamove', 'Transport'], ['gogovan', 'Transport'],

    ['netflix', 'Subscriptions'], ['spotify', 'Subscriptions'], ['youtubepremium', 'Subscriptions'],
    ['icloud', 'Subscriptions'], ['appleone', 'Subscriptions'], ['googleone', 'Subscriptions'],
    ['chatgpt', 'Subscriptions'], ['openai', 'Subscriptions'], ['disney', 'Subscriptions'],
    ['adobe', 'Subscriptions'], ['microsoft365', 'Subscriptions'], ['github', 'Subscriptions'],
    ['dropbox', 'Subscriptions'], ['patreon', 'Subscriptions'], ['substack', 'Subscriptions'],

    ['singtel', 'Bills & Utilities'], ['starhub', 'Bills & Utilities'], ['m1', 'Bills & Utilities'],
    ['simba', 'Bills & Utilities'], ['spgroup', 'Bills & Utilities'], ['spservices', 'Bills & Utilities'],
    ['citygas', 'Bills & Utilities'], ['towncouncil', 'Bills & Utilities'],
    ['conservancy', 'Bills & Utilities'], ['insurance', 'Bills & Utilities'],
    ['prudential', 'Bills & Utilities'], ['greateastern', 'Bills & Utilities'],
    ['ntucincome', 'Bills & Utilities'], ['axa', 'Bills & Utilities'], ['manulife', 'Bills & Utilities'],
    ['hdb', 'Bills & Utilities'],

    ['clinic', 'Health'], ['hospital', 'Health'], ['pharmacy', 'Health'],
    ['guardian', 'Health'], ['watsons', 'Health'], ['dental', 'Health'],
    ['polyclinic', 'Health'], ['rafflesmedical', 'Health'], ['healthway', 'Health'],

    ['singaporeair', 'Travel'], ['scoot', 'Travel'], ['airasia', 'Travel'],
    ['jetstar', 'Travel'], ['bookingcom', 'Travel'], ['agoda', 'Travel'],
    ['airbnb', 'Travel'], ['expedia', 'Travel'], ['hotel', 'Travel'],
    ['klook', 'Travel'], ['tripcom', 'Travel'],

    ['goldenvillage', 'Entertainment'], ['cineplex', 'Entertainment'], ['cinema', 'Entertainment'],
    ['steam', 'Entertainment'], ['playstation', 'Entertainment'], ['nintendo', 'Entertainment'],
    ['sistic', 'Entertainment'], ['ktv', 'Entertainment'], ['concert', 'Entertainment'],

    ['shopee', 'Shopping'], ['lazada', 'Shopping'], ['amazon', 'Shopping'],
    ['uniqlo', 'Shopping'], ['decathlon', 'Shopping'], ['ikea', 'Shopping'],
    ['courts', 'Shopping'], ['harveynorman', 'Shopping'], ['zalora', 'Shopping'],
    ['sephora', 'Shopping'], ['mustafa', 'Shopping'], ['taobao', 'Shopping'],
    ['tiktokshop', 'Shopping'], ['popular', 'Shopping'], ['bestdenki', 'Shopping'],
    ['challenger', 'Shopping'], ['muji', 'Shopping'], ['zara', 'Shopping'],

    ['cashwithdrawal', 'Cash & ATM'], ['cashadvance', 'Cash & ATM'], ['atm', 'Cash & ATM'],

    ['annualfee', 'Fees & Charges'], ['latefee', 'Fees & Charges'], ['fee', 'Fees & Charges'],
    ['servicecharge', 'Fees & Charges'], ['penalty', 'Fees & Charges'],

    ['paynow', 'Transfers'], ['paylah', 'Transfers'], ['transfer', 'Transfers'],
    ['topup', 'Transfers'], ['giro', 'Transfers'], ['remittance', 'Transfers'],
  ];

  function norm(s) {
    return String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  }

  function categoryFor(merchant, text, rules) {
    var hay = norm(String(merchant || '') + ' ' + String(text || ''));
    var list = rules && rules.length ? rules : DEFAULT_RULES;
    var bestCat = null;
    var bestLen = 0;
    // Longest matching keyword wins, so a user can add "kopitiam tanjong pagar"
    // and have it beat the broader "kopitiam" seeded above it. Ties keep the
    // earlier row, which is why the default table is ordered specific -> broad.
    for (var i = 0; i < list.length; i++) {
      var kw = norm(list[i][0]);
      var cat = list[i][1];
      if (!kw || !cat) continue;
      if (kw.length <= bestLen) continue;
      if (hay.indexOf(kw) === -1) continue;
      bestLen = kw.length;
      bestCat = cat;
    }
    return bestCat;
  }

  function allCategories(rules) {
    var seen = {};
    var out = [];
    var list = rules && rules.length ? rules : DEFAULT_RULES;
    for (var i = 0; i < list.length; i++) {
      var c = list[i][1];
      if (c && !seen[c]) { seen[c] = 1; out.push(c); }
    }
    return out;
  }

  // -------------------------------------------------------------------------
  // Account (masked card / account tail)
  // -------------------------------------------------------------------------
  function pickAccount(text) {
    var m = /(?:\*{2,}|x{2,}|ending|card|acct|account)\D{0,12}?(\d{4})\b/i.exec(text);
    return m ? '\u2022\u2022' + m[1] : null;
  }

  // -------------------------------------------------------------------------
  // Dedupe
  // -------------------------------------------------------------------------
  function dedupeKey(p) {
    return [
      norm(p.source),
      p.amount === null || p.amount === undefined ? 'na' : Number(p.amount).toFixed(2),
      p.direction,
      norm(p.merchant),
    ].join('|');
  }

  /**
   * Returns {kind:'exact'|'soft', row} or null.
   * exact = same app, amount, direction, merchant within the window (Shortcuts
   *         fired twice).
   * soft  = same amount and direction from a *different* app within the window
   *         (wallet + bank both notifying one payment). Same-app repeats are
   *         left alone: two S$1.23 bus fares a few minutes apart are real.
   */
  function duplicateOf(cand, existing, windowMinutes) {
    var w = (windowMinutes || 3) * 60 * 1000;
    var ct = new Date(cand.time).getTime();
    if (!existing || !existing.length) return null;
    var i, r, t;
    for (i = existing.length - 1; i >= 0; i--) {
      r = existing[i];
      if (String(r.status || '').toUpperCase() === 'IGNORED') continue;
      if (Number(r.amount) !== Number(cand.amount)) continue;
      if (r.direction !== cand.direction) continue;
      t = new Date(r.time).getTime();
      if (!isFinite(t) || Math.abs(t - ct) > w) continue;
      if (r.key && r.key === cand.key) return { kind: 'exact', row: r };
    }
    for (i = existing.length - 1; i >= 0; i--) {
      r = existing[i];
      if (String(r.status || '').toUpperCase() === 'IGNORED') continue;
      if (Number(r.amount) !== Number(cand.amount)) continue;
      if (r.direction !== cand.direction) continue;
      if (norm(r.source) === norm(cand.source)) continue;
      t = new Date(r.time).getTime();
      if (!isFinite(t) || Math.abs(t - ct) > w) continue;
      return { kind: 'soft', row: r };
    }
    return null;
  }

  // -------------------------------------------------------------------------
  // Main entry point
  // -------------------------------------------------------------------------
  /**
   * parse({app, text, receivedAt, rules}) -> 
   *   {action:'skip', reason, source}
   *   {action:'log', status, amount, currency, direction, merchant, category,
   *    account, source, key, text}
   */
  function parse(input) {
    input = input || {};
    var app = String(input.app || 'Unknown').trim() || 'Unknown';
    var flat = String(input.text || '').replace(/\r/g, ' ').replace(/\s+/g, ' ').trim();
    var receivedAt = input.receivedAt instanceof Date ? input.receivedAt : new Date();
    var rules = input.rules || DEFAULT_RULES;

    if (!flat) return { action: 'skip', reason: 'empty', source: app };

    // Cashback is money coming back, not a purchase. Decide that before the
    // promo filters, which would otherwise discard it as marketing.
    var cashback = cashbackAmount(flat);

    if (cashback === null) {
      for (var i = 0; i < NOISE_RULES.length; i++) {
        if (NOISE_RULES[i].re.test(flat)) {
          return { action: 'skip', reason: NOISE_RULES[i].reason, source: app };
        }
      }
    }

    var amount = cashback !== null ? { value: cashback, how: 'cashback' } : pickAmount(flat);
    var direction = cashback !== null ? 'cashback' : pickDirection(flat);
    var hasSpendVerb = /\b(charged|debited|deducted|paid|payment|spent|purchase|transaction|transfer(?:red)?|withdrawn?|fare|fee)\b/i.test(flat);

    if (amount && amount.value === 0) {
      return { action: 'skip', reason: 'zero_amount', source: app };
    }
    if (!amount && !hasSpendVerb) {
      return { action: 'skip', reason: 'no_amount', source: app };
    }

    var merchant = pickMerchant(flat, app);
    var currency = 'SGD';
    var cur = CURRENCY_RE.exec(flat);
    if (cur) currency = cur[1].toUpperCase();

    var category;
    if (direction === 'income') category = 'Income';
    else if (direction === 'refund') category = 'Refund';
    else if (direction === 'cashback') category = 'Cashback';
    else category = categoryFor(merchant, flat, rules);

    var parsed = {
      action: 'log',
      status: amount ? 'OK' : 'NEEDS_REVIEW',
      amount: amount ? amount.value : null,
      currency: currency,
      direction: direction,
      merchant: merchant,
      category: category,
      account: pickAccount(flat),
      source: app,
      time: receivedAt,
      text: flat,
    };
    parsed.key = dedupeKey(parsed);
    return parsed;
  }

  return {
    parse: parse,
    duplicateOf: duplicateOf,
    dedupeKey: dedupeKey,
    categoryFor: categoryFor,
    allCategories: allCategories,
    norm: norm,
    titleCase: titleCase,
    DEFAULT_RULES: DEFAULT_RULES,
  };
})();
