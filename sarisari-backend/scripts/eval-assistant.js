#!/usr/bin/env node
/*
 * Asks the store assistant a fixed set of questions against a running
 * server and checks that it looked up the right data. The server uses its
 * real AI key, so each run costs a little.
 *
 *   ASSISTANT_EVAL_URL=http://localhost:4000/api \
 *   ASSISTANT_EVAL_TOKEN=<a signed-in user's access token> \
 *   ASSISTANT_EVAL_ROLE=owner \
 *   ASSISTANT_EVAL_CUSTOMER="Nena Cruz" ASSISTANT_EVAL_PRODUCT="Coke" \
 *   npm run eval:assistant
 *
 * A check passes when the expected lookups were called and the expected card
 * or action came back. For utang and sales, the card's peso amount must also
 * appear in the written answer, so the wording agrees with the data.
 */
const fs = require('fs');
const path = require('path');

const base = (process.env.ASSISTANT_EVAL_URL || 'http://localhost:4000/api').replace(/\/$/, '');
const token = process.env.ASSISTANT_EVAL_TOKEN;
const customer = process.env.ASSISTANT_EVAL_CUSTOMER || '';
const product = process.env.ASSISTANT_EVAL_PRODUCT || '';
const role = process.env.ASSISTANT_EVAL_ROLE || 'owner';

if (!token) {
  console.error("Set ASSISTANT_EVAL_TOKEN to a signed-in user's access token.");
  process.exit(2);
}

const cases = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'eval', 'assistant-questions.json'), 'utf8'));

function amountsIn(text) {
  return new Set((String(text).match(/\d[\d,]*(?:\.\d+)?/g) || []).map((n) => Number(n.replace(/,/g, ''))));
}

async function ask(question) {
  const res = await fetch(`${base}/assistant/ask`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify({ question }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${res.status} ${body.error || ''}`.trim());
  return body;
}

(async () => {
  let passed = 0;
  let run = 0;
  for (const c of cases) {
    if (c.roles && !c.roles.includes(role)) continue;
    if (c.question.includes('{customer}') && !customer) continue;
    if (c.question.includes('{product}') && !product) continue;
    const question = c.question.replace('{customer}', customer).replace('{product}', product);
    run += 1;
    const problems = [];
    try {
      const r = await ask(question);
      const used = (r.tools || []).map((t) => (typeof t === 'string' ? t : t.name));
      for (const t of c.tools) if (!used.includes(t)) problems.push(`did not call ${t}`);
      const card = c.card && (r.cards || []).find((k) => k.type === c.card);
      if (c.card && !card) problems.push(`no ${c.card} card`);
      if (c.action && !(r.actions || []).some((a) => a.type === c.action)) problems.push(`no ${c.action} action`);
      if (c.noCards && (r.cards || []).length) problems.push('showed store data for an unrelated question');
      if (card && c.answerHas && card[c.answerHas] != null) {
        const want = Number(card[c.answerHas]);
        const said = amountsIn(r.answer);
        if (!said.has(Number(want.toFixed(2))) && !said.has(Math.round(want))) {
          problems.push(`answer does not state the ${c.answerHas} ${want}`);
        }
      }
      console.log(`${problems.length ? 'FAIL' : 'ok  '}  ${question}`);
      if (problems.length) console.log(`      ${problems.join('; ')}\n      answer: ${String(r.answer).slice(0, 200)}`);
    } catch (err) {
      problems.push(err.message);
      console.log(`FAIL  ${question}\n      ${err.message}`);
    }
    if (!problems.length) passed += 1;
  }
  console.log(`\n${passed}/${run} passed`);
  process.exit(passed === run ? 0 : 1);
})();
