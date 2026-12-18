import { computeBalances, computeParticipantExpenses, computeTotals, toCents } from './calc.js';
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
  personDialog: document.getElementById('person-dialog'),
  personDialogName: document.getElementById('person-dialog-name'),
  personDialogStatus: document.getElementById('person-dialog-status'),
  personDialogMetrics: document.getElementById('person-dialog-metrics'),
  funFactsButton: document.getElementById('fun-facts-button'),
  funFactsDialog: document.getElementById('fun-facts-dialog'),
  funFactsList: document.getElementById('fun-facts-list'),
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
        ['Spent', formatMoney(expenses.paid, bill.currency)],
        ['Consumed', formatMoney(expenses.consumed, bill.currency)],
        ['Received', formatMoney(balance.received, bill.currency)],
        ['Sent', formatMoney(balance.sent, bill.currency)],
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

  // Fun facts dialog
  if (el.funFactsButton) {
    el.funFactsButton.addEventListener('click', () => {
      if (currentBill) {
        renderFunFacts(currentBill);
        el.funFactsDialog.showModal();
      }
    });
  }
  if (el.funFactsDialog) {
    el.funFactsDialog.addEventListener('click', (event) => {
      if (event.target === el.funFactsDialog || event.target.closest('[data-close-fun-facts-dialog]')) {
        el.funFactsDialog.close();
      }
    });
  }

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

function generateFunFacts(bill) {
  const participants = bill.participants ?? [];
  const expenses = bill.expenses ?? [];
  const incomes = bill.incomes ?? [];
  const currency = bill.currency;

  if (!participants.length || !expenses.length) return [];

  const balances = computeBalances(bill);
  const breakdown = computeParticipantExpenses(bill);
  const totals = computeTotals(bill);

  const facts = [];

  // 1. Biggest spender
  const maxPaid = breakdown.reduce((max, p) => (p.paid > max.paid ? p : max), breakdown[0]);
  if (maxPaid.paid > 0) {
    facts.push({
      icon: '💸',
      title: 'Biggest Spender',
      text: `${maxPaid.name} paid the most: ${formatMoney(maxPaid.paid, currency)} (${((maxPaid.paid / totals.total) * 100).toFixed(1)}% of total)`,
    });
  }

  // 2. Most expenses recorded
  const expenseCounts = breakdown.map(p => ({ name: p.name, count: p.expenses.filter(e => e.paid > 0).length }));
  const maxExpenses = expenseCounts.reduce((max, p) => (p.count > max.count ? p : max), expenseCounts[0]);
  if (maxExpenses.count > 0) {
    facts.push({
      icon: '📝',
      title: 'Most Expenses Logged',
      text: `${maxExpenses.name} recorded ${maxExpenses.count} expense${maxExpenses.count !== 1 ? 's' : ''}`,
    });
  }

  // 3. Who consumed the most (highest share)
  const maxConsumed = breakdown.reduce((max, p) => (p.consumed > max.consumed ? p : max), breakdown[0]);
  if (maxConsumed.consumed > 0) {
    facts.push({
      icon: '🍽️',
      title: 'Highest Share',
      text: `${maxConsumed.name} consumed the most: ${formatMoney(maxConsumed.consumed, currency)}`,
    });
  }

  // 4. Who got the best deal (paid least relative to share)
  const withPositiveNet = breakdown.filter(p => {
    const bal = balances.find(b => b.id === p.id);
    return bal && bal.net > 0;
  });
  if (withPositiveNet.length) {
    const bestDeal = withPositiveNet.reduce((best, p) => {
      const bal = balances.find(b => b.id === p.id);
      const ratio = bal.net / p.consumed;
      const bestBal = balances.find(b => b.id === best.id);
      const bestRatio = bestBal.net / best.consumed;
      return ratio > bestRatio ? p : best;
    }, withPositiveNet[0]);
    const bal = balances.find(b => b.id === bestDeal.id);
    facts.push({
      icon: '🎉',
      title: 'Best Deal',
      text: `${bestDeal.name} comes out ahead by ${formatMoney(bal.net, currency)} (paid ${formatMoney(bestDeal.paid, currency)} vs consumed ${formatMoney(bestDeal.consumed, currency)})`,
    });
  }

  // 5. Who owes the most
  const maxOwes = balances.filter(b => b.net < 0).reduce((max, b) => (b.net < max.net ? b : max), balances[0]);
  if (maxOwes.net < 0) {
    facts.push({
      icon: '💳',
      title: 'Biggest Debt',
      text: `${maxOwes.name} owes ${formatMoney(Math.abs(maxOwes.net), currency)} to settle up`,
    });
  }

  // 6. Most generous (paid for others the most)
  const paidForOthers = breakdown.map(p => {
    const paidForOthersAmount = p.expenses
      .filter(e => e.paid > 0 && e.shared)
      .reduce((sum, e) => sum + (e.paid - e.consumed), 0);
    return { name: p.name, amount: paidForOthersAmount };
  }).filter(p => p.amount > 0);
  if (paidForOthers.length) {
    const mostGenerous = paidForOthers.reduce((max, p) => (p.amount > max.amount ? p : max), paidForOthers[0]);
    facts.push({
      icon: '🤝',
      title: 'Most Generous',
      text: `${mostGenerous.name} covered ${formatMoney(mostGenerous.amount, currency)} for others`,
    });
  }

  // 7. Single largest expense
  const largestExpense = expenses.reduce((max, e) => (toCents(e.amount) > toCents(max.amount) ? e : max), expenses[0]);
  const largestPayer = participants.find(p => p.id === largestExpense.payerId)?.name ?? 'Someone';
  facts.push({
    icon: '🏷️',
    title: 'Largest Expense',
    text: `"${largestExpense.description}" — ${formatMoney(toCents(largestExpense.amount), currency)} paid by ${largestPayer}`,
  });

  // 8. Most active date
  const dateCounts = new Map();
  for (const expense of expenses) {
    const date = expense.date || 'Undated';
    dateCounts.set(date, (dateCounts.get(date) || 0) + 1);
  }
  const mostActiveDate = [...dateCounts.entries()].reduce((max, [date, count]) => (count > max.count ? { date, count } : max), { date: '', count: 0 });
  if (mostActiveDate.count > 1) {
    facts.push({
      icon: '📅',
      title: 'Busiest Day',
      text: `${formatDate(mostActiveDate.date)} had ${mostActiveDate.count} expenses`,
    });
  }

  // 9. Payment activity
  if (incomes.length) {
    const totalPayments = incomes.reduce((sum, i) => sum + toCents(i.amount), 0);
    facts.push({
      icon: '💰',
      title: 'Payments Made',
      text: `${incomes.length} payment${incomes.length !== 1 ? 's' : ''} totaling ${formatMoney(totalPayments, currency)} recorded`,
    });
  }

  // 10. Most balanced person (closest to zero net)
  const mostBalanced = balances.reduce((best, b) => (Math.abs(b.net) < Math.abs(best.net) ? b : best), balances[0]);
  if (mostBalanced.net !== 0) {
    facts.push({
      icon: '⚖️',
      title: 'Most Balanced',
      text: `${mostBalanced.name} is closest to settled (${mostBalanced.net > 0 ? '+' : ''}${formatMoney(mostBalanced.net, currency)})`,
    });
  } else {
    facts.push({
      icon: '⚖️',
      title: 'Perfectly Settled',
      text: `${mostBalanced.name} is perfectly settled up!`,
    });
  }

  // 11. Expense method variety
  const methods = new Set(expenses.map(e => e.method || 'equal'));
  if (methods.size > 1) {
    facts.push({
      icon: '🔀',
      title: 'Split Variety',
      text: `Used ${methods.size} different split method${methods.size !== 1 ? 's' : ''}: ${[...methods].map(m => methodLabel(m)).join(', ')}`,
    });
  }

  // 12. Average expense amount
  const avgExpense = totals.expenseCount ? Math.floor(totals.total / totals.expenseCount) : 0;
  facts.push({
    icon: '📊',
    title: 'Average Expense',
    text: `Average expense amount: ${formatMoney(avgExpense, currency)}`,
  });

  return facts;
}

function renderFunFacts(bill) {
  const facts = generateFunFacts(bill);
  if (!facts.length) {
    el.funFactsList.innerHTML = '<p class="empty">Add expenses to see fun facts!</p>';
    return;
  }
  // Pick a random fact each time the dialog opens
  const randomFact = facts[Math.floor(Math.random() * facts.length)];
  el.funFactsList.innerHTML = `
    <div class="fun-fact-card">
      <span class="fun-fact-icon">${escapeHtml(randomFact.icon)}</span>
      <div class="fun-fact-content">
        <h3 class="fun-fact-title">${escapeHtml(randomFact.title)}</h3>
        <p class="fun-fact-text">${escapeHtml(randomFact.text)}</p>
      </div>
    </div>
    <button id="fun-facts-refresh" class="button ghost" type="button" style="margin-top: 12px; width: 100%;">Show Another</button>
  `;
  
  // Add refresh button handler
  const refreshBtn = document.getElementById('fun-facts-refresh');
  if (refreshBtn) {
    refreshBtn.addEventListener('click', () => renderFunFacts(bill));
  }
}
