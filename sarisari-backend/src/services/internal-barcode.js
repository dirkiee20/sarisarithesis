const { randomInt } = require('node:crypto');

// Restricted circulation EAN-13. The tenant's unique index arbitrates concurrent inserts.
module.exports = function internalBarcode() {
  const digits = '2' + String(randomInt(100000000000)).padStart(11, '0');
  const sum = [...digits].reduce((n, d, i) => n + Number(d) * (i % 2 ? 3 : 1), 0);
  return digits + ((10 - sum % 10) % 10);
};
