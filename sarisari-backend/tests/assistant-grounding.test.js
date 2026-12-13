// The assistant answers only from the store's own data, whichever AI model
// writes the answer. These tests use the scripted model (NODE_ENV=test only)
// to play a model that slips, and check what the app receives.
const test = require('node:test');
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');
const { checkAnswer, ONLY_STORE_DATA, NOT_IN_DATA, SEE_CARDS } = require('../src/services/assistant-grounding');

let seller;
let server, api, owner, customerId;

const ask = (calls, answer, asked) =>
  api('POST', '/api/assistant/ask', {
    token: owner.token,
    body: { question: JSON.stringify({ calls, answer, asked }) },
  });

test.before(async () => {
  server = await startServer({ ASSISTANT_PROVIDER: 'scripted' });
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, `Grounding ${unique()}`);
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;

  seller = await require('./helpers').startSelling(api, owner.token);
  customerId = crypto.randomUUID();
  const res = await api('POST', '/api/live/push', {
    token: owner.token,
    body: {
      items: [
        { kind: 'customer', id: customerId, name: 'Aling Nena Cruz', creditLimit: 500 },
        { kind: 'creditEntry', id: crypto.randomUUID(), customerId, type: 'credit', ...seller, amount: 120, reference: 'TXN-G-1', occurredAt: new Date().toISOString() },
      ],
    },
  });
  assert.equal(res.status, 200);
});
test.after(() => server.stop());

const utangCall = () => [{ tool: 'get_customer_utang', input: { customer_id: customerId } }];

test('a general-knowledge question gets the store-data-only line', async () => {
  const res = await ask([], 'The capital of France is Paris.', "What's the capital of France?");
  assert.equal(res.status, 200);
  assert.equal(res.data.answer, ONLY_STORE_DATA);
  assert.deepEqual(res.data.cards, []);
});

test('an answer with no lookup cannot state a number', async () => {
  const res = await ask([], 'Nena owes ₱300.', 'How much does Nena owe?');
  assert.equal(res.data.answer, ONLY_STORE_DATA);
});

test('a made-up amount is replaced, and the card from the data stays', async () => {
  const res = await ask(utangCall(), 'Aling Nena Cruz owes ₱999.', 'How much does Nena owe?');
  assert.equal(res.data.answer, SEE_CARDS);
  assert.equal(res.data.cards[0].type, 'customer_utang');
  assert.equal(res.data.cards[0].balance, 120);
});

test('an amount the lookup returned passes unchanged', async () => {
  const answer = 'Aling Nena Cruz owes ₱120.00, and her limit is ₱500.';
  const res = await ask(utangCall(), answer, 'Magkano utang ni Nena?');
  assert.equal(res.data.answer, answer);
});

test('a question back to the user, with no lookup, passes', async () => {
  const res = await ask([], 'Which customer do you mean?', 'How much does she owe?');
  assert.equal(res.data.answer, 'Which customer do you mean?');
});

test('the not-in-data line passes', async () => {
  const res = await ask(utangCall(), NOT_IN_DATA, 'What is Nena\'s birthday?');
  assert.equal(res.data.answer, NOT_IN_DATA);
});

test('the check: numbers, clock times and totals', () => {
  const data = [JSON.stringify({ balance: 1234.5, items: [{ qty: 5, subtotal: 80 }], at: '2026-12-10T07:45:00Z' })];
  const ok = (answer) => !checkAnswer({ answer, question: 'q', toolOutputs: data }).replaced;
  assert.ok(ok('She owes ₱1,234.50 for 5 items, ₱80 in all.'));
  assert.ok(ok('She owes about ₱1,235.'), 'a rounded amount from the data is fine');
  assert.ok(ok('Her last utang was on December 10, 2026 at 3:45 PM.'));
  assert.ok(!ok('She owes ₱1,500.'));
  assert.ok(!ok('Sales went up 23%.'));
  // No lookup and no data: only a question back or the fixed lines.
  assert.equal(checkAnswer({ answer: 'Hello! How can I help?', question: 'hi' }).replaced, false);
  assert.equal(checkAnswer({ answer: 'Sure, here is a poem.', question: 'write a poem' }).answer, ONLY_STORE_DATA);
  assert.equal(checkAnswer({ answer: 'Ask me about 99 bottles?', question: 'q' }).answer, ONLY_STORE_DATA);
  assert.equal(checkAnswer({ answer: 'She owes ₱7,000.', question: 'q', toolOutputs: data }).answer, NOT_IN_DATA);
});
