// The store assistant: the rule-based answers go first, and OpenAI
// (ChatGPT) is only the backup, limited to the store's data. OpenAI is replaced by a local stand-in for its Responses API,
// so these tests check what the server sends and how it reads the reply
// without calling a real AI service.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const crypto = require('node:crypto');
const { startServer, client, unique, registerStore, adminToken, setPlan, login } = require('./helpers');

let mock, requests, replies;
let server, api, owner;

const ask = (question) => api('POST', '/api/assistant/ask', { token: owner.token, body: { question } });

// The real error OpenAI gave on Dec 15 for function tools on /chat/completions.
const REJECTED = {
  status: 400,
  body: {
    error: {
      message: "Function tools with reasoning_effort are not supported for gpt-6.2-sol in /v1/chat/completions. To use function tools, use /v1/responses or set reasoning_effort to 'none'.",
      type: 'invalid_request_error',
    },
  },
};

test.before(async () => {
  mock = http.createServer((req, res) => {
    let body = '';
    req.on('data', (c) => (body += c));
    req.on('end', () => {
      requests.push({ path: req.url, auth: req.headers.authorization, body: JSON.parse(body || '{}') });
      const next = replies.shift() || REJECTED;
      res.writeHead(next.status || 200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(next.body));
    });
  });
  await new Promise((resolve) => mock.listen(0, '127.0.0.1', resolve));

  server = await startServer({
    OPENAI_API_KEY: 'test-key',
    OPENAI_BASE_URL: `http://127.0.0.1:${mock.address().port}/v1`,
    ASSISTANT_OPENAI_MODEL: 'gpt-test',
  });
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, 'OpenAI assistant');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;

  const email = `cashier-${unique()}@test.local`;
  const invited = await api('POST', '/api/users/invite', {
    token: owner.token,
    body: { email, fullName: 'Cashier Lea', password: 'secret123', role: 'cashier' },
  });
  assert.equal(invited.status, 201);
  const cashier = (await login(api, email, 'secret123')).data.accessToken;
  const seller = await require('./helpers').startSelling(api, cashier);

  const maria = crypto.randomUUID();
  const nena = crypto.randomUUID();
  const items = [
    { kind: 'customer', id: maria, name: 'Maria Santos', creditLimit: 100 },
    { kind: 'customer', id: nena, name: 'Aling Nena Cruz', creditLimit: 500 },
    { kind: 'creditEntry', id: crypto.randomUUID(), customerId: maria, type: 'credit', ...seller, amount: 150, reference: 'TXN-M-1' },
    { kind: 'creditEntry', id: crypto.randomUUID(), customerId: nena, type: 'credit', ...seller, amount: 80, reference: 'TXN-N-1' },
    { kind: 'creditEntry', id: crypto.randomUUID(), customerId: nena, type: 'payment', amount: 20, paymentMethod: 'cash' },
  ];
  const pushed = await api('POST', '/api/live/push', { token: cashier, body: { items } });
  assert.equal(pushed.status, 200);
  for (const r of pushed.data.results) assert.equal(r.ok, true, JSON.stringify(r));
});
test.after(() => {
  server.stop();
  mock.close();
});
test.beforeEach(() => {
  requests = [];
  replies = [];
});

test('status says the assistant runs on OpenAI and which model', async () => {
  const res = await api('GET', '/api/assistant/status', { token: owner.token });
  assert.equal(res.status, 200);
  assert.equal(res.data.configured, true);
  assert.equal(res.data.provider, 'openai');
  assert.equal(res.data.model, 'gpt-test');
});

test('rules answer first: "Who owes the most utang?" is answered from the data without OpenAI', async () => {
  const res = await ask('Who owes the most utang?');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.provider, 'rules');
  assert.equal(res.data.model, null);
  assert.equal(res.data.answer, 'Maria Santos owes the most utang: ₱150.00. 2 customers owe ₱210.00 in total. 1 is over their limit.');
  assert.equal(res.data.cards[0].type, 'customer_list');
  assert.equal(res.data.cards[0].rows.length, 2);
  assert.equal(requests.length, 0);
});

test('rules answer first: a named customer\'s utang, in Filipino', async () => {
  const res = await ask('Magkano utang ni Nena?');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.provider, 'rules');
  assert.match(res.data.answer, /^Aling Nena Cruz owes ₱60\.00\. Their last payment was ₱20\.00 on \d{4}-\d{2}-\d{2}\.$/);
  assert.equal(res.data.cards[0].type, 'customer_utang');
  assert.equal(res.data.cards[0].balance, 60);
  assert.equal(requests.length, 0);
});

test('OpenAI is the backup: a question the rules can\'t answer goes to the Responses API with the store\'s tools', async () => {
  replies = [
    {
      body: {
        model: 'gpt-test-2026',
        output: [
          { id: 'rs_1', type: 'reasoning', summary: [], encrypted_content: 'secret-reasoning' },
          { id: 'fc_1', type: 'function_call', call_id: 'call_1', name: 'find_customers', arguments: '{"name":"nena"}' },
        ],
      },
    },
    {
      body: {
        model: 'gpt-test-2026',
        output: [{ id: 'msg_1', type: 'message', role: 'assistant', content: [{ type: 'output_text', text: 'Aling Nena Cruz owes ₱60.00.' }] }],
      },
    },
  ];
  const res = await ask('What did Nena take on utang?');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.answer, 'Aling Nena Cruz owes ₱60.00.');
  assert.equal(res.data.provider, 'openai');
  assert.equal(res.data.model, 'gpt-test-2026');
  assert.deepEqual(res.data.tools, ['find_customers']);

  assert.equal(requests.length, 2);
  const [first, second] = requests;
  assert.equal(first.path, '/v1/responses');
  assert.equal(first.auth, 'Bearer test-key');
  assert.equal(first.body.model, 'gpt-test');
  assert.equal(first.body.store, false);
  assert.deepEqual(first.body.include, ['reasoning.encrypted_content']);
  assert.match(first.body.instructions, /Answer only from what the tools return/);
  assert.equal(first.body.reasoning_effort, undefined);
  const tool = first.body.tools.find((t) => t.name === 'find_customers');
  assert.equal(tool.type, 'function');
  assert.equal(tool.parameters.type, 'object');
  assert.deepEqual(first.body.input.at(-1), { role: 'user', content: 'What did Nena take on utang?' });

  // The model's reasoning and call go back with the tool's result.
  const input = second.body.input;
  assert.ok(input.some((i) => i.type === 'reasoning' && i.encrypted_content === 'secret-reasoning'));
  assert.ok(input.some((i) => i.type === 'function_call' && i.call_id === 'call_1'));
  const result = input.find((i) => i.type === 'function_call_output');
  assert.equal(result.call_id, 'call_1');
  assert.equal(JSON.parse(result.output).matches[0].name, 'Aling Nena Cruz');
});

test('OpenAI answers only from store data: a general-knowledge answer is replaced', async () => {
  replies = [{
    body: { model: 'gpt-test', output: [{ type: 'message', content: [{ type: 'output_text', text: 'The capital of the Philippines is Manila, with 1.8 million people.' }] }] },
  }];
  const res = await ask('What is the capital of the Philippines?');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.provider, 'openai');
  assert.equal(res.data.answer, "I can only answer questions about your store's data, like sales, stock, utang and expenses.");
});

test('OpenAI answers only from store data: a number the data doesn\'t have is replaced', async () => {
  replies = [
    { body: { model: 'gpt-test', output: [{ type: 'function_call', call_id: 'c1', name: 'list_customers_owing', arguments: '{"sort":"longest_unpaid"}' }] } },
    { body: { model: 'gpt-test', output: [{ type: 'message', content: [{ type: 'output_text', text: 'Maria Santos owes ₱999.00 and has not paid in 45 days.' }] }] } },
  ];
  const res = await ask('Who has not paid their utang for the longest time?');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.provider, 'openai');
  assert.equal(res.data.answer, "Here is what your store's data shows.");
  assert.equal(res.data.cards[0].type, 'customer_list');
});

test('when OpenAI fails, an utang question it was asked still gets the balance from the data', async () => {
  replies = [REJECTED];
  const res = await ask('What did Nena take on utang?');
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.provider, 'rules');
  assert.match(res.data.answer, /^Aling Nena Cruz owes ₱60\.00\./);
  assert.equal(requests.length, 1);
});

test('when OpenAI fails, other questions still say the assistant is unavailable', async () => {
  replies = [REJECTED];
  const res = await ask('What were my sales last week?');
  assert.equal(res.status, 502);
});
