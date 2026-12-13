// Plan prices and VAT, matching the server's tax.service.
// pricing = { vatMode: 'added' | 'included' | 'none', vatRate: 12 }

const round2 = (value) => Math.round((Number(value) || 0) * 100) / 100;

/** What a store pays for a plan price (already times the months). */
export function priceWithVat(planPrice, pricing) {
  const price = round2(planPrice);
  const rate = Number(pricing?.vatRate) || 0;
  if (pricing?.vatMode === 'added') {
    const vat = round2((price * rate) / 100);
    return { net: price, vat, total: round2(price + vat) };
  }
  if (pricing?.vatMode === 'included') {
    const vat = round2((price * rate) / (100 + rate));
    return { net: round2(price - vat), vat, total: price };
  }
  return { net: price, vat: 0, total: price };
}

/** The VAT inside an amount a store paid. */
export function vatInPaid(amount, pricing) {
  const total = round2(amount);
  const rate = Number(pricing?.vatRate) || 0;
  if (!pricing || pricing.vatMode === 'none' || rate <= 0) return { net: total, vat: 0, total };
  const vat = round2((total * rate) / (100 + rate));
  return { net: round2(total - vat), vat, total };
}

/** "₱299/month + 12% VAT", "₱299/month incl. VAT" or "₱299/month". */
export function vatSuffix(pricing) {
  if (pricing?.vatMode === 'added') return ` + ${pricing.vatRate}% VAT`;
  if (pricing?.vatMode === 'included') return ' incl. VAT';
  return '';
}
