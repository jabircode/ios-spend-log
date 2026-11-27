// Sample notification texts used to pin the parser's behaviour.
// These are synthetic composites of common Singapore bank / wallet phrasings,
// NOT captured from a real device. Replace them with real screenshots once the
// first few live notifications land (see SETUP.md → Tuning).
//
// Each `expect` block states exactly what the parser must produce:
//   skip: '<reason>'  -> notification is not an expense event
//   status/amount/direction/merchant/category -> ledger row

export const fixtures = [
  {
    name: 'dbs-card / balance trap',
    app: 'DBS',
    text: 'DBS: Your card ending 1234 was charged SGD 12.40 at KOPITIAM on 27 Nov 2026. Available balance: SGD 1,234.56.',
    expect: { status: 'OK', amount: 12.4, direction: 'spend', merchant: 'Kopitiam', category: 'Food & Drink' },
  },
  {
    name: 'dbs paynow / transfer out',
    app: 'DBS',
    text: 'You have transferred S$50.00 to TAN AH KOW via PayNow. Ref No. 1234567890.',
    expect: { status: 'OK', amount: 50, direction: 'spend', merchant: 'Tan Ah Kow', category: 'Transfers' },
  },
  {
    name: 'ocbc card / transaction of',
    app: 'OCBC',
    text: 'OCBC: A transaction of S$8.90 was made with your OCBC card ending 5678 at STARBUCKS COFFEE SINGAPORE.',
    expect: { status: 'OK', amount: 8.9, direction: 'spend', merchant: 'Starbucks Coffee Singapore', category: 'Food & Drink' },
  },
  {
    name: 'uob card / debited to merchant',
    app: 'UOB',
    text: 'UOB: Payment of SGD 25.00 to GRAB*TRANSPORT has been debited from your account ending 9012.',
    expect: { status: 'OK', amount: 25, direction: 'spend', merchant: 'Grab*Transport', category: 'Transport' },
  },
  {
    name: 'refund is not spending',
    app: 'DBS',
    text: 'A refund of S$12.40 from KOPITIAM has been credited back to your card ending 1234.',
    expect: { status: 'OK', amount: 12.4, direction: 'refund', merchant: 'Kopitiam', category: 'Refund' },
  },
  {
    name: 'incoming paynow is income',
    app: 'DBS',
    text: 'You received S$200.00 from ALICE TAN via PayNow.',
    expect: { status: 'OK', amount: 200, direction: 'income', merchant: 'Alice Tan', category: 'Income' },
  },
  {
    name: 'salary credit',
    app: 'OCBC',
    text: 'Salary credited: SGD 3,000.00 from ACME PTE LTD.',
    expect: { status: 'OK', amount: 3000, direction: 'income', merchant: 'Acme Pte Ltd', category: 'Income' },
  },
  {
    name: 'grabpay / other balance trap',
    app: 'Grab',
    text: 'GrabPay: You paid S$7.50 to GRAB*FOOD. Your GrabPay balance is S$3.20.',
    expect: { status: 'OK', amount: 7.5, direction: 'spend', merchant: 'Grab*Food', category: 'Food & Drink' },
  },
  {
    name: 'thousands separator + polite footer',
    app: 'DBS',
    text: 'Charged S$1,299.00 at COURTS SINGAPORE. Thank you for shopping with us.',
    expect: { status: 'OK', amount: 1299, direction: 'spend', merchant: 'Courts Singapore', category: 'Shopping' },
  },
  {
    name: 'labelled amount without currency',
    app: 'DBS',
    text: 'Transaction amount: 45.90 at NTUC FAIRPRICE.',
    expect: { status: 'OK', amount: 45.9, direction: 'spend', merchant: 'NTUC Fairprice', category: 'Groceries' },
  },
  {
    name: 'lowercase merchant gets title-cased',
    app: 'DBS',
    text: 'you spent sgd 5.00 at ya kun kaya toast',
    expect: { status: 'OK', amount: 5, direction: 'spend', merchant: 'Ya Kun Kaya Toast', category: 'Food & Drink' },
  },
  {
    name: 'simplygo fare / no merchant in text',
    app: 'SimplyGo',
    text: 'SimplyGo: Your trip fare of S$1.23 has been deducted for Bus 197.',
    expect: { status: 'OK', amount: 1.23, direction: 'spend', merchant: 'SimplyGo', category: 'Transport' },
  },
  {
    name: 'annual fee',
    app: 'DBS',
    text: 'An annual fee of S$192.00 has been charged to your card ending 4321.',
    expect: { status: 'OK', amount: 192, direction: 'spend', merchant: 'DBS', category: 'Fees & Charges' },
  },
  {
    name: 'multiline notification body',
    app: 'DBS',
    text: 'DBS\nCard ending 1234\nS$3.20 at KOPITIAM\nBalance S$99.00',
    expect: { status: 'OK', amount: 3.2, direction: 'spend', merchant: 'Kopitiam', category: 'Food & Drink' },
  },
  {
    name: 'OTP must never be logged',
    app: 'DBS',
    text: 'Your one-time password is 483920. Do not share it with anyone, including DBS staff.',
    expect: { skip: 'otp' },
  },
  {
    name: 'promo must never be logged',
    app: 'DBS',
    text: 'Get up to 5% cashback when you spend with your DBS card this weekend! Apply now.',
    expect: { skip: 'promo' },
  },
  {
    name: 'statement notice must never be logged',
    app: 'OCBC',
    text: 'Your e-Statement for November 2026 is ready. View it in the OCBC app.',
    expect: { skip: 'statement' },
  },
  {
    name: 'balance-only notification',
    app: 'DBS',
    text: 'Your available balance is S$1,234.56.',
    expect: { skip: 'no_amount' },
  },
  {
    name: 'zero-dollar card verification hold',
    app: 'DBS',
    text: 'DBS: S$0.00 was charged to your card ending 9999 for card verification.',
    expect: { skip: 'zero_amount' },
  },
  {
    name: 'spend wording but no amount -> review, not a guess',
    app: 'DBS',
    text: 'Your card ending 1234 was charged at KOPITIAM. Log in to view details.',
    expect: { status: 'NEEDS_REVIEW', amount: null, direction: 'spend' },
  },
  {
    name: 'cashback is its own direction, not income or spending',
    app: 'MariBank',
    text: 'Your cashback is on its way!\r\nYay, you will receive cashback of SGD 0.26 when your Mari Credit Card transaction is confirmed within a few days. Continue spending to earn 1.5% Unlimited Cashback on local card spend!',
    expect: { status: 'OK', amount: 0.26, direction: 'cashback', merchant: 'MariBank', category: 'Cashback' },
  },
  {
    name: 'wallet alert with a bare dollar sign',
    app: 'Wallet',
    text: 'MariBank\r\n$17.00',
    expect: { status: 'OK', amount: 17, direction: 'spend', merchant: 'Wallet', category: null },
  },
  {
    name: 'a real purchase that merely mentions cashback stays a purchase',
    app: 'MariBank',
    text: 'You paid S$4.50 at KOPITIAM. Cashback will be credited at the end of the month.',
    expect: { status: 'OK', amount: 4.5, direction: 'spend', merchant: 'Kopitiam', category: 'Food & Drink' },
  },
  {
    name: 'credited cashback',
    app: 'MariBank',
    text: 'You have received cashback of S$0.50 from MariBank.',
    expect: { status: 'OK', amount: 0.5, direction: 'cashback', merchant: 'MariBank', category: 'Cashback' },
  },
  {
    name: 'save-$5-off marketing',
    app: 'MariBank',
    text: 'Save $5 off your next order with your MariBank card.',
    expect: { skip: 'promo' },
  },
];

// Duplicate detection: same payment reported by two apps, and Shortcuts firing twice.
// `t` values are minutes relative to the candidate's time.
export const dedupeCases = [
  {
    name: 'same app, same minute -> exact',
    candidate: { key: 'k1', amount: 12.4, direction: 'spend', source: 'DBS', t: 0 },
    existing: [{ key: 'k1', amount: 12.4, direction: 'spend', source: 'DBS', t: 0, status: 'OK' }],
    expect: 'exact',
  },
  {
    name: 'wallet + bank both report -> soft',
    candidate: { key: 'k2', amount: 7.5, direction: 'spend', source: 'Grab', t: 0 },
    existing: [{ key: 'k3', amount: 7.5, direction: 'spend', source: 'DBS', t: -0.66, status: 'OK' }],
    expect: 'soft',
  },
  {
    name: 'same amount, 20 minutes apart -> distinct',
    candidate: { key: 'k4', amount: 4.5, direction: 'spend', source: 'PayLah', t: 0 },
    existing: [{ key: 'k5', amount: 4.5, direction: 'spend', source: 'DBS', t: -20, status: 'OK' }],
    expect: null,
  },
  {
    name: 'different amount -> distinct',
    candidate: { key: 'k6', amount: 4.5, direction: 'spend', source: 'DBS', t: 0 },
    existing: [{ key: 'k7', amount: 6.5, direction: 'spend', source: 'DBS', t: 0, status: 'OK' }],
    expect: null,
  },
  {
    name: 'refund + spend of same amount -> distinct',
    candidate: { key: 'k8', amount: 12.4, direction: 'refund', source: 'DBS', t: 0 },
    existing: [{ key: 'k9', amount: 12.4, direction: 'spend', source: 'DBS', t: -1, status: 'OK' }],
    expect: null,
  },
  {
    name: 'same app, same amount, 2 minutes apart -> distinct',
    candidate: { key: 'k12', amount: 1.23, direction: 'spend', source: 'SimplyGo', t: 0 },
    existing: [{ key: 'k13', amount: 1.23, direction: 'spend', source: 'SimplyGo', t: -2, status: 'OK' }],
    expect: null,
  },
  {
    name: 'ignored rows do not block a real payment',
    candidate: { key: 'k10', amount: 3.2, direction: 'spend', source: 'DBS', t: 0 },
    existing: [{ key: 'k11', amount: 3.2, direction: 'spend', source: 'DBS', t: -1, status: 'IGNORED' }],
    expect: null,
  },
];
