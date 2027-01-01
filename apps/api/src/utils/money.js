export function ensureMinor(value, field = 'amount') {
  if (!Number.isInteger(value) || value < 0) {
    const err = new Error(`${field} must be a non-negative integer in minor units`);
    err.status = 422;
    throw err;
  }
  return value;
}

export function computeOrderTotals(items, taxRateBps) {
  const subtotalMinor = items.reduce((sum, item) => sum + item.priceMinor * item.quantity, 0);
  const taxMinor = Math.round((subtotalMinor * taxRateBps) / 10000);
  return { subtotalMinor, taxMinor, totalMinor: subtotalMinor + taxMinor };
}

export function paymentStatusFor(totalMinor, paidMinor) {
  if (paidMinor <= 0) return 'unpaid';
  if (paidMinor >= totalMinor) return 'paid';
  return 'partial';
}
