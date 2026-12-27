/** Copy-trading settings and helpers.
 *  Default amount per trade: $30 · minimum $5 · no maximum. */
export const COPY_DEFAULT_USD = 30;
export const COPY_MIN_USD = 5;
export const COPY_MAX_USD = Infinity; // no maximum

export function validateCopyAmount(usd: number): string | null {
  if (!Number.isFinite(usd)) return 'invalid_amount';
  if (usd < COPY_MIN_USD) return 'below_minimum';
  return null; // no maximum
}
