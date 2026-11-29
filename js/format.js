/**
 * Small formatting helpers shared by the UI.
 */

/**
 * Format integer cents as a currency string.
 *
 * @param {number} cents
 * @param {string} currency ISO 4217 code
 * @returns {string}
 */
export function formatMoney(cents, currency = 'INR') {
  const value = (Number(cents) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

/**
 * Format a `YYYY-MM-DD` date for display.
 *
 * @param {string} value
 * @returns {string}
 */
export function formatDate(value) {
  if (!value) return '';
  const date = new Date(`${value}T00:00:00`);
  if (Number.isNaN(date.getTime())) return String(value);
  return date.toLocaleDateString(undefined, { day: 'numeric', month: 'short', year: 'numeric' });
}

/**
 * Human readable label for a split method.
 *
 * @param {string} method
 * @returns {string}
 */
export function methodLabel(method) {
  switch (method) {
    case 'exact':
      return 'Exact amounts';
    case 'percentage':
      return 'By percentage';
    case 'shares':
      return 'By shares';
    default:
      return 'Equally';
  }
}
