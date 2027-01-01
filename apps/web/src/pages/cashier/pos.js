import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import {
  escapeHtml,
  money,
  minorToInput,
  parseMoneyToMinor,
  timeOnly,
  relativeTime,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
} from '../../lib/format.js';
import { pageHeader, toast, openModal, setButtonLoading, loadingBlock, errorBlock, emptyState, statusBadge, inlineAlert, copyToClipboard, pagination } from '../../components/ui.js';
import { currency, reloadOn, poll } from '../../lib/helpers.js';

const TABS = [
  { key: 'unpaid', label: 'To settle' },
  { key: 'partial', label: 'Partially paid' },
  { key: 'paid', label: 'Paid' },
  { key: 'all', label: 'All orders' },
];

export default function cashierPosPage({ root }) {
  const state = {
    session: null,
    sessionPayments: [],
    sessionLoaded: false,
    sessionError: '',
    orders: [],
    ordersLoaded: false,
    ordersError: '',
    tab: 'unpaid',
    search: '',
    page: 1,
    pages: 1,
    total: 0,
    destroyed: false,
    openPaymentOrderId: null,
  };

  const mountLayout = () => {
    root.innerHTML = `
      ${pageHeader({
        title: 'POS & cash',
        subtitle: `${store.branch()?.name || 'Branch'} · settle orders and reconcile the cash drawer`,
        actions: `<button type="button" id="pos-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}
      <div id="pos-session" class="mb-5"></div>
      <section class="card overflow-hidden">
        <div class="flex flex-col gap-3 border-b border-line px-4 py-4 sm:px-5 lg:flex-row lg:items-center lg:justify-between">
          <div class="segmented no-scrollbar max-w-full overflow-x-auto" id="pos-tabs">
            ${TABS.map((t) => `<button type="button" class="segment shrink-0 ${state.tab === t.key ? 'active' : ''}" data-tab="${t.key}">${escapeHtml(t.label)}</button>`).join('')}
          </div>
          <div class="relative w-full lg:w-72">
            <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">${ic('Search', 'h-4 w-4')}</span>
            <input id="pos-search" type="search" class="input pl-9" placeholder="Order #, guest or table…" value="${escapeHtml(state.search)}" autocomplete="off" />
          </div>
        </div>
        <div id="pos-orders"></div>
      </section>
    `;

    root.querySelector('#pos-refresh').addEventListener('click', () => {
      loadSession();
      loadOrders();
    });
    root.querySelector('#pos-tabs').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tab]');
      if (!btn || btn.dataset.tab === state.tab) return;
      state.tab = btn.dataset.tab;
      state.page = 1;
      root.querySelectorAll('#pos-tabs [data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      loadOrders();
    });
    let searchTimer = null;
    root.querySelector('#pos-search').addEventListener('input', (event) => {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(() => {
        state.search = event.target.value.trim();
        state.page = 1;
        loadOrders();
      }, 280);
    });
  };

  /* ---------------- Cash session panel ---------------- */

  const renderSession = () => {
    const box = root.querySelector('#pos-session');
    if (!box) return;
    const cur = currency();
    if (!state.sessionLoaded && !state.sessionError) {
      box.innerHTML = `<div class="card">${loadingBlock(1, 'Loading cash session…')}</div>`;
      return;
    }
    if (state.sessionError) {
      box.innerHTML = `<div class="card">${errorBlock(state.sessionError, 'data-session-retry')}</div>`;
      box.querySelector('[data-session-retry]')?.addEventListener('click', () => loadSession());
      return;
    }
    const s = state.session;
    if (!s) {
      box.innerHTML = `
        <div class="card border-warning/40">
          <div class="flex flex-col gap-4 p-5 sm:flex-row sm:items-center sm:justify-between">
            <div class="flex items-start gap-3">
              <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-warning-soft text-warning-strong">${ic('Banknote', 'h-5 w-5')}</span>
              <div>
                <h2 class="text-sm font-semibold text-ink">No cash session is open</h2>
                <p class="mt-0.5 text-sm text-muted">Open a cash session with your starting float before taking cash payments.</p>
              </div>
            </div>
            <form id="pos-open-form" class="flex items-end gap-2" novalidate>
              <div>
                <label class="label" for="pos-open-float">Opening float (${escapeHtml(cur)})</label>
                <input id="pos-open-float" type="text" inputmode="decimal" class="input w-36" placeholder="0.00" value="" autocomplete="off" />
              </div>
              <button type="submit" id="pos-open-btn" class="btn-primary">${ic('Play', 'h-4 w-4')}Open session</button>
            </form>
          </div>
        </div>
      `;
      const form = box.querySelector('#pos-open-form');
      form.addEventListener('submit', async (event) => {
        event.preventDefault();
        const btn = box.querySelector('#pos-open-btn');
        const floatMinor = parseMoneyToMinor(box.querySelector('#pos-open-float').value);
        btn.dataset.loadingLabel = 'Opening…';
        setButtonLoading(btn, true);
        try {
          const res = await api.post('/cash-sessions', { openingFloatMinor: floatMinor });
          state.session = { ...res.session, expectedCashMinor: res.session.expectedCashMinor ?? res.session.openingFloatMinor };
          state.sessionPayments = [];
          toast(`Cash session opened with ${money(floatMinor, cur)} float`, 'success');
          renderSession();
          renderOrders();
        } catch (err) {
          setButtonLoading(btn, false);
          toast(errorMessage(err), 'error');
        }
      });
      return;
    }

    const expected = s.expectedCashMinor ?? s.openingFloatMinor + (s.cashPaymentsMinor || 0);
    box.innerHTML = `
      <div class="card overflow-hidden border-primary/30">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line bg-primary-soft/40 px-5 py-3.5">
          <div class="flex items-center gap-2.5">
            <span class="flex h-8 w-8 items-center justify-center rounded-xl bg-primary text-white">${ic('Banknote', 'h-4 w-4')}</span>
            <div>
              <p class="text-sm font-semibold text-ink">Cash session open</p>
              <p class="text-xs text-muted">Opened ${escapeHtml(timeOnly(s.openedAt, store.tenant?.timezone))} · ${escapeHtml(relativeTime(s.openedAt))}</p>
            </div>
          </div>
          <button type="button" id="pos-close-session" class="btn-secondary btn-sm">${ic('Lock', 'h-4 w-4')}Close session</button>
        </div>
        <div class="grid grid-cols-2 gap-4 p-5 lg:grid-cols-4">
          <div>
            <p class="stat-label">Opening float</p>
            <p class="stat-value !text-xl">${escapeHtml(money(s.openingFloatMinor, cur))}</p>
          </div>
          <div>
            <p class="stat-label">Cash collected</p>
            <p class="stat-value !text-xl text-primary-strong">${escapeHtml(money(s.cashPaymentsMinor ?? 0, cur))}</p>
            <p class="mt-1 text-xs text-muted">${s.paymentsCount ?? 0} payment${(s.paymentsCount ?? 0) === 1 ? '' : 's'}</p>
          </div>
          <div>
            <p class="stat-label">Expected in drawer</p>
            <p class="stat-value !text-xl">${escapeHtml(money(expected, cur))}</p>
          </div>
          <div class="col-span-2 lg:col-span-1">
            <p class="stat-label">Last payments</p>
            ${
              state.sessionPayments.length
                ? `<ul class="mt-1.5 space-y-1 text-xs">
                    ${state.sessionPayments
                      .slice(0, 4)
                      .map((p) => `<li class="flex justify-between gap-2 text-muted"><span class="truncate">${escapeHtml(p.orderNumber || 'Order')} · ${escapeHtml(timeOnly(p.createdAt, store.tenant?.timezone))}</span><span class="font-semibold tabular-nums text-ink">${escapeHtml(money(p.amountMinor, cur))}</span></li>`)
                      .join('')}
                  </ul>`
                : `<p class="mt-1.5 text-xs text-muted">No payments yet in this session.</p>`
            }
          </div>
        </div>
      </div>
    `;
    box.querySelector('#pos-close-session').addEventListener('click', () => openCloseSessionModal(s));
  };

  async function loadSession() {
    try {
      const res = await api.get('/cash-sessions/current');
      if (state.destroyed) return;
      state.session = res.session || null;
      state.sessionPayments = res.payments || [];
      state.sessionError = '';
    } catch (err) {
      if (state.destroyed) return;
      state.sessionError = errorMessage(err);
    }
    state.sessionLoaded = true;
    if (!state.destroyed) renderSession();
  }

  /* ---------------- Orders list ---------------- */

  const canPay = (order) => order.status !== 'cancelled' && order.paymentStatus !== 'paid';

  const renderOrders = () => {
    const box = root.querySelector('#pos-orders');
    if (!box) return;
    const cur = currency();
    if (!state.ordersLoaded && !state.ordersError) {
      box.innerHTML = loadingBlock(5, 'Loading orders…');
      return;
    }
    if (state.ordersError) {
      box.innerHTML = errorBlock(state.ordersError, 'data-orders-retry');
      box.querySelector('[data-orders-retry]')?.addEventListener('click', () => loadOrders());
      return;
    }
    if (!state.orders.length) {
      box.innerHTML = emptyState({
        icon: 'Receipt',
        title: state.tab === 'unpaid' ? 'Nothing to settle' : 'No orders in this view',
        text: state.search ? `No orders match “${state.search}”.` : 'Orders will appear here as soon as guests or waiters send them.',
      });
      return;
    }
    box.innerHTML = `
      <div class="overflow-x-auto">
        <table class="data-table">
          <thead>
            <tr>
              <th>Order</th>
              <th>Placed</th>
              <th class="text-right">Total</th>
              <th class="text-right">Paid</th>
              <th class="text-right">Outstanding</th>
              <th>Status</th>
              <th class="text-right">Actions</th>
            </tr>
          </thead>
          <tbody>
            ${state.orders
              .map((order) => {
                const outstanding = Math.max(0, order.totalMinor - order.paidMinor);
                const payMeta = PAYMENT_STATUS_META[order.paymentStatus] || PAYMENT_STATUS_META.unpaid;
                const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.pending;
                const activeItems = (order.items || []).filter((i) => i.status !== 'cancelled');
                return `<tr class="${order.status === 'cancelled' ? 'opacity-60' : ''}">
                  <td>
                    <div class="flex items-center gap-2">
                      <span class="font-mono text-xs font-bold text-ink">${escapeHtml(order.orderNumber)}</span>
                      ${order.billRequestedAt && order.paymentStatus !== 'paid' ? `<span class="badge-danger !px-2 !py-0 !text-[10px]">Bill asked</span>` : ''}
                    </div>
                    <p class="mt-0.5 text-xs text-muted">Table ${escapeHtml(order.tableName || '—')} · ${order.source === 'qr' ? 'QR' : 'Waiter'}${order.customerName ? ` · ${escapeHtml(order.customerName)}` : ''}</p>
                  </td>
                  <td class="whitespace-nowrap text-xs text-muted">
                    <span class="block font-medium text-ink">${escapeHtml(timeOnly(order.createdAt, store.tenant?.timezone))}</span>
                    ${escapeHtml(relativeTime(order.createdAt))}
                  </td>
                  <td class="text-right font-semibold tabular-nums">${escapeHtml(money(order.totalMinor, cur))}</td>
                  <td class="text-right tabular-nums text-muted">${escapeHtml(money(order.paidMinor, cur))}</td>
                  <td class="text-right font-semibold tabular-nums ${outstanding > 0 ? 'text-danger-strong' : 'text-primary-strong'}">${escapeHtml(money(outstanding, cur))}</td>
                  <td>
                    <div class="flex flex-wrap gap-1">
                      ${statusBadge(statusMeta)}
                      ${statusBadge(payMeta)}
                    </div>
                    <p class="mt-1 text-[11px] text-subtle">${activeItems.length} item${activeItems.length === 1 ? '' : 's'}</p>
                  </td>
                  <td>
                    <div class="flex items-center justify-end gap-1.5">
                      ${canPay(order) ? `<button type="button" class="btn-primary btn-sm" data-pay="${escapeHtml(order.id)}">${ic('Banknote', 'h-3.5 w-3.5')}Pay</button>` : ''}
                      <button type="button" class="btn-secondary btn-sm" data-receipt="${escapeHtml(order.id)}" title="View receipt" aria-label="View receipt for ${escapeHtml(order.orderNumber)}">${ic('Receipt', 'h-3.5 w-3.5')}</button>
                      ${
                        store.canFeature('printing')
                          ? `<button type="button" class="btn-secondary btn-sm" data-print="${escapeHtml(order.id)}" title="Print receipt" aria-label="Print receipt for ${escapeHtml(order.orderNumber)}">${ic('Printer', 'h-3.5 w-3.5')}</button>`
                          : ''
                      }
                    </div>
                  </td>
                </tr>`;
              })
              .join('')}
          </tbody>
        </table>
      </div>
      ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-pos-page' })}
    `;

    box.querySelectorAll('[data-pay]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const order = state.orders.find((o) => String(o.id) === String(btn.dataset.pay));
        if (order) openPaymentModal(order);
      }),
    );
    box.querySelectorAll('[data-receipt]').forEach((btn) => btn.addEventListener('click', () => openReceiptModal(btn.dataset.receipt)));
    box.querySelectorAll('[data-print]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const original = btn.innerHTML;
        btn.innerHTML = ic('Loader2', 'h-3.5 w-3.5 animate-ring');
        try {
          await api.post(`/orders/${btn.dataset.print}/print`, { type: 'receipt' });
          toast('Receipt sent to the print queue', 'success');
        } catch (err) {
          toast(errorMessage(err), 'error');
        }
        btn.disabled = false;
        btn.innerHTML = original;
      }),
    );
    box.querySelectorAll('[data-pos-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.posPage);
        if (next >= 1 && next <= state.pages && next !== state.page) {
          state.page = next;
          loadOrders();
        }
      }),
    );
  };

  async function loadOrders() {
    try {
      const query = { limit: 100, page: state.page };
      if (state.tab !== 'all') query.paymentStatus = state.tab;
      if (state.search) query.search = state.search;
      const res = await api.get('/orders', query);
      if (state.destroyed) return;
      let orders = res.orders || [];
      if (state.tab !== 'all') orders = orders.filter((o) => o.status !== 'cancelled');
      state.orders = orders;
      state.total = res.total || 0;
      state.pages = res.pages || 1;
      state.page = res.page || 1;
      state.ordersError = '';
    } catch (err) {
      if (state.destroyed) return;
      state.ordersError = errorMessage(err);
    }
    state.ordersLoaded = true;
    if (!state.destroyed) renderOrders();
  }

  /* ---------------- Payment modal ---------------- */

  function openPaymentModal(order) {
    const cur = currency();
    const outstanding = Math.max(0, order.totalMinor - order.paidMinor);
    const hasSession = Boolean(state.session);
    openModal({
      title: `Take payment · ${order.orderNumber}`,
      subtitle: `Table ${order.tableName || '—'} · ${order.customerName || 'Guest'}`,
      size: 'md',
      body: `
        <div class="space-y-4">
          <div class="grid grid-cols-3 gap-2 text-center">
            <div class="rounded-xl border border-line bg-surface2/60 px-2 py-2.5">
              <p class="text-[11px] text-muted">Total</p>
              <p class="mt-0.5 text-sm font-bold tabular-nums text-ink">${escapeHtml(money(order.totalMinor, cur))}</p>
            </div>
            <div class="rounded-xl border border-line bg-surface2/60 px-2 py-2.5">
              <p class="text-[11px] text-muted">Paid</p>
              <p class="mt-0.5 text-sm font-bold tabular-nums text-primary-strong">${escapeHtml(money(order.paidMinor, cur))}</p>
            </div>
            <div class="rounded-xl border border-primary/30 bg-primary-soft/50 px-2 py-2.5">
              <p class="text-[11px] text-muted">Outstanding</p>
              <p class="mt-0.5 text-sm font-bold tabular-nums text-ink">${escapeHtml(money(outstanding, cur))}</p>
            </div>
          </div>

          ${!hasSession ? inlineAlert('Open a cash session before recording cash payments. Close this dialog and open a session first.', 'warning') : ''}

          <form id="pay-form" class="space-y-3.5" novalidate>
            <div>
              <div class="flex items-center justify-between">
                <label class="label" for="pay-amount">Amount received (${escapeHtml(cur)})</label>
                <button type="button" id="pay-full" class="text-xs font-semibold text-primary-strong underline-offset-2 hover:underline">Full outstanding amount</button>
              </div>
              <input id="pay-amount" type="text" inputmode="decimal" class="input text-lg font-semibold tabular-nums" value="${escapeHtml(minorToInput(outstanding))}" autocomplete="off" ${hasSession ? '' : 'disabled'} />
              <p class="hint">Partial cash payments are allowed. The order stays partially paid until the balance reaches zero.</p>
            </div>
            <div>
              <label class="label">Payment method</label>
              <div class="flex items-center gap-2 rounded-xl border border-line bg-surface2/60 px-3.5 py-2.5 text-sm">
                ${ic('Banknote', 'h-4 w-4 text-primary-strong')}
                <span class="font-medium text-ink">Cash</span>
                <span class="ml-auto badge-neutral">Only method available</span>
              </div>
              <p class="hint">Card and mobile-money providers are not integrated in this version — never mark a card payment as cash.</p>
            </div>
            <div>
              <label class="label" for="pay-note">Note <span class="font-normal text-muted">(optional)</span></label>
              <input id="pay-note" type="text" maxlength="200" class="input" placeholder="e.g. Guest paid with 50 note" autocomplete="off" ${hasSession ? '' : 'disabled'} />
            </div>
          </form>
        </div>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="button" id="pay-submit" class="btn-primary" ${hasSession ? '' : 'disabled'}>${ic('CheckCircle2', 'h-4 w-4')}Record cash payment</button>
      `,
      onMount: ({ el, close }) => {
        const amountInput = el.querySelector('#pay-amount');
        const submitBtn = el.querySelector('#pay-submit');
        el.querySelector('#pay-full').addEventListener('click', () => {
          amountInput.value = minorToInput(outstanding);
          amountInput.focus();
        });
        submitBtn.addEventListener('click', async () => {
          const amountMinor = parseMoneyToMinor(amountInput.value);
          if (amountMinor <= 0) {
            toast('Enter a payment amount greater than zero', 'warning');
            amountInput.focus();
            return;
          }
          if (amountMinor > outstanding) {
            toast(`${money(amountMinor, cur)} is more than the outstanding balance of ${money(outstanding, cur)}`, 'warning');
            amountInput.focus();
            return;
          }
          submitBtn.dataset.loadingLabel = 'Recording…';
          setButtonLoading(submitBtn, true);
          try {
            const res = await api.post(`/orders/${order.id}/payments`, {
              amountMinor,
              method: 'cash',
              note: el.querySelector('#pay-note').value.trim(),
            });
            const updated = res.order;
            toast(updated.paymentStatus === 'paid' ? `Order ${updated.orderNumber} is fully paid` : `Partial payment recorded — ${money(updated.totalMinor - updated.paidMinor, cur)} still outstanding`, 'success');
            close();
            await Promise.all([loadSession(), loadOrders()]);
          } catch (err) {
            setButtonLoading(submitBtn, false);
            if (err?.code === 'NO_CASH_SESSION') {
              toast('Open a cash session before taking payments', 'warning');
              close();
              await loadSession();
            } else if (err?.code === 'AMOUNT_EXCEEDS_BALANCE' && err.details?.outstandingMinor !== undefined) {
              amountInput.value = minorToInput(err.details.outstandingMinor);
              toast(`Balance changed — outstanding is now ${money(err.details.outstandingMinor, cur)}`, 'warning');
            } else {
              toast(errorMessage(err), 'error');
            }
          }
        });
      },
    });
  }

  /* ---------------- Receipt modal ---------------- */

  function openReceiptModal(orderId) {
    const printing = store.canFeature('printing');
    openModal({
      title: 'Receipt preview',
      subtitle: 'Loading receipt…',
      size: 'md',
      body: loadingBlock(5),
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Close</button>
        <button type="button" id="rc-copy" class="btn-secondary" disabled>${ic('Copy', 'h-4 w-4')}Copy text</button>
        ${printing ? `<button type="button" id="rc-print" class="btn-primary" disabled>${ic('Printer', 'h-4 w-4')}Send to printer</button>` : ''}
      `,
      onMount: ({ el, close }) => {
        const body = el.querySelector('.modal-body');
        const subtitle = el.querySelector('h2 + p');
        const copyBtn = el.querySelector('#rc-copy');
        const printBtn = el.querySelector('#rc-print');
        let receiptText = '';
        api
          .get(`/receipts/order/${orderId}`)
          .then((res) => {
            if (!el.isConnected) return;
            receiptText = res.receipt?.text || '';
            if (subtitle) subtitle.textContent = `${res.tenant?.name || ''} · ${res.branch?.name || ''}`;
            body.innerHTML = `
              <div class="rounded-2xl border border-line bg-white p-4 text-slate-900 shadow-soft">
                <pre class="max-h-[52vh] overflow-auto whitespace-pre-wrap break-words font-mono text-[12px] leading-relaxed">${escapeHtml(receiptText)}</pre>
              </div>
              <p class="mt-3 text-xs text-muted">${ic('Info', 'mr-1 inline h-3.5 w-3.5 align-[-3px]')}This is a text preview of the thermal receipt. ${
                printing ? 'Sending to printer queues it for your print agent.' : 'Printer integration is not included in your current plan.'
              }</p>
            `;
            copyBtn.disabled = false;
            copyBtn.addEventListener('click', () => copyToClipboard(receiptText, 'Receipt copied'));
            if (printBtn) {
              printBtn.disabled = false;
              printBtn.addEventListener('click', async () => {
                printBtn.dataset.loadingLabel = 'Queueing…';
                setButtonLoading(printBtn, true);
                try {
                  await api.post(`/orders/${orderId}/print`, { type: 'receipt' });
                  toast('Receipt added to the print queue', 'success');
                  close();
                } catch (err) {
                  setButtonLoading(printBtn, false);
                  toast(errorMessage(err), 'error');
                }
              });
            }
          })
          .catch((err) => {
            if (!el.isConnected) return;
            body.innerHTML = errorBlock(errorMessage(err));
          });
      },
    });
  }

  /* ---------------- Close session modal ---------------- */

  function openCloseSessionModal(session) {
    const cur = currency();
    const expected = session.expectedCashMinor ?? session.openingFloatMinor + (session.cashPaymentsMinor || 0);
    openModal({
      title: 'Close cash session',
      subtitle: `Opened ${timeOnly(session.openedAt, store.tenant?.timezone)} · ${session.paymentsCount ?? state.sessionPayments.length} cash payment(s)`,
      size: 'md',
      body: `
        <div class="space-y-4">
          <div class="grid grid-cols-2 gap-2 text-center">
            <div class="rounded-xl border border-line bg-surface2/60 px-3 py-2.5">
              <p class="text-[11px] text-muted">Opening float</p>
              <p class="mt-0.5 text-sm font-bold tabular-nums text-ink">${escapeHtml(money(session.openingFloatMinor, cur))}</p>
            </div>
            <div class="rounded-xl border border-line bg-surface2/60 px-3 py-2.5">
              <p class="text-[11px] text-muted">Cash collected</p>
              <p class="mt-0.5 text-sm font-bold tabular-nums text-ink">${escapeHtml(money(session.cashPaymentsMinor ?? 0, cur))}</p>
            </div>
          </div>
          <div class="flex items-center justify-between rounded-xl border border-primary/30 bg-primary-soft/50 px-4 py-3">
            <span class="text-sm font-medium text-ink">Expected in drawer</span>
            <span class="text-lg font-bold tabular-nums text-ink">${escapeHtml(money(expected, cur))}</span>
          </div>
          <div>
            <label class="label" for="close-counted">Counted cash in drawer (${escapeHtml(cur)})</label>
            <input id="close-counted" type="text" inputmode="decimal" class="input text-lg font-semibold tabular-nums" value="${escapeHtml(minorToInput(expected))}" autocomplete="off" />
            <p id="close-variance" class="mt-2 text-sm font-medium text-primary-strong"></p>
          </div>
          <div>
            <label class="label" for="close-note">Note <span class="font-normal text-muted">(optional)</span></label>
            <textarea id="close-note" class="textarea" rows="2" maxlength="300" placeholder="Explain any difference between expected and counted cash"></textarea>
          </div>
        </div>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Keep session open</button>
        <button type="button" id="close-submit" class="btn-danger">${ic('Lock', 'h-4 w-4')}Close session</button>
      `,
      onMount: ({ el, close }) => {
        const countedInput = el.querySelector('#close-counted');
        const variance = el.querySelector('#close-variance');
        const submitBtn = el.querySelector('#close-submit');
        const updateVariance = () => {
          const counted = parseMoneyToMinor(countedInput.value);
          const diff = counted - expected;
          if (diff === 0) {
            variance.className = 'mt-2 text-sm font-medium text-primary-strong';
            variance.textContent = 'Drawer balances exactly.';
          } else if (diff > 0) {
            variance.className = 'mt-2 text-sm font-medium text-info';
            variance.textContent = `Over by ${money(diff, cur)}`;
          } else {
            variance.className = 'mt-2 text-sm font-medium text-danger-strong';
            variance.textContent = `Short by ${money(Math.abs(diff), cur)}`;
          }
        };
        countedInput.addEventListener('input', updateVariance);
        updateVariance();
        submitBtn.addEventListener('click', async () => {
          const countedCashMinor = parseMoneyToMinor(countedInput.value);
          submitBtn.dataset.loadingLabel = 'Closing…';
          setButtonLoading(submitBtn, true);
          try {
            const res = await api.post(`/cash-sessions/${session.id}/close`, {
              countedCashMinor,
              note: el.querySelector('#close-note').value.trim(),
            });
            const diff = res.session?.differenceMinor ?? countedCashMinor - expected;
            toast(diff === 0 ? 'Cash session closed — drawer balanced' : `Cash session closed — difference ${money(diff, cur)}`, diff === 0 ? 'success' : 'warning');
            close();
            await Promise.all([loadSession(), loadOrders()]);
          } catch (err) {
            setButtonLoading(submitBtn, false);
            toast(errorMessage(err), 'error');
          }
        });
      },
    });
  }

  mountLayout();
  renderSession();
  renderOrders();
  loadSession();
  loadOrders();

  const offLive = reloadOn(['order:created', 'order:updated', 'order:item-updated', 'order:served', 'order:cancelled', 'payment:created'], () => {
    loadSession();
    loadOrders();
  }, 500);
  const stopPoll = poll(() => {
    loadSession();
    loadOrders();
  }, 30000);

  return () => {
    state.destroyed = true;
    offLive();
    stopPoll();
  };
}
