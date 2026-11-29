/**
 * Persistence layer. Everything lives in `localStorage`, so the app works
 * offline and no data ever leaves the device.
 */

import { SPLIT_METHODS, fromCents, splitExpense, toCents } from './calc.js';
import { createId, today } from './model.js';

export const STORAGE_KEY = 'splitany.state.v1';
export const SCHEMA_VERSION = 1;

/**
 * @returns {{ version: number, activeBillId: string | null, bills: object[] }}
 */
export function createDefaultState() {
  return { version: SCHEMA_VERSION, activeBillId: null, bills: [] };
}

/**
 * Read the saved state from storage.
 *
 * @param {Storage | undefined} storage
 * @returns {{ version: number, activeBillId: string | null, bills: object[] }}
 */
export function loadState(storage = globalThis.localStorage) {
  try {
    const raw = storage?.getItem(STORAGE_KEY);
    if (!raw) return createDefaultState();
    return normalizeState(JSON.parse(raw));
  } catch {
    return createDefaultState();
  }
}

/**
 * Write the state to storage.
 *
 * @param {object} state
 * @param {Storage | undefined} storage
 * @returns {boolean} whether the write succeeded
 */
export function saveState(state, storage = globalThis.localStorage) {
  try {
    storage?.setItem(STORAGE_KEY, JSON.stringify(state));
    return true;
  } catch {
    return false;
  }
}

/**
 * Remove everything from storage.
 *
 * @param {Storage | undefined} storage
 */
export function clearState(storage = globalThis.localStorage) {
  try {
    storage?.removeItem(STORAGE_KEY);
  } catch {
    /* ignore */
  }
}

/**
 * Coerce anything that was read from storage (or an imported file) into a
 * valid state object, dropping entries that cannot be repaired.
 *
 * @param {unknown} raw
 * @returns {{ version: number, activeBillId: string | null, bills: object[] }}
 */
export function normalizeState(raw) {
  const state = createDefaultState();
  if (!raw || typeof raw !== 'object') return state;

  const source = Array.isArray(raw.bills) ? raw.bills : Array.isArray(raw) ? raw : [];
  for (const bill of source) {
    const normalized = normalizeBill(bill);
    if (normalized) state.bills.push(normalized);
  }

  const requested = typeof raw.activeBillId === 'string' ? raw.activeBillId : null;
  state.activeBillId = state.bills.some((bill) => bill.id === requested) ? requested : state.bills[0]?.id ?? null;
  return state;
}

/**
 * Coerce a single bill into a valid shape.
 *
 * @param {unknown} raw
 * @returns {object | null}
 */
export function normalizeBill(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = String(raw.name ?? '').trim() || 'Untitled bill';
  const currency = typeof raw.currency === 'string' && raw.currency ? raw.currency : 'INR';

  const participants = [];
  const seen = new Set();
  for (const candidate of Array.isArray(raw.participants) ? raw.participants : []) {
    const name = String(candidate?.name ?? '').trim();
    if (!name) continue;
    const id = typeof candidate?.id === 'string' && candidate.id ? candidate.id : createId('p');
    if (seen.has(id)) continue;
    seen.add(id);
    participants.push({ id, name });
  }

  const participantIds = new Set(participants.map((participant) => participant.id));
  const expenses = [];
  for (const candidate of Array.isArray(raw.expenses) ? raw.expenses : []) {
    const amountCents = toCents(candidate?.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) continue;

    const payerId = participantIds.has(candidate?.payerId) ? candidate.payerId : participants[0]?.id;
    if (!payerId) continue;

    const involved = Array.isArray(candidate?.participantIds)
      ? candidate.participantIds.filter((id) => participantIds.has(id))
      : [...participantIds];
    if (!involved.length) continue;

    const splits = {};
    if (candidate?.splits && typeof candidate.splits === 'object') {
      for (const [key, value] of Object.entries(candidate.splits)) {
        if (!participantIds.has(key)) continue;
        const numeric = Number(value);
        if (Number.isFinite(numeric)) splits[key] = numeric;
      }
    }

    const expense = {
      id: typeof candidate?.id === 'string' && candidate.id ? candidate.id : createId('e'),
      description: String(candidate?.description ?? '').trim() || 'Expense',
      amount: fromCents(amountCents),
      payerId,
      date: /^\d{4}-\d{2}-\d{2}$/.test(candidate?.date ?? '') ? candidate.date : today(),
      method: SPLIT_METHODS.includes(candidate?.method) ? candidate.method : 'equal',
      participantIds: involved,
      splits,
    };

    // Fall back to an equal split when the stored split no longer adds up.
    if (!splitExpense(expense, involved).ok) {
      expense.method = 'equal';
      expense.splits = {};
    }

    expenses.push(expense);
  }

  const incomes = [];
  for (const candidate of Array.isArray(raw.incomes) ? raw.incomes : []) {
    const amountCents = toCents(candidate?.amount);
    if (!Number.isFinite(amountCents) || amountCents <= 0) continue;
    if (!participantIds.has(candidate?.participantId)) continue;
    const payerId =
      typeof candidate?.payerId === 'string' && participantIds.has(candidate.payerId) && candidate.payerId !== candidate.participantId
        ? candidate.payerId
        : null;
    if (candidate?.payerId != null && !payerId) continue;

    incomes.push({
      id: typeof candidate?.id === 'string' && candidate.id ? candidate.id : createId('i'),
      description: String(candidate?.description ?? '').trim() || 'Income',
      amount: fromCents(amountCents),
      payerId,
      participantId: candidate.participantId,
      date: /^\d{4}-\d{2}-\d{2}$/.test(candidate?.date ?? '') ? candidate.date : today(),
    });
  }

  return {
    id: typeof raw.id === 'string' && raw.id ? raw.id : createId('bill'),
    name,
    currency: name === 'My bill' && currency === 'USD' ? 'INR' : currency,
    createdAt: typeof raw.createdAt === 'string' ? raw.createdAt : new Date().toISOString(),
    participants,
    expenses,
    incomes,
  };
}
