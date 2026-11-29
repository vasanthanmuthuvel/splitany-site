/**
 * Data model helpers: creating bills, people and expenses.
 *
 * The functions mutate the bill they are given so the UI can keep a single
 * source of truth and persist it after every change.
 */

import { fromCents, splitExpense, toCents } from './calc.js';

/**
 * Generate a reasonably unique id.
 *
 * @param {string} prefix
 * @returns {string}
 */
export function createId(prefix = 'id') {
  const random = Math.random().toString(36).slice(2, 8);
  return `${prefix}_${Date.now().toString(36)}_${random}`;
}

/**
 * Today's date as `YYYY-MM-DD` in the local timezone.
 *
 * @returns {string}
 */
export function today() {
  const now = new Date();
  const month = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${now.getFullYear()}-${month}-${day}`;
}

/**
 * @param {{ name?: string, currency?: string }} input
 * @returns {object} a new empty bill
 */
export function createBill({ name, currency = 'INR' } = {}) {
  return {
    id: createId('bill'),
    name: String(name ?? '').trim() || 'Untitled bill',
    currency: currency || 'INR',
    createdAt: new Date().toISOString(),
    participants: [],
    expenses: [],
    incomes: [],
  };
}

/**
 * Add a person to the bill.
 *
 * @param {object} bill
 * @param {string} name
 * @returns {{ ok: true, participant: object } | { ok: false, error: string }}
 */
export function addParticipant(bill, name) {
  const trimmed = String(name ?? '').trim();
  if (!trimmed) return { ok: false, error: 'Enter a name.' };
  if (bill.participants.some((participant) => participant.name.toLowerCase() === trimmed.toLowerCase())) {
    return { ok: false, error: `"${trimmed}" is already on the list.` };
  }
  const participant = { id: createId('p'), name: trimmed };
  bill.participants.push(participant);
  return { ok: true, participant };
}

/**
 * Remove a person and clean up every entry that referenced them.
 * Expenses that would be left without anyone to split with are removed too.
 *
 * @param {object} bill
 * @param {string} participantId
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function removeParticipant(bill, participantId) {
  const index = bill.participants.findIndex((participant) => participant.id === participantId);
  if (index === -1) return { ok: false, error: 'That person is not on this bill.' };

  bill.participants.splice(index, 1);
  bill.expenses = (bill.expenses ?? []).filter((expense) => {
    const involved = (expense.participantIds ?? []).filter((id) => id !== participantId);
    if (!involved.length) return false;
    expense.participantIds = involved;
    if (expense.splits) delete expense.splits[participantId];
    if (expense.payerId === participantId) expense.payerId = involved[0];
    return true;
  });
  bill.incomes = (bill.incomes ?? []).filter(
    (income) => income.participantId !== participantId && income.payerId !== participantId,
  );

  return { ok: true };
}

/**
 * Record a payment from one participant to another.
 *
 * @param {object} bill
 * @param {{ description: string, amount: number, payerId: string, participantId: string, date?: string }} input
 * @returns {{ ok: true, income: object } | { ok: false, error: string }}
 */
export function addIncome(bill, input) {
  const description = String(input.description ?? '').trim();
  if (!description) return { ok: false, error: 'Describe the income.' };

  const amountCents = toCents(input.amount);
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return { ok: false, error: 'Enter an amount greater than zero.' };
  }

  const participant = bill.participants.find((p) => p.id === input.participantId);
  if (!participant) return { ok: false, error: 'Choose a valid participant to receive the income.' };
  const payer = bill.participants.find((p) => p.id === input.payerId);
  if (!payer) return { ok: false, error: 'Choose a valid participant who paid the income.' };
  if (payer.id === participant.id) {
    return { ok: false, error: 'The payer and recipient must be different people.' };
  }

  const income = {
    id: createId('i'),
    description,
    amount: fromCents(amountCents),
    payerId: input.payerId,
    participantId: input.participantId,
    date: input.date || today(),
  };

  bill.incomes ??= [];
  bill.incomes.push(income);
  return { ok: true, income };
}

/**
 * Update a payment without changing its id.
 *
 * @param {object} bill
 * @param {string} incomeId
 * @param {{ description: string, amount: number, payerId: string, participantId: string, date?: string }} input
 * @returns {{ ok: true, income: object } | { ok: false, error: string }}
 */
export function updateIncome(bill, incomeId, input) {
  const income = (bill.incomes ?? []).find((entry) => entry.id === incomeId);
  if (!income) return { ok: false, error: 'That payment no longer exists.' };

  const description = String(input.description ?? '').trim();
  if (!description) return { ok: false, error: 'Describe the payment.' };

  const amountCents = toCents(input.amount);
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return { ok: false, error: 'Enter an amount greater than zero.' };
  }

  const recipient = bill.participants.find((participant) => participant.id === input.participantId);
  if (!recipient) return { ok: false, error: 'Choose a valid participant to receive the payment.' };
  const payer = bill.participants.find((participant) => participant.id === input.payerId);
  if (!payer) return { ok: false, error: 'Choose a valid participant who paid the payment.' };
  if (payer.id === recipient.id) {
    return { ok: false, error: 'The payer and recipient must be different people.' };
  }

  Object.assign(income, {
    description,
    amount: fromCents(amountCents),
    payerId: payer.id,
    participantId: recipient.id,
    date: input.date || today(),
  });
  return { ok: true, income };
}

/**
 * Remove an income from the bill.
 *
 * @param {object} bill
 * @param {string} incomeId
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function removeIncome(bill, incomeId) {
  const index = (bill.incomes ?? []).findIndex((income) => income.id === incomeId);
  if (index === -1) return { ok: false, error: 'That income no longer exists.' };
  bill.incomes.splice(index, 1);
  return { ok: true };
}

/**
 * Add an expense to the bill after validating the split.
 *
 * @param {object} bill
 * @param {{ description: string, amount: number, payerId: string, date?: string, method?: string, participantIds?: string[], splits?: Record<string, number> }} input
 * @returns {{ ok: true, expense: object } | { ok: false, error: string }}
 */
export function addExpense(bill, input) {
  const description = String(input.description ?? '').trim();
  if (!description) return { ok: false, error: 'Describe the expense.' };

  const amountCents = toCents(input.amount);
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return { ok: false, error: 'Enter an amount greater than zero.' };
  }

  if (!bill.participants.some((participant) => participant.id === input.payerId)) {
    return { ok: false, error: 'Choose who paid for this expense.' };
  }

  const participantIds = (input.participantIds ?? []).filter((id) =>
    bill.participants.some((participant) => participant.id === id),
  );

  const expense = {
    id: createId('e'),
    description,
    amount: fromCents(amountCents),
    payerId: input.payerId,
    date: input.date || today(),
    method: input.method || 'equal',
    participantIds,
    splits: { ...(input.splits ?? {}) },
  };

  const result = splitExpense(expense, participantIds);
  if (!result.ok) return result;

  bill.expenses.push(expense);
  return { ok: true, expense };
}

/**
 * Update an expense while preserving its id.
 *
 * @param {object} bill
 * @param {string} expenseId
 * @param {{ description: string, amount: number, payerId: string, date?: string, method?: string, participantIds?: string[], splits?: Record<string, number> }} input
 * @returns {{ ok: true, expense: object } | { ok: false, error: string }}
 */
export function updateExpense(bill, expenseId, input) {
  const expense = (bill.expenses ?? []).find((entry) => entry.id === expenseId);
  if (!expense) return { ok: false, error: 'That expense no longer exists.' };

  const description = String(input.description ?? '').trim();
  if (!description) return { ok: false, error: 'Describe the expense.' };

  const amountCents = toCents(input.amount);
  if (!Number.isFinite(amountCents) || amountCents <= 0) {
    return { ok: false, error: 'Enter an amount greater than zero.' };
  }

  if (!bill.participants.some((participant) => participant.id === input.payerId)) {
    return { ok: false, error: 'Choose who paid for this expense.' };
  }

  const participantIds = (input.participantIds ?? []).filter((id) =>
    bill.participants.some((participant) => participant.id === id),
  );
  const updated = {
    ...expense,
    description,
    amount: fromCents(amountCents),
    payerId: input.payerId,
    date: input.date || today(),
    method: input.method || 'equal',
    participantIds,
    splits: { ...(input.splits ?? {}) },
  };

  const result = splitExpense(updated, participantIds);
  if (!result.ok) return result;

  Object.assign(expense, updated);
  return { ok: true, expense };
}

/**
 * Remove an expense from the bill.
 *
 * @param {object} bill
 * @param {string} expenseId
 * @returns {{ ok: true } | { ok: false, error: string }}
 */
export function removeExpense(bill, expenseId) {
  const index = (bill.expenses ?? []).findIndex((expense) => expense.id === expenseId);
  if (index === -1) return { ok: false, error: 'That expense no longer exists.' };
  bill.expenses.splice(index, 1);
  return { ok: true };
}
