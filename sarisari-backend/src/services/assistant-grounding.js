/**
 * Keeps the assistant's written answer to the store's own data, whichever AI
 * model wrote it (Claude or ChatGPT).
 *
 * The model is told to answer only from the lookups. This file checks it in
 * code afterwards, because a model can still slip:
 *
 * - An answer given without any lookup may only be a question back to the
 *   user (for example "Which Nena do you mean?") or the "only store data"
 *   line. Anything else, such as general knowledge, is replaced.
 * - Every number in the answer must appear in what the lookups returned or in
 *   the user's own question. Small whole numbers (0 to 12) are allowed for
 *   list numbering and counting. If any other number is not in the data, the
 *   answer is replaced, and the app still shows the lookups' cards, which come
 *   straight from the database.
 */

const ONLY_STORE_DATA =
  "I can only answer questions about your store's data, like sales, stock, utang and expenses.";
const NOT_IN_DATA = "I don't have that in your store's data.";
const SEE_CARDS = "Here is what your store's data shows.";

const NUMBER = /\d[\d,]*(?:\.\d+)?/g;

function numbersIn(text) {
  const out = [];
  for (const raw of String(text || '').match(NUMBER) || []) {
    const n = Number(raw.replace(/,/g, ''));
    if (Number.isFinite(n)) out.push(n);
  }
  return out;
}

const key = (n) => (Math.round(n * 100) / 100).toFixed(2);

/** Every number in the lookups' results, in the forms a reply may use. */
function allowedNumbers(sources) {
  const allowed = new Set();
  for (const source of sources) {
    for (const n of numbersIn(source)) {
      allowed.add(key(n));
      allowed.add(key(Math.round(n)));
      allowed.add(key(Math.abs(n)));
    }
  }
  for (let i = 0; i <= 12; i++) allowed.add(key(i));
  return allowed;
}

// Clock times ("3:45 PM") are converted from the data's own time zone, so
// their digits don't match the stored timestamps. They aren't amounts, so
// they are left out of the check.
const CLOCK_TIME = /\b\d{1,2}:\d{2}(?::\d{2})?\s*(?:[ap]\.?\s?m\.?)?/gi;

/** Numbers in `answer` that the data doesn't back. */
function unbackedNumbers(answer, sources) {
  const allowed = allowedNumbers(sources);
  return numbersIn(String(answer || '').replace(CLOCK_TIME, ' ')).filter((n) => !allowed.has(key(n)));
}

function isQuestionBack(answer) {
  return /\?\s*$/.test(String(answer || '').trim());
}

/**
 * Returns { answer, replaced, reason }.
 * question: the user's question; toolOutputs: the JSON text each lookup
 * returned; hasCards: whether the app will show cards with the answer;
 * context: today's date and the earlier turns of the chat.
 */
function checkAnswer({ answer, question, toolOutputs = [], hasCards = false, context = [] }) {
  const text = String(answer || '').trim();
  // context: today's date and the earlier turns of this chat.
  const sources = [question, ...context, ...toolOutputs];

  if (!toolOutputs.length) {
    if (text.includes(ONLY_STORE_DATA) || text.includes(NOT_IN_DATA)) {
      return { answer: text, replaced: false };
    }
    if (isQuestionBack(text) && unbackedNumbers(text, [question]).length === 0) {
      return { answer: text, replaced: false };
    }
    return { answer: ONLY_STORE_DATA, replaced: true, reason: 'no_lookup' };
  }

  const unbacked = unbackedNumbers(text, sources);
  if (unbacked.length) {
    return {
      answer: hasCards ? SEE_CARDS : NOT_IN_DATA,
      replaced: true,
      reason: 'unbacked_numbers',
      unbacked,
    };
  }
  return { answer: text || NOT_IN_DATA, replaced: !text };
}

module.exports = { checkAnswer, unbackedNumbers, ONLY_STORE_DATA, NOT_IN_DATA, SEE_CARDS };
