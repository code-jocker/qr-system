import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, money, dateTime, timeOnly, relativeTime } from '../../lib/format.js';
import { pageHeader, toast, openModal, loadingBlock, errorBlock, emptyState, pagination, inlineAlert, statusBadge } from '../../components/ui.js';
import { currency, reloadOn, todayInput } from '../../lib/helpers.js';

const SESSION_STATUS = {
  open: { label: 'Open', cls: 'badge-primary' },
  closed: { label: 'Closed', cls: 'badge-neutral' },
};

export default function managerPaymentsPage({ root }) {
  const state = {
    tab: 'payments',
    payments: [],
    paymentsLoaded: false,
    paymentsError: '',
    page: 1,
    pages: 1,
    total: 0,
    from: '',
    to: '',
    sessions: [],
    sessionsLoaded: false,
    sessionsError: '',
    currentSession: null,
    destroyed: false,
  };

  const queryForPayments = () => {
    const q = { page: state.page, limit: 25 };
    if (state.from) q.from = new Date(`${state.from}T00:00:00`).toISOString();
    if (state.to) q.to = new Date(`${state.to}T23:59:59.999`).toISOString();
    return q;
  };

  const renderShell = () => {
    const cur = currency();
    const current = state.currentSession;
    root.innerHTML = `
      ${pageHeader({
        title: 'Payments & cash',
        subtitle: `${store.branch()?.name || 'Branch'} · cash payments and drawer sessions`,
        actions: `<button type="button" id="pay-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}

      ${
        current
          ? `<div class="mb-5 flex flex-col gap-3 rounded-2xl border border-primary/30 bg-primary-soft/40 px-4 py-3.5 sm:flex-row sm:items-center sm:justify-between">
              <div class="flex items-center gap-3">
                <span class="flex h-9 w-9 items-center justify-center rounded-xl bg-primary text-white">${ic('Banknote', 'h-4 w-4')}</span>
                <div>
                  <p class="text-sm font-semibold text-ink">Cash session open — expected ${escapeHtml(money(current.expectedCashMinor ?? current.openingFloatMinor + (current.cashPaymentsMinor || 0), cur))} in drawer</p>
                  <p class="text-xs text-muted">Opened ${escapeHtml(relativeTime(current.openedAt))} · float ${escapeHtml(money(current.openingFloatMinor, cur))} · collected ${escapeHtml(money(current.cashPaymentsMinor ?? 0, cur))}</p>
                </div>
              </div>
              <a href="/cashier" class="btn-secondary btn-sm shrink-0">${ic('CreditCard', 'h-4 w-4')}Open POS</a>
            </div>`
          : `<div class="mb-5">${inlineAlert('No cash session is open in this branch. Cash payments cannot be recorded until the cashier opens a session. <a href="/cashier" class="font-semibold underline underline-offset-2">Go to cashier POS</a>', 'warning')}</div>`
      }

      <div class="mb-4 flex items-center justify-between gap-3">
        <div class="segmented" id="pay-tabs">
          <button type="button" class="segment ${state.tab === 'payments' ? 'active' : ''}" data-tab="payments">${ic('Receipt', 'h-3.5 w-3.5')}Payments</button>
          <button type="button" class="segment ${state.tab === 'sessions' ? 'active' : ''}" data-tab="sessions">${ic('Wallet', 'h-3.5 w-3.5')}Cash sessions</button>
        </div>
      </div>

      <div id="pay-panel"></div>
    `;

    root.querySelector('#pay-refresh').addEventListener('click', () => {
      loadCurrent();
      if (state.tab === 'payments') loadPayments(true);
      else loadSessions(true);
    });
    root.querySelector('#pay-tabs').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tab]');
      if (!btn || btn.dataset.tab === state.tab) return;
      state.tab = btn.dataset.tab;
      root.querySelectorAll('#pay-tabs [data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      renderPanel();
    });
  };

  const renderPaymentsPanel = () => {
    const panel = root.querySelector('#pay-panel');
    if (!panel) return;
    const cur = currency();
    if (!state.paymentsLoaded && !state.paymentsError) {
      panel.innerHTML = `<div class="card">${loadingBlock(5)}</div>`;
      return;
    }
    panel.innerHTML = `
      <section class="card mb-4 p-4 sm:p-5">
        <form id="pay-filters" class="flex flex-wrap items-end gap-3" novalidate>
          <div>
            <label class="label" for="pay-from">From</label>
            <input id="pay-from" type="date" class="input" value="${escapeHtml(state.from)}" max="${todayInput(1)}" />
          </div>
          <div>
            <label class="label" for="pay-to">To</label>
            <input id="pay-to" type="date" class="input" value="${escapeHtml(state.to)}" max="${todayInput(1)}" />
          </div>
          <button type="submit" class="btn-primary btn-sm">${ic('Filter', 'h-4 w-4')}Apply</button>
          <button type="button" id="pay-clear" class="btn-ghost btn-sm">Clear</button>
        </form>
      </section>
      <section class="card overflow-hidden">
        ${
          state.paymentsError
            ? errorBlock(state.paymentsError, 'data-pay-retry')
            : !state.payments.length
              ? emptyState({ icon: 'Banknote', title: 'No payments in this period', text: 'Cash payments recorded at the cashier appear here with their drawer session.' })
              : `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Time</th><th>Order</th><th>Table</th><th>Method</th><th>Note</th><th class="text-right">Amount</th></tr></thead>
                    <tbody>
                      ${state.payments
                        .map(
                          (p) => `<tr>
                            <td class="whitespace-nowrap text-xs text-muted">
                              <span class="block font-medium text-ink">${escapeHtml(timeOnly(p.createdAt, store.tenant?.timezone))}</span>
                              ${escapeHtml(relativeTime(p.createdAt))}
                            </td>
                            <td><span class="font-mono text-xs font-bold text-ink">${escapeHtml(p.orderNumber || '—')}</span></td>
                            <td class="text-sm">${escapeHtml(p.tableName || '—')}</td>
                            <td><span class="badge-primary">${escapeHtml(String(p.method || 'cash').toUpperCase())}</span></td>
                            <td class="max-w-[220px] truncate text-xs text-muted">${escapeHtml(p.note || '—')}</td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(p.amountMinor, cur))}</td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>
                ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-pay-page' })}`
        }
      </section>
    `;
    const form = panel.querySelector('#pay-filters');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      state.from = form.querySelector('#pay-from').value;
      state.to = form.querySelector('#pay-to').value;
      state.page = 1;
      loadPayments(true);
    });
    panel.querySelector('#pay-clear')?.addEventListener('click', () => {
      state.from = '';
      state.to = '';
      state.page = 1;
      loadPayments(true);
    });
    panel.querySelector('[data-pay-retry]')?.addEventListener('click', () => loadPayments(true));
    panel.querySelectorAll('[data-pay-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.payPage);
        if (next >= 1 && next <= state.pages && next !== state.page) {
          state.page = next;
          loadPayments(true);
        }
      }),
    );
  };

  async function loadPayments(showSpinner = false) {
    if (showSpinner) {
      state.paymentsLoaded = false;
      renderPaymentsPanel();
    }
    try {
      const res = await api.get('/payments', queryForPayments());
      if (state.destroyed) return;
      state.payments = res.payments || [];
      state.total = res.total || 0;
      state.page = res.page || 1;
      state.pages = res.pages || 1;
      state.paymentsError = '';
    } catch (err) {
      if (state.destroyed) return;
      state.paymentsError = errorMessage(err);
    }
    state.paymentsLoaded = true;
    if (!state.destroyed && state.tab === 'payments') renderPaymentsPanel();
  }

  const renderSessionsPanel = () => {
    const panel = root.querySelector('#pay-panel');
    if (!panel) return;
    const cur = currency();
    if (!state.sessionsLoaded && !state.sessionsError) {
      panel.innerHTML = `<div class="card">${loadingBlock(4)}</div>`;
      return;
    }
    panel.innerHTML = `
      <section class="card overflow-hidden">
        ${
          state.sessionsError
            ? errorBlock(state.sessionsError, 'data-ses-retry')
            : !state.sessions.length
              ? emptyState({ icon: 'Wallet', title: 'No cash sessions yet', text: 'Sessions are opened by the cashier with the starting float of the day.' })
              : `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Opened</th><th>Closed</th><th>Status</th><th class="text-right">Float</th><th class="text-right">Cash in</th><th class="text-right">Expected</th><th class="text-right">Counted</th><th class="text-right">Difference</th><th class="text-right"></th></tr></thead>
                    <tbody>
                      ${state.sessions
                        .map((s) => {
                          const expected = s.status === 'closed' ? s.expectedCashMinor : s.liveExpectedCashMinor;
                          const diff = s.status === 'closed' ? s.differenceMinor : null;
                          return `<tr>
                            <td class="whitespace-nowrap text-xs">
                              <span class="block font-medium text-ink">${escapeHtml(dateTime(s.openedAt, store.tenant?.timezone))}</span>
                              <span class="text-muted">${escapeHtml(relativeTime(s.openedAt))}</span>
                            </td>
                            <td class="whitespace-nowrap text-xs text-muted">${s.closedAt ? escapeHtml(dateTime(s.closedAt, store.tenant?.timezone)) : '—'}</td>
                            <td>${statusBadge(SESSION_STATUS[s.status] || SESSION_STATUS.closed)}</td>
                            <td class="text-right tabular-nums">${escapeHtml(money(s.openingFloatMinor, cur))}</td>
                            <td class="text-right tabular-nums text-muted">${escapeHtml(money(s.cashPaymentsMinor || 0, cur))} <span class="text-[11px] text-subtle">(${s.paymentsCount || 0})</span></td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(expected ?? 0, cur))}</td>
                            <td class="text-right tabular-nums text-muted">${s.countedCashMinor === null || s.countedCashMinor === undefined ? '—' : escapeHtml(money(s.countedCashMinor, cur))}</td>
                            <td class="text-right tabular-nums ${
                              diff === null || diff === undefined ? 'text-muted' : diff === 0 ? 'text-primary-strong' : diff > 0 ? 'text-info' : 'font-semibold text-danger-strong'
                            }">${diff === null || diff === undefined ? '—' : escapeHtml(`${diff > 0 ? '+' : ''}${money(diff, cur)}`)}</td>
                            <td class="text-right"><button type="button" class="btn-secondary btn-sm" data-session-view="${escapeHtml(s.id)}">${ic('Eye', 'h-3.5 w-3.5')}View</button></td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
        }
      </section>
    `;
    panel.querySelector('[data-ses-retry]')?.addEventListener('click', () => loadSessions(true));
    panel.querySelectorAll('[data-session-view]').forEach((btn) => btn.addEventListener('click', () => openSessionModal(btn.dataset.sessionView)));
  };

  async function loadSessions(showSpinner = false) {
    if (showSpinner) {
      state.sessionsLoaded = false;
      renderSessionsPanel();
    }
    try {
      const res = await api.get('/cash-sessions');
      if (state.destroyed) return;
      state.sessions = res.sessions || [];
      state.sessionsError = '';
    } catch (err) {
      if (state.destroyed) return;
      state.sessionsError = errorMessage(err);
    }
    state.sessionsLoaded = true;
    if (!state.destroyed && state.tab === 'sessions') renderSessionsPanel();
  }

  async function loadCurrent() {
    try {
      const res = await api.get('/cash-sessions/current');
      if (state.destroyed) return;
      state.currentSession = res.session || null;
    } catch {
      state.currentSession = null;
    }
    if (!state.destroyed) renderShell();
  }

  function openSessionModal(sessionId) {
    const cur = currency();
    openModal({
      title: 'Cash session',
      subtitle: 'Loading session…',
      size: 'lg',
      body: loadingBlock(4),
      footer: `<button type="button" class="btn-secondary" data-overlay-close>Close</button>`,
      onMount: ({ el }) => {
        const body = el.querySelector('.modal-body');
        const subtitle = el.querySelector('h2 + p');
        api
          .get(`/cash-sessions/${sessionId}`)
          .then((res) => {
            if (!el.isConnected) return;
            const s = res.session;
            const payments = res.payments || [];
            const expected = s.expectedCashMinor ?? s.openingFloatMinor + (s.cashPaymentsMinor || 0);
            if (subtitle) subtitle.textContent = `${dateTime(s.openedAt, store.tenant?.timezone)}${s.closedAt ? ` → ${dateTime(s.closedAt, store.tenant?.timezone)}` : ' · still open'}`;
            body.innerHTML = `
              <div class="space-y-4">
                <div class="flex items-center gap-2">${statusBadge(SESSION_STATUS[s.status] || SESSION_STATUS.closed)}
                  ${s.differenceMinor !== null && s.differenceMinor !== undefined ? `<span class="${s.differenceMinor === 0 ? 'badge-primary' : s.differenceMinor > 0 ? 'badge-info' : 'badge-danger'}">Difference ${escapeHtml(`${s.differenceMinor > 0 ? '+' : ''}${money(s.differenceMinor, cur)}`)}</span>` : ''}
                </div>
                <div class="grid grid-cols-2 gap-2 sm:grid-cols-3">
                  ${[
                    ['Opening float', money(s.openingFloatMinor, cur)],
                    ['Cash collected', money(s.cashPaymentsMinor || 0, cur)],
                    ['Expected', money(expected ?? 0, cur)],
                    ['Counted', s.countedCashMinor === null || s.countedCashMinor === undefined ? '—' : money(s.countedCashMinor, cur)],
                    ['Payments', String(s.paymentsCount ?? payments.length)],
                    ['Note', s.note || '—'],
                  ]
                    .map(
                      ([label, value]) => `<div class="rounded-xl border border-line bg-surface2/60 px-3 py-2.5">
                        <p class="text-[11px] font-medium text-muted">${label}</p>
                        <p class="mt-0.5 truncate text-sm font-semibold text-ink">${escapeHtml(value)}</p>
                      </div>`,
                    )
                    .join('')}
                </div>
                <div>
                  <h3 class="mb-2 text-sm font-semibold text-ink">Payments in this session (${payments.length})</h3>
                  ${
                    payments.length
                      ? `<ul class="divide-y divide-line rounded-xl border border-line">
                          ${payments
                            .map(
                              (p) => `<li class="flex items-center justify-between gap-3 px-3.5 py-2.5 text-sm">
                                <div class="min-w-0">
                                  <p class="font-mono text-xs font-semibold text-ink">${escapeHtml(p.orderNumber || 'Order')}</p>
                                  <p class="text-[11px] text-muted">${escapeHtml(timeOnly(p.createdAt, store.tenant?.timezone))} · Table ${escapeHtml(p.tableName || '—')}${p.note ? ` · ${escapeHtml(p.note)}` : ''}</p>
                                </div>
                                <span class="shrink-0 font-semibold tabular-nums text-ink">${escapeHtml(money(p.amountMinor, cur))}</span>
                              </li>`,
                            )
                            .join('')}
                        </ul>`
                      : `<p class="rounded-xl border border-dashed border-line px-3 py-3 text-sm text-muted">No payments recorded in this session.</p>`
                  }
                </div>
              </div>
            `;
          })
          .catch((err) => {
            if (!el.isConnected) return;
            body.innerHTML = errorBlock(errorMessage(err));
          });
      },
    });
  }

  const renderPanel = () => {
    if (state.tab === 'payments') {
      renderPaymentsPanel();
      loadPayments();
    } else {
      renderSessionsPanel();
      loadSessions();
    }
  };

  renderShell();
  renderPanel();
  loadCurrent();

  const offLive = reloadOn(['payment:created'], () => {
    loadCurrent();
    if (state.tab === 'payments') loadPayments();
    else loadSessions();
  }, 700);

  return () => {
    state.destroyed = true;
    offLive();
  };
}
