/**
 * SplitAny UI controller.
 *
 * The whole app is a single page that keeps one source of truth (`state`)
 * in memory and mirrors it into `localStorage` after every change.
 */

import {
  computeBalances,
  computeParticipantExpenses,
  computeSettlements,
  computeTotals,
  splitExpense,
  toCents,
} from './calc.js';
import { formatDate, formatMoney, methodLabel } from './format.js';
import {
  addExpense,
  addIncome,
  addParticipant,
  createBill,
  createId,
  removeExpense,
  removeIncome,
  removeParticipant,
  today,
  updateExpense,
  updateIncome,
} from './model.js';
import { decodeState, encodeState } from './share.js';
import { loadState, normalizeBill, saveState } from './storage.js';

const CURRENCIES = [
  'USD', 'EUR', 'GBP', 'INR', 'JPY', 'CAD', 'AUD', 'CHF', 'CNY', 'SGD',
  'NZD', 'ZAR', 'BRL', 'MXN', 'SEK', 'NOK', 'DKK', 'PLN', 'TRY', 'AED', 'KRW',
];

const el = {
  billSelect: document.getElementById('bill-select'),
  newBillButton: document.getElementById('new-bill-button'),
  menuButton: document.getElementById('menu-button'),
  menu: document.getElementById('menu'),
  importFile: document.getElementById('import-file'),
  participantForm: document.getElementById('participant-form'),
  participantName: document.getElementById('participant-name'),
  participantList: document.getElementById('participant-list'),
  participantCount: document.getElementById('participant-count'),
  personDialog: document.getElementById('person-dialog'),
  personDialogName: document.getElementById('person-dialog-name'),
  personDialogStatus: document.getElementById('person-dialog-status'),
  personDialogMetrics: document.getElementById('person-dialog-metrics'),
  expenseForm: document.getElementById('expense-form'),
  expenseDescription: document.getElementById('expense-description'),
  expenseAmount: document.getElementById('expense-amount'),
  expensePayer: document.getElementById('expense-payer'),
  expenseDate: document.getElementById('expense-date'),
  expenseMethod: document.getElementById('expense-method'),
  expenseSubmit: document.getElementById('expense-submit'),
  expenseCancel: document.getElementById('expense-cancel'),
  splitDetails: document.getElementById('split-details'),
  splitHint: document.getElementById('split-hint'),
  expenseList: document.getElementById('expense-list'),
  expenseCount: document.getElementById('expense-count'),
  expenseDateFilter: document.getElementById('expense-date-filter'),
  expenseDateTotal: document.getElementById('expense-date-total'),
  incomeForm: document.getElementById('income-form'),
  incomeDescription: document.getElementById('income-description'),
  incomeAmount: document.getElementById('income-amount'),
  incomePayer: document.getElementById('income-payer'),
  incomeRecipient: document.getElementById('income-recipient'),
  incomeDate: document.getElementById('income-date'),
  incomeSubmit: document.getElementById('income-submit'),
  incomeCancel: document.getElementById('income-cancel'),
  incomeList: document.getElementById('income-list'),
  incomeCount: document.getElementById('income-count'),
  summaryBody: document.getElementById('summary-body'),
  balanceList: document.getElementById('balance-list'),
  participantExpenseList: document.getElementById('participant-expense-list'),
  settlementList: document.getElementById('settlement-list'),
  billDialog: document.getElementById('bill-dialog'),
  billForm: document.getElementById('bill-form'),
  billName: document.getElementById('bill-name'),
  billCurrency: document.getElementById('bill-currency'),
  toast: document.getElementById('toast'),
};

let state = loadState();
let selectedIds = new Set();
let splitValues = {};
let splitMethod = 'equal';
let editingExpenseId = null;
let editingIncomeId = null;
let toastTimer = null;
let selectedExpenseDate = '';

/* ------------------------------------------------------------------ utils */

const HTML_ESCAPES = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => HTML_ESCAPES[character]);
}

function slugify(value) {
  const slug = String(value ?? '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  return slug || 'bill';
}

function activeBill() {
  return state.bills.find((bill) => bill.id === state.activeBillId) ?? null;
}

function persist() {
  saveState(state);
}

function toast(message, kind = 'info') {
  el.toast.textContent = message;
  el.toast.className = `toast show ${kind}`;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => {
    el.toast.className = 'toast';
  }, 3200);
}

/* ------------------------------------------------------------- selection */

/** Drop participants that no longer exist. */
function pruneSelection() {
  const ids = new Set((activeBill()?.participants ?? []).map((participant) => participant.id));
  for (const id of [...selectedIds]) {
    if (!ids.has(id)) selectedIds.delete(id);
  }
  for (const id of Object.keys(splitValues)) {
    if (!ids.has(id)) delete splitValues[id];
  }
}

/** Prune the selection and fall back to "everyone" when it becomes empty. */
function syncSelection() {
  pruneSelection();
  const participants = activeBill()?.participants ?? [];
  // Ensure all participants are selected (including any newly added)
  for (const participant of participants) {
    selectedIds.add(participant.id);
  }
}

/* --------------------------------------------------------------- renderers */

function renderBillSelect() {
  if (!state.bills.length) {
    el.billSelect.innerHTML = '<option value="">No bills yet</option>';
    el.billSelect.disabled = true;
    return;
  }
  el.billSelect.disabled = false;
  el.billSelect.innerHTML = state.bills
    .map((bill) => {
      const selected = bill.id === state.activeBillId ? ' selected' : '';
      return `<option value="${escapeHtml(bill.id)}"${selected}>${escapeHtml(bill.name)}</option>`;
    })
    .join('');
}

function renderParticipants() {
  const bill = activeBill();
  const participants = bill?.participants ?? [];
  el.participantCount.textContent = participants.length ? String(participants.length) : '';

  if (!participants.length) {
    el.participantList.innerHTML = '<li class="empty">No people yet — add the first one above.</li>';
    return;
  }

  el.participantList.innerHTML = participants
    .map(
      (participant) => `
      <li class="list-item participant-tab-item">
        <button
          class="person-tab"
          type="button"
          data-person-summary="${escapeHtml(participant.id)}"
          aria-haspopup="dialog"
        >${escapeHtml(participant.name)}</button>
        <button
          class="icon-button"
          type="button"
          data-remove-participant="${escapeHtml(participant.id)}"
          aria-label="Remove ${escapeHtml(participant.name)}"
          title="Remove ${escapeHtml(participant.name)}"
        >&times;</button>
      </li>`,
    )
    .join('');
}

function showParticipantSummary(participantId) {
  const bill = activeBill();
  const participant = bill?.participants.find((entry) => entry.id === participantId);
  if (!bill || !participant) return;

  const balance = computeBalances(bill).find((entry) => entry.id === participantId);
  const expenses = computeParticipantExpenses(bill).find((entry) => entry.id === participantId);
  if (!balance || !expenses) return;

  // Net balance: positive = they are owed, negative = they owe.
  const net = balance.net;
  const owed = net < 0 ? Math.abs(net) : 0;
  const toReceive = net > 0 ? net : 0;

  el.personDialogName.textContent = participant.name;
  // Status tells whether they need to pay or receive.
  el.personDialogStatus.textContent = net > 0
    ? `${formatMoney(toReceive, bill.currency)} to receive`
    : net < 0
      ? `${formatMoney(owed, bill.currency)} to pay`
      : 'Settled up';

  // Metrics: Balance (net), Spent (total paid), Share (net owed/receive).
  el.personDialogMetrics.innerHTML = [
    ['Balance', formatMoney(net, bill.currency)],
    ['Spent', formatMoney(expenses.paid, bill.currency)],
    ['Share', net > 0 ? `+${formatMoney(toReceive, bill.currency)}` : net < 0 ? `-${formatMoney(owed, bill.currency)}` : '—'],
  ]
    .map(([label, value]) => `\n      <div class="person-metric">
        <span class="summary-label">${escapeHtml(label)}</span>
        <span class="summary-value">${escapeHtml(value)}</span>
      </div>`)
    .join('');
  el.personDialog.showModal();
}

function renderPayerOptions() {
  const participants = activeBill()?.participants ?? [];
  const previous = el.expensePayer.value;
  const previousIncomePayer = el.incomePayer.value;
  const previousIncomeRecipient = el.incomeRecipient.value;

  const options = participants.length
    ? participants.map((participant) => `<option value="${escapeHtml(participant.id)}">${escapeHtml(participant.name)}</option>`).join('')
    : '<option value="">Add people first</option>';

  el.expensePayer.innerHTML = options;
  el.incomePayer.innerHTML = options;
  el.incomeRecipient.innerHTML = options;
  el.expensePayer.disabled = !participants.length;
  el.incomePayer.disabled = !participants.length;
  el.incomeRecipient.disabled = !participants.length;

  if (participants.some((participant) => participant.id === previous)) {
    el.expensePayer.value = previous;
  }

  const incomePayerId = participants.some((participant) => participant.id === previousIncomePayer)
    ? previousIncomePayer
    : participants[0]?.id;
  const incomeRecipientId =
    participants.find((participant) => participant.id === previousIncomeRecipient && participant.id !== incomePayerId)?.id ??
    participants.find((participant) => participant.id !== incomePayerId)?.id ??
    '';
  el.incomePayer.value = incomePayerId ?? '';
  el.incomeRecipient.value = incomeRecipientId;
}

function renderSplitPanel() {
  pruneSelection();
  const bill = activeBill();
  const participants = bill?.participants ?? [];

  if (!participants.length) {
    el.splitDetails.innerHTML = '<p class="empty">Add people to choose who shares the cost.</p>';
    updateSplitHint();
    return;
  }

  const needsValue = splitMethod !== 'equal';
  const step = splitMethod === 'shares' ? '0.25' : '0.01';

  el.splitDetails.innerHTML = participants
    .map((participant) => {
      const isSelected = selectedIds.has(participant.id);
      const checked = isSelected ? ' checked' : '';
      const offClass = isSelected ? '' : ' is-off';
      const value = splitValues[participant.id] ?? '';
      const valueInput = needsValue
        ? `<input
            class="split-value"
            type="number"
            min="0"
            step="${step}"
            inputmode="decimal"
            data-role="value"
            data-id="${escapeHtml(participant.id)}"
            value="${escapeHtml(value)}"
            aria-label="${escapeHtml(participant.name)} value"
          />`
        : '';
      return `
        <div class="split-row${offClass}">
          <label class="split-person">
            <input type="checkbox" data-role="toggle" data-id="${escapeHtml(participant.id)}"${checked} />
            <span>${escapeHtml(participant.name)}</span>
          </label>
          ${valueInput}
        </div>`;
    })
    .join('');

  updateSplitHint();
}

function setHint(text, isError) {
  el.splitHint.textContent = text;
  el.splitHint.classList.toggle('error', Boolean(isError));
  el.splitHint.classList.toggle('ok', !isError && Boolean(text));
}

function updateSplitHint() {
  const bill = activeBill();
  if (!bill) {
    setHint('', false);
    return;
  }

  const ids = [...selectedIds];
  if (!ids.length) {
    setHint('Select at least one person to split between.', true);
    return;
  }

  const amount = toCents(el.expenseAmount.value);
  if (!Number.isFinite(amount) || amount <= 0) {
    setHint('Enter an amount to preview the split.', false);
    return;
  }

  const result = splitExpense({ amount, method: splitMethod, splits: splitValues }, ids);
  if (!result.ok) {
    setHint(result.error, true);
    return;
  }

  if (splitMethod === 'equal') {
    const values = Object.values(result.shares);
    const min = Math.min(...values);
    const max = Math.max(...values);
    const text =
      min === max
        ? `${ids.length} person${ids.length !== 1 ? 's' : ''} · ${formatMoney(min, bill.currency)} each`
        : `${ids.length} person${ids.length !== 1 ? 's' : ''} · ${formatMoney(min, bill.currency)}–${formatMoney(max, bill.currency)} each`;
    setHint(text, false);
    return;
  }

  if (splitMethod === 'exact') {
    setHint(`Adds up to ${formatMoney(amount, bill.currency)} ✓`, false);
    return;
  }

  if (splitMethod === 'percentage') {
    const total = ids.reduce((sum, id) => sum + (Number(splitValues[id]) || 0), 0);
    setHint(`Percentages total ${total.toFixed(2)}%`, false);
    return;
  }

  const total = ids.reduce((sum, id) => sum + (Number(splitValues[id]) || 0), 0);
  setHint(`Total shares: ${total}`, false);
}

function renderExpenses() {
  const bill = activeBill();
  const expenses = bill?.expenses ?? [];
  const dates = [...new Set(expenses.map((expense) => expense.date || ''))].sort();
  if (selectedExpenseDate && !dates.includes(selectedExpenseDate)) selectedExpenseDate = '';
  el.expenseDateFilter.innerHTML = [
    '<option value="">All dates</option>',
    ...dates.map((date) => `<option value="${escapeHtml(date)}">${escapeHtml(date ? formatDate(date) : 'Undated')}</option>`),
  ].join('');
  el.expenseDateFilter.value = selectedExpenseDate;

  const filteredExpenses = selectedExpenseDate
    ? expenses.filter((expense) => expense.date === selectedExpenseDate)
    : expenses;
  el.expenseCount.textContent = filteredExpenses.length ? String(filteredExpenses.length) : '';

  if (!filteredExpenses.length) {
    el.expenseList.innerHTML = '<li class="empty">No expenses yet.</li>';
    el.expenseDateTotal.textContent = 'No expenses';
  } else {
    const currency = bill.currency;
    const total = filteredExpenses.reduce((sum, expense) => sum + toCents(expense.amount), 0);
    el.expenseDateTotal.textContent = `${selectedExpenseDate ? formatDate(selectedExpenseDate) : 'All dates'} · Total ${formatMoney(total, currency)}`;

    const groups = new Map();
    for (const expense of filteredExpenses) {
      const date = expense.date || '';
      if (!groups.has(date)) groups.set(date, []);
      groups.get(date).push(expense);
    }

    el.expenseList.innerHTML = [...groups.entries()]
      .sort(([firstDate], [secondDate]) => secondDate.localeCompare(firstDate))
      .map(([date, group], index) => {
        const subtotal = group.reduce((sum, expense) => sum + toCents(expense.amount), 0);
        const rows = group
          .map((expense) => {
            const payer = bill.participants.find((participant) => participant.id === expense.payerId)?.name ?? 'Someone';
            const names = (expense.participantIds ?? [])
              .map((id) => bill.participants.find((participant) => participant.id === id)?.name)
              .filter(Boolean);
            const splitText =
              expense.method === 'equal'
                ? `${names.length} person${names.length !== 1 ? 's' : ''}`
                : `${methodLabel(expense.method)} · ${names.join(', ')}`;
            return `
              <li class="participant-breakdown expense-breakdown">
                <details>
                  <summary class="participant-breakdown-summary">
                    <span class="list-main">
                      <span class="list-title">${escapeHtml(expense.description)}</span>
                      <span class="list-meta">${escapeHtml(payer)} paid · ${escapeHtml(formatDate(expense.date))} · ${escapeHtml(splitText)}</span>
                    </span>
                    <span class="list-amount">${escapeHtml(formatMoney(toCents(expense.amount), currency))}</span>
                    <span class="breakdown-count">${names.length} ${names.length === 1 ? 'person' : 'people'}</span>
                  </summary>
                  <div class="expense-breakdown-details">
                    <span class="list-meta">Shared with</span>
                    <p class="expense-participant-names">${names.length ? names.map(escapeHtml).join(', ') : 'No participants'}</p>
                    <div class="list-actions">
                      <button
                        class="icon-button edit-button"
                        type="button"
                        data-edit-expense="${escapeHtml(expense.id)}"
                        aria-label="Edit ${escapeHtml(expense.description)}"
                        title="Edit ${escapeHtml(expense.description)}"
                      >Edit</button>
                      <button
                        class="icon-button"
                        type="button"
                        data-remove-expense="${escapeHtml(expense.id)}"
                        aria-label="Remove ${escapeHtml(expense.description)}"
                        title="Remove ${escapeHtml(expense.description)}"
                      >&times;</button>
                    </div>
                  </div>
                </details>
              </li>`;
          })
          .join('');
        return `
          <li class="expense-day-group">
            <details${index === 0 ? ' open' : ''}>
              <summary class="expense-day-total">
                <span>${escapeHtml(date ? formatDate(date) : 'Undated')}</span>
                <span>${escapeHtml(formatMoney(subtotal, currency))}</span>
              </summary>
              <ul class="list expense-day-expenses">${rows}</ul>
            </details>
          </li>`;
      })
      .join('');
  }
}

function renderIncomes() {
  const bill = activeBill();
  const incomes = bill?.incomes ?? [];
  const currency = bill?.currency ?? 'INR';
  el.incomeCount.textContent = incomes.length ? String(incomes.length) : '';

  if (!incomes.length) {
    el.incomeList.innerHTML = '<li class="empty">No payments yet.</li>';
    return;
  }

  el.incomeList.innerHTML = incomes
    .map((income) => {
      const recipient = bill.participants.find((participant) => participant.id === income.participantId)?.name ?? 'Someone';
      const payer = bill.participants.find((participant) => participant.id === income.payerId)?.name;
      const details = payer ? `${payer} paid ${recipient}` : `${recipient} received`;
      return `
        <li class="list-item">
          <div class="list-main">
            <span class="list-title">${escapeHtml(income.description)}</span>
            <span class="list-meta">${escapeHtml(details)} · ${escapeHtml(formatDate(income.date))}</span>
          </div>
          <span class="list-amount">${escapeHtml(formatMoney(toCents(income.amount), currency))}</span>
          <div class="list-actions">
            <button
              class="icon-button edit-button"
              type="button"
              data-edit-income="${escapeHtml(income.id)}"
              aria-label="Edit ${escapeHtml(income.description)}"
              title="Edit ${escapeHtml(income.description)}"
            >Edit</button>
            <button
              class="icon-button"
              type="button"
              data-remove-income="${escapeHtml(income.id)}"
              aria-label="Remove ${escapeHtml(income.description)}"
              title="Remove ${escapeHtml(income.description)}"
            >&times;</button>
          </div>
        </li>`;
    })
    .join('');
}

function renderSummary() {
  const bill = activeBill();
  if (!bill) {
    el.summaryBody.innerHTML = '<p class="empty">Create a bill to see the summary.</p>';
    return;
  }

  const totals = computeTotals(bill);
  const items = [
    ['Total spent', formatMoney(totals.total, bill.currency)],
    ['Expenses', String(totals.expenseCount)],
    ['People', String(totals.participantCount)],
    ['Average per person', formatMoney(totals.average, bill.currency)],
  ];

  el.summaryBody.innerHTML = items
    .map(
      ([label, value]) => `
      <div class="summary-item">
        <span class="summary-label">${escapeHtml(label)}</span>
        <span class="summary-value">${escapeHtml(value)}</span>
      </div>`,
    )
    .join('');
}

function renderBalances() {
  const bill = activeBill();
  if (!bill) {
    el.balanceList.innerHTML = '<li class="empty">Create a bill to see balances.</li>';
    return;
  }

  const balances = computeBalances(bill);
  if (!balances.length) {
    el.balanceList.innerHTML = '<li class="empty">Add people to see balances.</li>';
    return;
  }

  el.balanceList.innerHTML = balances
    .map((entry) => {
      const status = entry.net > 0 ? 'gets back' : entry.net < 0 ? 'owes' : 'is settled up';
      const tone = entry.net > 0 ? 'positive' : entry.net < 0 ? 'negative' : '';
      const amount = entry.net === 0 ? '—' : formatMoney(Math.abs(entry.net), bill.currency);
      const payments = [];
      if (entry.sent) payments.push(`sent ${formatMoney(entry.sent, bill.currency)}`);
      if (entry.received) payments.push(`received ${formatMoney(entry.received, bill.currency)}`);
      const paymentDetails = payments.length ? ` · ${payments.join(' · ')}` : '';
      return `
        <li class="list-item">
          <div class="list-main">
            <span class="list-title">${escapeHtml(entry.name)}</span>
            <span class="list-meta">${escapeHtml(status)} · paid ${escapeHtml(formatMoney(entry.paid, bill.currency))} · share ${escapeHtml(formatMoney(entry.owed, bill.currency))}${escapeHtml(paymentDetails)}</span>
          </div>
          <span class="list-amount ${tone}">${escapeHtml(amount)}</span>
        </li>`;
    })
    .join('');
}

function renderParticipantExpenses() {
  const bill = activeBill();
  if (!bill) {
    el.participantExpenseList.innerHTML = '<li class="empty">Create a bill to see expense details.</li>';
    return;
  }

  const breakdown = computeParticipantExpenses(bill);
  if (!breakdown.length) {
    el.participantExpenseList.innerHTML = '<li class="empty">Add people to see expense details.</li>';
    return;
  }

  el.participantExpenseList.innerHTML = breakdown
    .map((participant) => {
      const count = participant.expenses.length;
      const expenseRows = count
        ? participant.expenses
            .map((expense) => {
              const details = [];
              if (expense.paid) details.push(`Paid ${formatMoney(expense.paid, bill.currency)}`);
              if (expense.shared) details.push(`Consumed share ${formatMoney(expense.consumed, bill.currency)}`);
              const date = formatDate(expense.date);
              return `
                <li class="list-item">
                  <div class="list-main">
                    <span class="list-title">${escapeHtml(expense.description)}</span>
                    <span class="list-meta">${escapeHtml(date ? `${date} · ` : '')}Paid by ${escapeHtml(expense.payerName)}</span>
                  </div>
                  <span class="list-meta participant-expense-values">${details.map(escapeHtml).join(' · ')}</span>
                </li>`;
            })
            .join('')
        : '<li class="empty">No expenses paid or shared by this person yet.</li>';

      return `
        <li class="participant-breakdown">
          <details>
            <summary class="participant-breakdown-summary">
              <span class="list-main">
                <span class="list-title">${escapeHtml(participant.name)}</span>
                <span class="list-meta">Paid ${escapeHtml(formatMoney(participant.paid, bill.currency))} · Consumed ${escapeHtml(formatMoney(participant.consumed, bill.currency))}</span>
              </span>
              <span class="breakdown-count">${count} expense${count === 1 ? '' : 's'}</span>
            </summary>
            <ul class="list participant-expense-details">${expenseRows}</ul>
          </details>
        </li>`;
    })
    .join('');
}

function renderSettlements() {
  const bill = activeBill();
  if (!bill) {
    el.settlementList.innerHTML = '<li class="empty">Create a bill to see settlements.</li>';
    return;
  }

  const settlements = computeSettlements(bill);
  if (!settlements.length) {
    el.settlementList.innerHTML = '<li class="empty">Nothing to settle up.</li>';
    return;
  }

  el.settlementList.innerHTML = settlements
    .map(
      (settlement) => `
      <li class="list-item">
        <div class="list-main">
          <span class="list-title">${escapeHtml(settlement.fromName)} → ${escapeHtml(settlement.toName)}</span>
          <span class="list-meta">${escapeHtml(settlement.fromName)} pays ${escapeHtml(settlement.toName)}</span>
        </div>
        <span class="list-amount">${escapeHtml(formatMoney(settlement.amount, bill.currency))}</span>
      </li>`,
    )
    .join('');
}

function render() {
  renderBillSelect();
  renderParticipants();
  renderPayerOptions();
  renderSplitPanel();
  renderExpenses();
  renderIncomes();
  renderSummary();
  renderBalances();
  renderParticipantExpenses();
  renderSettlements();
}

/* ---------------------------------------------------------------- actions */

function resetExpenseForm() {
  editingExpenseId = null;
  el.expenseDescription.value = '';
  el.expenseAmount.value = '';
  el.expenseDate.value = today();
  el.expenseSubmit.textContent = 'Add expense';
  el.expenseCancel.hidden = true;
}

function resetIncomeForm() {
  editingIncomeId = null;
  el.incomeDescription.value = '';
  el.incomeAmount.value = '';
  el.incomeDate.value = today();
  el.incomeSubmit.textContent = 'Add payment';
  el.incomeCancel.hidden = true;
}

function editExpense(expenseId) {
  const bill = activeBill();
  const expense = bill?.expenses.find((entry) => entry.id === expenseId);
  if (!bill || !expense) {
    toast('That expense no longer exists.', 'error');
    return;
  }

  editingExpenseId = expense.id;
  el.expenseDescription.value = expense.description;
  el.expenseAmount.value = String(expense.amount);
  el.expensePayer.value = expense.payerId;
  el.expenseDate.value = expense.date;
  splitMethod = expense.method || 'equal';
  el.expenseMethod.value = splitMethod;
  selectedIds = new Set(expense.participantIds ?? []);
  splitValues = { ...(expense.splits ?? {}) };
  el.expenseSubmit.textContent = 'Save expense';
  el.expenseCancel.hidden = false;
  renderSplitPanel();
  el.expenseDescription.focus();
}

function editIncome(incomeId) {
  const bill = activeBill();
  const income = bill?.incomes.find((entry) => entry.id === incomeId);
  if (!bill || !income) {
    toast('That payment no longer exists.', 'error');
    return;
  }

  editingIncomeId = income.id;
  el.incomeDescription.value = income.description;
  el.incomeAmount.value = String(income.amount);
  el.incomePayer.value = income.payerId ?? '';
  el.incomeRecipient.value = income.participantId;
  el.incomeDate.value = income.date;
  el.incomeSubmit.textContent = 'Save payment';
  el.incomeCancel.hidden = false;
  el.incomeDescription.focus();
}

async function copyText(text) {
  try {
    if (navigator.clipboard?.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* fall through to the legacy path */
  }

  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.top = '-1000px';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const copied = document.execCommand('copy');
    area.remove();
    return copied;
  } catch {
    return false;
  }
}

async function shareBill() {
  const bill = activeBill();
  if (!bill) {
    toast('There is no bill to share yet.', 'error');
    return;
  }

  const encoded = encodeState(bill);
  const publicViewUrl = document.querySelector('meta[name="public-view-url"]')?.content ?? new URL('./index.html', location.href).href;
  const url = new URL(publicViewUrl);
  url.hash = `bill=${encoded}`;
  const copied = await copyText(url.href);

  if (copied) {
    toast('Share link copied to your clipboard.', 'success');
  } else {
    location.href = url.href;
    toast('Share link is in the address bar — copy it from there.', 'info');
  }
}

function exportBill() {
  const bill = activeBill();
  if (!bill) {
    toast('There is no bill to export yet.', 'error');
    return;
  }

  const blob = new Blob([JSON.stringify(bill, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `${slugify(bill.name)}.json`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  URL.revokeObjectURL(url);
  toast('Bill exported as JSON.', 'success');
}

async function importFile(file) {
  try {
    const parsed = JSON.parse(await file.text());
    const candidates = Array.isArray(parsed?.bills) ? parsed.bills : [parsed];
    const imported = candidates.map((candidate) => normalizeBill(candidate)).filter(Boolean);

    if (!imported.length) {
      throw new Error('invalid');
    }

    for (const bill of imported) {
      if (state.bills.some((existing) => existing.id === bill.id)) {
        bill.id = createId('bill');
      }
      state.bills.push(bill);
    }

    state.activeBillId = imported[0].id;
    resetExpenseForm();
    resetIncomeForm();
    splitMethod = 'equal';
    el.expenseMethod.value = splitMethod;
    splitValues = {};
    syncSelection();
    persist();
    render();
    toast(`Imported ${imported.length} bill${imported.length > 1 ? 's' : ''}.`, 'success');
  } catch {
    toast('That file is not a valid SplitAny export.', 'error');
  }
}

async function loadPublishedBill({ reportSuccess = true } = {}) {
  try {
    const response = await fetch('./shared-bill.json', { cache: 'no-store' });
    if (!response.ok) throw new Error('publish file unavailable');

    const parsed = await response.json();
    const published = normalizeBill(parsed);
    if (!published) throw new Error('invalid publish file');

    const existingIndex = state.bills.findIndex((bill) => bill.id === published.id);
    if (existingIndex >= 0) {
      state.bills[existingIndex] = published;
    } else {
      state.bills.push(published);
    }
    state.activeBillId = published.id;
    resetExpenseForm();
    resetIncomeForm();
    splitMethod = 'equal';
    el.expenseMethod.value = splitMethod;
    splitValues = {};
    syncSelection();
    persist();
    render();

    if (reportSuccess) toast('Published bill loaded.', 'success');
    return true;
  } catch {
    if (reportSuccess) toast('Could not load shared-bill.json.', 'error');
    return false;
  }
}

function deleteBill() {
  const bill = activeBill();
  if (!bill) return;

  const confirmed = window.confirm(`Delete "${bill.name}"? This cannot be undone.`);
  if (!confirmed) return;

  state.bills = state.bills.filter((candidate) => candidate.id !== bill.id);
  state.activeBillId = state.bills[0]?.id ?? null;
  resetExpenseForm();
  resetIncomeForm();
  splitValues = {};
  splitMethod = 'equal';
  el.expenseMethod.value = splitMethod;
  selectedIds = new Set();
  syncSelection();
  persist();
  render();
  toast('Bill deleted.', 'info');
}

function importFromHash() {
  const hash = location.hash.replace(/^#/, '');
  if (!hash) return false;

  const encoded = new URLSearchParams(hash).get('bill');
  if (!encoded) return false;

  try {
    const decoded = decodeState(encoded);
    const bill = normalizeBill(decoded?.bill ?? decoded);
    if (!bill) throw new Error('invalid');

    if (state.bills.some((existing) => existing.id === bill.id)) {
      bill.id = createId('bill');
    }
    state.bills.push(bill);
    state.activeBillId = bill.id;
    persist();
    toast('Shared bill imported.', 'success');
    return true;
  } catch {
    toast('That share link could not be read.', 'error');
    return false;
  } finally {
    history.replaceState(null, '', `${location.pathname}${location.search}`);
  }
}

/* ----------------------------------------------------------------- events */

el.participantForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const bill = activeBill();
  if (!bill) {
    toast('Create a bill first.', 'error');
    return;
  }

  const result = addParticipant(bill, el.participantName.value);
  if (!result.ok) {
    toast(result.error, 'error');
    return;
  }

  el.participantName.value = '';
  selectedIds.add(result.participant.id);
  syncSelection();
  persist();
  render();
});

el.participantList.addEventListener('click', (event) => {
  const summaryButton = event.target.closest('[data-person-summary]');
  if (summaryButton) {
    showParticipantSummary(summaryButton.dataset.personSummary);
    return;
  }

  const button = event.target.closest('[data-remove-participant]');
  if (!button) return;

  const bill = activeBill();
  if (!bill) return;

  const result = removeParticipant(bill, button.dataset.removeParticipant);
  if (!result.ok) {
    toast(result.error, 'error');
    return;
  }

  resetExpenseForm();
  resetIncomeForm();
  syncSelection();
  persist();
  render();
});

el.personDialog.addEventListener('click', (event) => {
  if (event.target === el.personDialog || event.target.closest('[data-close-person-dialog]')) {
    el.personDialog.close();
  }
});

el.expenseForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const bill = activeBill();
  if (!bill) {
    toast('Create a bill first.', 'error');
    return;
  }

  const input = {
    description: el.expenseDescription.value,
    amount: el.expenseAmount.value,
    payerId: el.expensePayer.value,
    date: el.expenseDate.value || today(),
    method: splitMethod,
    participantIds: [...selectedIds],
    splits: { ...splitValues },
  };
  const result = editingExpenseId
    ? updateExpense(bill, editingExpenseId, input)
    : addExpense(bill, input);

  if (!result.ok) {
    toast(result.error, 'error');
    return;
  }

  resetExpenseForm();
  splitValues = {};
  persist();
  render();
});

el.incomeForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const bill = activeBill();
  if (!bill) {
    toast('Create a bill first.', 'error');
    return;
  }

  const input = {
    description: el.incomeDescription.value,
    amount: el.incomeAmount.value,
    payerId: el.incomePayer.value,
    participantId: el.incomeRecipient.value,
    date: el.incomeDate.value || today(),
  };
  const result = editingIncomeId
    ? updateIncome(bill, editingIncomeId, input)
    : addIncome(bill, input);

  if (!result.ok) {
    toast(result.error, 'error');
    return;
  }

  resetIncomeForm();
  persist();
  render();
});

el.expenseList.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-expense]');
  if (editButton) {
    editExpense(editButton.dataset.editExpense);
    return;
  }

  const button = event.target.closest('[data-remove-expense]');
  if (!button) return;

  const bill = activeBill();
  if (!bill) return;

  const result = removeExpense(bill, button.dataset.removeExpense);
  if (!result.ok) {
    toast(result.error, 'error');
    return;
  }

  if (editingExpenseId === button.dataset.removeExpense) {
    resetExpenseForm();
    splitValues = {};
  }
  persist();
  render();
});

el.expenseDateFilter.addEventListener('change', () => {
  selectedExpenseDate = el.expenseDateFilter.value;
  renderExpenses();
});

el.incomeList.addEventListener('click', (event) => {
  const editButton = event.target.closest('[data-edit-income]');
  if (editButton) {
    editIncome(editButton.dataset.editIncome);
    return;
  }

  const button = event.target.closest('[data-remove-income]');
  if (!button) return;

  const bill = activeBill();
  if (!bill) return;

  const result = removeIncome(bill, button.dataset.removeIncome);
  if (!result.ok) {
    toast(result.error, 'error');
    return;
  }

  if (editingIncomeId === button.dataset.removeIncome) {
    resetIncomeForm();
  }
  persist();
  render();
});

el.expenseCancel.addEventListener('click', () => {
  resetExpenseForm();
  splitMethod = 'equal';
  el.expenseMethod.value = splitMethod;
  splitValues = {};
  selectedIds = new Set((activeBill()?.participants ?? []).map((participant) => participant.id));
  renderSplitPanel();
});

el.incomeCancel.addEventListener('click', resetIncomeForm);

el.expenseMethod.addEventListener('change', () => {
  splitMethod = el.expenseMethod.value;
  splitValues = {};
  renderSplitPanel();
});

el.expenseAmount.addEventListener('input', () => {
  updateSplitHint();
});

el.splitDetails.addEventListener('change', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.dataset.role !== 'toggle') return;

  if (target.checked) {
    selectedIds.add(target.dataset.id);
  } else {
    selectedIds.delete(target.dataset.id);
  }

  const row = target.closest('.split-row');
  if (row) {
    row.classList.toggle('is-off', !target.checked);
  }

  updateSplitHint();
});

el.splitDetails.addEventListener('input', (event) => {
  const target = event.target;
  if (!(target instanceof HTMLInputElement) || target.dataset.role !== 'value') return;

  splitValues[target.dataset.id] = target.value === '' ? 0 : Number(target.value);
  updateSplitHint();
});

el.billSelect.addEventListener('change', () => {
  state.activeBillId = el.billSelect.value;
  resetExpenseForm();
  resetIncomeForm();
  splitValues = {};
  splitMethod = 'equal';
  el.expenseMethod.value = splitMethod;
  selectedIds = new Set();
  syncSelection();
  persist();
  render();
});

el.newBillButton.addEventListener('click', () => {
  el.billName.value = '';
  el.billCurrency.value = 'INR';
  el.billDialog.showModal();
  el.billName.focus();
});

el.billForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const bill = createBill({ name: el.billName.value, currency: el.billCurrency.value });
  state.bills.push(bill);
  state.activeBillId = bill.id;
  resetExpenseForm();
  resetIncomeForm();
  splitValues = {};
  splitMethod = 'equal';
  el.expenseMethod.value = splitMethod;
  selectedIds = new Set();
  syncSelection();
  persist();
  render();
  el.billDialog.close();
  toast(`Created "${bill.name}".`, 'success');
});

el.billDialog.addEventListener('click', (event) => {
  if (event.target.closest('[data-close-dialog]')) {
    el.billDialog.close();
  }
});

el.menuButton.addEventListener('click', (event) => {
  event.stopPropagation();
  const open = el.menu.hasAttribute('hidden');
  if (open) {
    el.menu.removeAttribute('hidden');
  } else {
    el.menu.setAttribute('hidden', '');
  }
  el.menuButton.setAttribute('aria-expanded', String(open));
});

document.addEventListener('click', (event) => {
  if (el.menu.hasAttribute('hidden')) return;
  if (el.menu.contains(event.target) || el.menuButton.contains(event.target)) return;
  el.menu.setAttribute('hidden', '');
  el.menuButton.setAttribute('aria-expanded', 'false');
});

el.menu.addEventListener('click', (event) => {
  const button = event.target.closest('[data-action]');
  if (!button) return;

  el.menu.setAttribute('hidden', '');
  el.menuButton.setAttribute('aria-expanded', 'false');

  switch (button.dataset.action) {
    case 'load-published':
      loadPublishedBill();
      break;
    case 'share':
      shareBill();
      break;
    case 'export':
      exportBill();
      break;
    case 'import':
      el.importFile.click();
      break;
    case 'delete-bill':
      deleteBill();
      break;
    default:
      break;
  }
});

el.importFile.addEventListener('change', () => {
  const file = el.importFile.files?.[0];
  el.importFile.value = '';
  if (file) importFile(file);
});

/* ------------------------------------------------------------------- boot */

el.billCurrency.innerHTML = CURRENCIES.map((code) => `<option value="${code}">${code}</option>`).join('');
el.expenseDate.value = today();
el.incomeDate.value = today();

const imported = importFromHash();
if (!imported && !state.bills.length) {
  loadPublishedBill({ reportSuccess: false }).then((loaded) => {
    if (!loaded) {
      const bill = createBill({ name: 'My bill', currency: 'INR' });
      state.bills.push(bill);
      state.activeBillId = bill.id;
      persist();
      syncSelection();
      render();
    }
  });
}

syncSelection();
render();
