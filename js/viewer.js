import { computeBalances, computeParticipantExpenses, computeSettlements, computeTotals, toCents } from './calc.js';
import { formatDate, formatMoney, methodLabel } from './format.js';
import { decodeState } from './share.js';
import { normalizeBill } from './storage.js';

const el = {
  status: document.getElementById('viewer-status'),
  content: document.getElementById('viewer-content'),
  tripSelect: document.getElementById('trip-select'),
  participantCount: document.getElementById('participant-count'),
  participantList: document.getElementById('participant-list'),
  expenseCount: document.getElementById('expense-count'),
  expenseList: document.getElementById('expense-list'),
  expenseDateFilter: document.getElementById('expense-date-filter'),
  expenseDateTotal: document.getElementById('expense-date-total'),
  incomeCount: document.getElementById('income-count'),
  incomeList: document.getElementById('income-list'),
  summaryBody: document.getElementById('summary-body'),
  balanceList: document.getElementById('balance-list'),
  participantExpenseList: document.getElementById('participant-expense-list'),
  settlementList: document.getElementById('settlement-list'),
  personDialog: document.getElementById('person-dialog'),
  personDialogName: document.getElementById('person-dialog-name'),
  personDialogStatus: document.getElementById('person-dialog-status'),
  personDialogMetrics: document.getElementById('person-dialog-metrics'),
};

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

function renderList(list, entries, emptyMessage, renderEntry) {
  list.innerHTML = entries.length ? entries.map(renderEntry).join('') : `<li class="empty">${emptyMessage}</li>`;
}

let currentBill = null;
let selectedExpenseDate = '';

function renderExpenses(bill) {
  const expenses = bill.expenses ?? [];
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
    return;
  }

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

el.expenseDateFilter.addEventListener('change', () => {
  selectedExpenseDate = el.expenseDateFilter.value;
  if (currentBill) renderExpenses(currentBill);
});

function renderTripSelect(bill) {
  if (!el.tripSelect) return;
  el.tripSelect.innerHTML = `<option value="${escapeHtml(bill.name)}" selected>${escapeHtml(bill.name)}</option>`;
  el.tripSelect.value = bill.name;
}

function renderBill(bill) {
  currentBill = bill;
  document.title = `SplitAny — ${bill.name}`;
  renderTripSelect(bill);

  const participants = bill.participants ?? [];
  el.participantCount.textContent = participants.length ? String(participants.length) : '';
  renderList(
    el.participantList,
    participants,
    'No people on this bill.',
    (participant) => `
      <li class="list-item participant-tab-item">
        <button
          class="person-tab"
          type="button"
          data-person-summary="${escapeHtml(participant.id)}"
          aria-haspopup="dialog"
        >${escapeHtml(participant.name)}</button>
      </li>`,
  );

  el.participantList.addEventListener('click', (event) => {
    const summaryButton = event.target.closest('[data-person-summary]');
    if (summaryButton) {
      const participantId = summaryButton.dataset.personSummary;
      const bill = currentBill;
      const participant = (bill?.participants ?? []).find((p) => p.id === participantId);
      if (!participant) return;

      const balances = computeBalances(bill);
      const balance = balances.find((b) => b.id === participantId);
      const expenses = computeParticipantExpenses(bill).find((e) => e.id === participantId);

      if (!balance || !expenses) return;

      const net = balance.net;
      const owed = net < 0 ? Math.abs(net) : 0;
      const toReceive = net > 0 ? net : 0;

      el.personDialogName.textContent = participant.name;
      el.personDialogStatus.textContent = net > 0
        ? `${formatMoney(toReceive, bill.currency)} to receive`
        : net < 0
          ? `${formatMoney(owed, bill.currency)} to pay`
          : 'Settled up';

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
      return;
    }
  });

  // Close person dialog on overlay click or close button
  el.personDialog.addEventListener('click', (event) => {
    if (event.target === el.personDialog || event.target.closest('[data-close-person-dialog]')) {
      el.personDialog.close();
    }
  });

  renderExpenses(bill);

  const incomes = bill.incomes ?? [];
  el.incomeCount.textContent = incomes.length ? String(incomes.length) : '';
  renderList(el.incomeList, incomes, 'No payments yet.', (income) => {
    const recipient = participants.find((participant) => participant.id === income.participantId)?.name ?? 'Someone';
    const payer = participants.find((participant) => participant.id === income.payerId)?.name;
    const details = payer ? `${payer} paid ${recipient}` : `${recipient} received`;
    return `
      <li class="list-item">
        <div class="list-main">
          <span class="list-title">${escapeHtml(income.description)}</span>
          <span class="list-meta">${escapeHtml(details)} · ${escapeHtml(formatDate(income.date))}</span>
        </div>
        <span class="list-amount">${escapeHtml(formatMoney(toCents(income.amount), bill.currency))}</span>
      </li>`;
  });

  const totals = computeTotals(bill);
  const summary = [
    ['Total spent', formatMoney(totals.total, bill.currency)],
    ['Expenses', String(totals.expenseCount)],
    ['People', String(totals.participantCount)],
    ['Average per person', formatMoney(totals.average, bill.currency)],
  ];
  el.summaryBody.innerHTML = summary
    .map(
      ([label, value]) => `
        <div class="summary-item">
          <span class="summary-label">${escapeHtml(label)}</span>
          <span class="summary-value">${escapeHtml(value)}</span>
        </div>`,
    )
    .join('');

  const balances = computeBalances(bill);
  renderList(el.balanceList, balances, 'Add people to see balances.', (entry) => {
    const status = entry.net > 0 ? 'gets back' : entry.net < 0 ? 'owes' : 'is settled up';
    const tone = entry.net > 0 ? 'positive' : entry.net < 0 ? 'negative' : '';
    const amount = entry.net === 0 ? '—' : formatMoney(Math.abs(entry.net), bill.currency);
    return `
      <li class="list-item">
        <div class="list-main">
          <span class="list-title">${escapeHtml(entry.name)}</span>
          <span class="list-meta">${escapeHtml(status)} · paid ${escapeHtml(formatMoney(entry.paid, bill.currency))} · share ${escapeHtml(formatMoney(entry.owed, bill.currency))}</span>
        </div>
        <span class="list-amount ${tone}">${escapeHtml(amount)}</span>
      </li>`;
  });

  const breakdown = computeParticipantExpenses(bill);
  renderList(el.participantExpenseList, breakdown, 'Add people to see expense details.', (participant) => {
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
  });

  const settlements = computeSettlements(bill);
  renderList(el.settlementList, settlements, 'Nothing to settle up.', (settlement) => `
    <li class="list-item">
      <div class="list-main">
        <span class="list-title">${escapeHtml(settlement.fromName)} → ${escapeHtml(settlement.toName)}</span>
        <span class="list-meta">${escapeHtml(settlement.fromName)} pays ${escapeHtml(settlement.toName)}</span>
      </div>
      <span class="list-amount">${escapeHtml(formatMoney(settlement.amount, bill.currency))}</span>
    </li>`);

  el.content.hidden = false;
  el.status.hidden = true;
}

async function loadBill() {
  const encoded = new URLSearchParams(location.hash.slice(1)).get('bill');
  if (encoded) {
    try {
      const decoded = decodeState(encoded);
      const bill = normalizeBill(decoded?.bill ?? decoded);
      if (!bill) throw new Error('Invalid bill data.');
      renderBill(bill);
    } catch (error) {
      el.status.textContent = `This shared bill link is invalid: ${error.message}`;
    }
    return;
  }

  try {
    const response = await fetch('./shared-bill.json');
    if (!response.ok) throw new Error(`Could not load the published bill (HTTP ${response.status}).`);
    const bill = normalizeBill(await response.json());
    if (!bill) throw new Error('The published bill data is invalid.');
    renderBill(bill);
  } catch (error) {
    el.status.textContent = `Could not load the shared bill: ${error.message}`;
  }
}

loadBill();
