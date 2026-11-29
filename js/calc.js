/**
 * Pure money-splitting and settlement math for SplitAny.
 *
 * Money is converted to integer cents before any arithmetic happens so that
 * totals never drift because of floating point rounding.
 */

/** Split methods supported by the app. */
export const SPLIT_METHODS = Object.freeze(['equal', 'exact', 'percentage', 'shares']);

/** Percentage values are stored with 4 decimal places of precision. */
const PERCENT_UNITS = 10000;

/** Share counts are stored with 4 decimal places of precision. */
const SHARE_UNITS = 10000;

/**
 * Parse a decimal string (or number) into integer cents.
 * Accepts `12`, `12.34`, `12,34`, `1.005` and negative values.
 *
 * @param {string | number} value
 * @returns {number} integer cents, or NaN when the value is not a number
 */
export function toCents(value) {
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) return NaN;
    const text = String(value);
    if (!/[eE]/.test(text)) return parseDecimal(text);
    return Math.round(value * 100);
  }
  return parseDecimal(String(value ?? '').trim());
}

/**
 * Convert integer cents back into a currency-unit number.
 *
 * @param {number} cents
 * @returns {number}
 */
export function fromCents(cents) {
  return (Number(cents) || 0) / 100;
}

/**
 * @param {string} text
 * @returns {number}
 */
function parseDecimal(text) {
  if (!text) return NaN;
  const match = text.match(/^([+-]?)(\d*)(?:[.,](\d*))?$/);
  if (!match) return NaN;
  const sign = match[1] === '-' ? -1 : 1;
  const whole = match[2] || '0';
  const fraction = match[3] || '';
  if (!match[2] && !fraction) return NaN;
  const padded = `${fraction}000`.slice(0, 3);
  let cents = Number(whole) * 100 + Number(padded.slice(0, 2));
  if (Number(padded[2]) >= 5) cents += 1;
  return sign * cents;
}

/**
 * Split an amount equally, giving the leftover cents to the first people.
 *
 * @param {number} amountCents
 * @param {string[]} ids
 * @returns {Record<string, number>}
 */
export function splitEqually(amountCents, ids) {
  const shares = {};
  if (!ids.length) return shares;
  const base = Math.floor(amountCents / ids.length);
  let remainder = amountCents - base * ids.length;
  for (const id of ids) {
    shares[id] = base + (remainder > 0 ? 1 : 0);
    if (remainder > 0) remainder -= 1;
  }
  return shares;
}

/**
 * Distribute `totalCents` proportionally to `units`, using the largest
 * remainder method so the parts always add back up to the exact total.
 *
 * @param {number} totalCents
 * @param {{ id: string, units: number }[]} entries
 * @param {number} totalUnits
 * @returns {Record<string, number>}
 */
function allocate(totalCents, entries, totalUnits) {
  const shares = {};
  const remainders = [];
  let assigned = 0;

  for (const entry of entries) {
    const product = totalCents * entry.units;
    const cents = Math.floor(product / totalUnits);
    shares[entry.id] = cents;
    assigned += cents;
    remainders.push({ id: entry.id, remainder: product % totalUnits });
  }

  let leftover = totalCents - assigned;
  remainders.sort((a, b) => b.remainder - a.remainder || a.id.localeCompare(b.id));
  for (let i = 0; leftover > 0; i = (i + 1) % remainders.length, leftover -= 1) {
    shares[remainders[i].id] += 1;
  }
  return shares;
}

/**
 * Work out how much each person owes for a single expense.
 *
 * @param {{ amount: number, method?: string, splits?: Record<string, number> }} expense
 * @param {string[]} participantIds people the expense is split between
 * @returns {{ ok: true, shares: Record<string, number> } | { ok: false, error: string }}
 */
export function splitExpense(expense, participantIds = []) {
  const ids = [...new Set(participantIds)];
  if (!ids.length) {
    return { ok: false, error: 'Select at least one person to split between.' };
  }

  const amount = toCents(expense.amount);
  if (!Number.isFinite(amount) || amount < 0) {
    return { ok: false, error: 'Enter a valid amount.' };
  }

  const method = expense.method || 'equal';
  const rawSplits = expense.splits ?? {};

  if (method === 'equal') {
    return { ok: true, shares: splitEqually(amount, ids) };
  }

  if (method === 'exact') {
    const shares = {};
    let total = 0;
    for (const id of ids) {
      const value = toCents(rawSplits[id] ?? 0);
      if (!Number.isFinite(value) || value < 0) {
        return { ok: false, error: 'Every exact amount must be zero or greater.' };
      }
      shares[id] = value;
      total += value;
    }
    if (total !== amount) {
      return {
        ok: false,
        error: `Exact amounts add up to ${fromCents(total).toFixed(2)} but the expense is ${fromCents(amount).toFixed(2)}.`,
      };
    }
    return { ok: true, shares };
  }

  if (method === 'percentage') {
    const units = {};
    let totalUnits = 0;
    for (const id of ids) {
      const raw = Number(rawSplits[id] ?? 0);
      if (!Number.isFinite(raw) || raw < 0) {
        return { ok: false, error: 'Every percentage must be zero or greater.' };
      }
      const value = Math.round(raw * PERCENT_UNITS);
      units[id] = value;
      totalUnits += value;
    }
    if (totalUnits !== 100 * PERCENT_UNITS) {
      return {
        ok: false,
        error: `Percentages add up to ${(totalUnits / PERCENT_UNITS).toFixed(2)}% but they must total 100%.`,
      };
    }
    return {
      ok: true,
      shares: allocate(amount, ids.map((id) => ({ id, units: units[id] })), 100 * PERCENT_UNITS),
    };
  }

  if (method === 'shares') {
    const units = {};
    let totalUnits = 0;
    for (const id of ids) {
      const raw = Number(rawSplits[id] ?? 0);
      if (!Number.isFinite(raw) || raw < 0) {
        return { ok: false, error: 'Every share count must be zero or greater.' };
      }
      const value = Math.round(raw * SHARE_UNITS);
      units[id] = value;
      totalUnits += value;
    }
    if (totalUnits <= 0) {
      return { ok: false, error: 'Give at least one person a share.' };
    }
    return {
      ok: true,
      shares: allocate(amount, ids.map((id) => ({ id, units: units[id] })), totalUnits),
    };
  }

  return { ok: false, error: `Unknown split method "${method}".` };
}

/**
 * Net balance for every person after expenses and recorded payments.
 *
 * @param {{ participants?: { id: string, name: string }[], expenses?: object[], incomes?: object[] }} bill
 * @returns {{ id: string, name: string, paid: number, owed: number, sent: number, received: number, net: number }[]}
 */
export function computeBalances(bill) {
  const balances = new Map();
  for (const participant of bill.participants ?? []) {
    balances.set(participant.id, { id: participant.id, name: participant.name, paid: 0, owed: 0, sent: 0, received: 0, net: 0 });
  }

  for (const expense of bill.expenses ?? []) {
    const payer = balances.get(expense.payerId);
    if (payer) payer.paid += toCents(expense.amount) || 0;

    const result = splitExpense(expense, expense.participantIds ?? []);
    if (!result.ok) continue;
    for (const [id, cents] of Object.entries(result.shares)) {
      const entry = balances.get(id);
      if (entry) entry.owed += cents;
    }
  }

  for (const income of bill.incomes ?? []) {
    const payer = balances.get(income.payerId);
    const recipient = balances.get(income.participantId);
    const amount = toCents(income.amount);
    if (!payer || !recipient || payer === recipient || !Number.isFinite(amount) || amount <= 0) continue;
    payer.sent += amount;
    recipient.received += amount;
  }

  for (const entry of balances.values()) {
    entry.net = entry.paid - entry.owed + entry.sent - entry.received;
  }
  return [...balances.values()];
}

/**
 * Summarize what each person paid and consumed, with their involved expenses.
 *
 * @param {{ participants?: { id: string, name: string }[], expenses?: object[] }} bill
 * @returns {{ id: string, name: string, paid: number, consumed: number, expenses: { id: string, description: string, amount: number, date?: string, payerName: string, paid: number, consumed: number, shared: boolean }[] }[]}
 */
export function computeParticipantExpenses(bill) {
  const participants = new Map(
    (bill.participants ?? []).map((participant) => [
      participant.id,
      { id: participant.id, name: participant.name, paid: 0, consumed: 0, expenseRows: new Map() },
    ]),
  );

  for (const expense of bill.expenses ?? []) {
    const rawAmount = toCents(expense.amount);
    const amount = Number.isFinite(rawAmount) ? rawAmount : 0;
    const payer = participants.get(expense.payerId);
    const split = splitExpense(expense, expense.participantIds ?? []);

    function ensureExpenseRow(participant) {
      let row = participant.expenseRows.get(expense.id);
      if (!row) {
        row = {
          id: expense.id,
          description: expense.description,
          amount,
          date: expense.date,
          payerName: payer?.name ?? 'Someone',
          paid: 0,
          consumed: 0,
          shared: false,
        };
        participant.expenseRows.set(expense.id, row);
      }
      return row;
    }

    if (payer) {
      payer.paid += amount;
      ensureExpenseRow(payer).paid = amount;
    }

    if (!split.ok) continue;
    for (const [participantId, consumed] of Object.entries(split.shares)) {
      const participant = participants.get(participantId);
      if (!participant) continue;
      participant.consumed += consumed;
      const row = ensureExpenseRow(participant);
      row.consumed = consumed;
      row.shared = true;
    }
  }

  return [...participants.values()].map(({ expenseRows, ...participant }) => ({
    ...participant,
    expenses: [...expenseRows.values()],
  }));
}

/**
 * Simplify the debts into the fewest transfers needed to settle up.
 *
 * @param {object} bill
 * @returns {{ from: string, fromName: string, to: string, toName: string, amount: number }[]}
 */
export function computeSettlements(bill) {
  const balances = computeBalances(bill);
  const debtors = balances
    .filter((entry) => entry.net < 0)
    .map((entry) => ({ ...entry, remaining: -entry.net }))
    .sort((a, b) => b.remaining - a.remaining || a.id.localeCompare(b.id));
  const creditors = balances
    .filter((entry) => entry.net > 0)
    .map((entry) => ({ ...entry, remaining: entry.net }))
    .sort((a, b) => b.remaining - a.remaining || a.id.localeCompare(b.id));

  const settlements = [];
  let i = 0;
  let j = 0;
  while (i < debtors.length && j < creditors.length) {
    const amount = Math.min(debtors[i].remaining, creditors[j].remaining);
    if (amount > 0) {
      settlements.push({
        from: debtors[i].id,
        fromName: debtors[i].name,
        to: creditors[j].id,
        toName: creditors[j].name,
        amount,
      });
    }
    debtors[i].remaining -= amount;
    creditors[j].remaining -= amount;
    if (debtors[i].remaining === 0) i += 1;
    if (creditors[j].remaining === 0) j += 1;
  }
  return settlements;
}

/**
 * Headline numbers for the summary card.
 *
 * @param {object} bill
 * @returns {{ total: number, expenseCount: number, participantCount: number, average: number }}
 */
export function computeTotals(bill) {
  const expenses = bill.expenses ?? [];
  const total = expenses.reduce((sum, expense) => sum + (toCents(expense.amount) || 0), 0);
  const participantCount = (bill.participants ?? []).length;
  return {
    total,
    expenseCount: expenses.length,
    participantCount,
    average: participantCount ? Math.floor(total / participantCount) : 0,
  };
}
