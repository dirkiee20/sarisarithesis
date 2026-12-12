// Which utang is still unpaid: payments go to the oldest credit first, and a
// voided sale cancels its own credit. No server or database needed.
const test = require('node:test');
const assert = require('node:assert/strict');
const { cleanItems, openCredits } = require('../src/services/utang-items');

const day = (n) => new Date(Date.UTC(2026, 11, n)).toISOString();
const credit = (id, amount, n, reference) => ({ id, entry_type: 'credit', amount, occurred_at: day(n), reference });
const payment = (amount, n, extra = {}) => ({ id: `p${n}`, entry_type: 'payment', amount, occurred_at: day(n), ...extra });

test('a payment pays the oldest utang first', () => {
  const open = openCredits([credit('a', 100, 1), credit('b', 50, 3), payment(120, 4)]);
  assert.deepEqual(open.map((c) => [c.entry.id, c.remaining, c.paid_part]), [['b', 30, 20]]);
});

test('a payment made before a later utang still pays the older one', () => {
  const open = openCredits([credit('a', 80, 1), payment(30, 2), credit('b', 40, 5)]);
  assert.deepEqual(open.map((c) => [c.entry.id, c.remaining]), [['a', 50], ['b', 40]]);
});

test('a voided sale cancels its own utang, not the oldest', () => {
  const open = openCredits([
    credit('a', 60, 1, 'TXN-1'),
    credit('b', 25, 2, 'TXN-2'),
    payment(25, 3, { payment_method: 'void', reference: 'TXN-2' }),
  ]);
  assert.deepEqual(open.map((c) => [c.entry.id, c.remaining]), [['a', 60]]);
});

test('nothing is open when everything is paid, even with an overpayment', () => {
  assert.deepEqual(openCredits([credit('a', 10, 1), payment(15, 2)]), []);
});

test('items from a phone are cleaned and capped', () => {
  const items = cleanItems([
    { name: '  Lucky Me Pancit Canton ', quantity: 2, unitPrice: 16 },
    { name: 'Coke 1.5L', quantity: '1', unitPrice: '75.5', subtotal: 75.5, productId: 'not-a-uuid' },
    { name: '', quantity: 1 },
    { name: 'Bad', quantity: 0 },
    null,
  ]);
  assert.deepEqual(items, [
    { productId: null, name: 'Lucky Me Pancit Canton', quantity: 2, unitPrice: 16, subtotal: 32 },
    { productId: null, name: 'Coke 1.5L', quantity: 1, unitPrice: 75.5, subtotal: 75.5 },
  ]);
  assert.equal(cleanItems(Array.from({ length: 150 }, () => ({ name: 'x', quantity: 1 }))).length, 100);
});
