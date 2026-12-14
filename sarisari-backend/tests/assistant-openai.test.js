// The assistant's ChatGPT path, against a stand-in for OpenAI's Chat
// Completions endpoint that, like the real one for reasoning models, refuses
// function tools unless reasoning_effort is 'none'.
const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const { startServer, client, registerStore, adminToken, setPlan, login } = require('./helpers');

let fake, fakeBase, server, api, owner;
const requests = [];

test.before(async () => {
  fake = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', () => {
      const body = JSON.parse(raw || '{}');
      requests.push(body);
      res.setHeader('Content-Type', 'application/json');
      if (body.tools?.length && body.reasoning_effort !== 'none') {
        res.statusCode = 400;
        return res.end(JSON.stringify({ error: { message: 'Function tools with reasoning_effort are not supported.' } }));
      }
      // First turn: look up today's sales. Second turn: answer from it.
      const looked = body.messages.some((m) => m.role === 'tool');
      const message = looked
        ? { role: 'assistant', content: 'Walang benta pa ngayon.' }
        : {
            role: 'assistant',
            content: null,
            tool_calls: [{
              id: 'call_1',
              type: 'function',
              function: { name: 'get_sales_summary', arguments: JSON.stringify({ period: 'today' }) },
            }],
          };
      res.end(JSON.stringify({ model: body.model, choices: [{ message }] }));
    });
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  fakeBase = `http://127.0.0.1:${fake.address().port}`;

  server = await startServer({
    ASSISTANT_PROVIDER: 'openai',
    OPENAI_API_KEY: 'test-key',
    OPENAI_BASE_URL: fakeBase,
    ASSISTANT_OPENAI_MODEL: 'test-reasoning-model',
  });
  api = client(server.base);
  const admin = await adminToken(api);
  owner = await registerStore(api, 'Assistant OpenAI');
  await setPlan(api, admin, owner.tenantId, 'pro');
  owner.token = (await login(api, owner.email, owner.password)).data.accessToken;
});

test.after(async () => {
  await server?.stop?.();
  await new Promise((resolve) => fake.close(resolve));
});

test('ChatGPT answers a store question with tools and reasoning_effort none', async () => {
  const res = await api('POST', '/api/assistant/ask', {
    token: owner.token,
    body: { question: 'How much did we sell today?' },
  });
  assert.equal(res.status, 200, JSON.stringify(res.data));
  assert.equal(res.data.answer, 'Walang benta pa ngayon.');
  assert.equal(requests.length, 2);
  for (const sent of requests) {
    assert.ok(sent.tools.length > 0);
    assert.equal(sent.reasoning_effort, 'none');
    assert.equal(sent.model, 'test-reasoning-model');
  }
});
