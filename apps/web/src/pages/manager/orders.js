import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import {
  escapeHtml,
  money,
  minorToInput,
  timeOnly,
  dateTime,
  relativeTime,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  ITEM_STATUS_META,
  STATION_META,
} from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openDrawer,
  openModal,
  confirmDialog,
  setButtonLoading,
  loadingBlock,
  errorBlock,
  emptyState,
  statusBadge,
  pagination,
  inlineAlert,
} from '../../components/ui.js';
import { currency, reloadOn, todayInput } from '../../lib/helpers.js';

export default function managerOrdersPage({ root }) {
  const state = {
    orders: [],
    total: 0,
    page: 1,
    pages: 1,
    loading: true,
    error: '',
    destroyed: false,
    drawer: null,
    filters: { status: '', paymentStatus: '', search: '', from: '', to: '' },
  };

  const printingEnabled = () => store.canFeature('printing');

  const queryFor = () => {
    const q = { page: state.page, limit: 25 };
    if (state.filters.status) q.status = state.filters.status;
    if (state.filters.paymentStatus) q.paymentStatus = state.filters.paymentStatus;
    if (state.filters.search) q.search = state.filters.search;
    if (state.filters.from) q.from = new Date(`${state.filters.from}T00:00:00`).toISOString();
    if (state.filters.to) q.to = new Date(`${state.filters.to}T23:59:59.999`).toISOString();
    return q;
  };

  const render = () => {
    const cur = currency();
    const f = state.filters;
    root.innerHTML = `
      ${pageHeader({
        title: 'Orders',
        subtitle: `${store.branch()?.name || 'Branch'} · search, inspect and reprint orders`,
        actions: `<button type="button" id="ord-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}

      <section class="card mb-5 p-4 sm:p-5">
        <form id="ord-filters" class="grid grid-cols-1 gap-3 sm:grid-cols-2 xl:grid-cols-6 xl:items-end" novalidate>
          <div class="xl:col-span-2">
            <label class="label" for="ord-search">Search</label>
            <div class="relative">
              <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">${ic('Search', 'h-4 w-4')}</span>
              <input id="ord-search" type="search" class="input pl-9" placeholder="Order #, guest or table…" value="${escapeHtml(f.search)}" autocomplete="off" />
            </div>
          </div>
          <div>
            <label class="label" for="ord-status">Status</label>
            <select id="ord-status" class="select">
              <option value="" ${!f.status ? 'selected' : ''}>All statuses</option>
              <option value="active" ${f.status === 'active' ? 'selected' : ''}>Active (pending → ready)</option>
              ${['pending', 'preparing', 'ready', 'served', 'cancelled'].map((s) => `<option value="${s}" ${f.status === s ? 'selected' : ''}>${ORDER_STATUS_META[s].label}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="label" for="ord-payment">Payment</label>
            <select id="ord-payment" class="select">
              <option value="" ${!f.paymentStatus ? 'selected' : ''}>Any payment</option>
              ${['unpaid', 'partial', 'paid'].map((s) => `<option value="${s}" ${f.paymentStatus === s ? 'selected' : ''}>${PAYMENT_STATUS_META[s].label}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="label" for="ord-from">From</label>
            <input id="ord-from" type="date" class="input" value="${escapeHtml(f.from)}" max="${todayInput(1)}" />
          </div>
          <div>
            <label class="label" for="ord-to">To</label>
            <input id="ord-to" type="date" class="input" value="${escapeHtml(f.to)}" max="${todayInput(1)}" />
          </div>
          <div class="flex gap-2 sm:col-span-2 xl:col-span-6 xl:justify-end">
            <button type="button" id="ord-clear" class="btn-ghost btn-sm">Clear filters</button>
            <button type="submit" class="btn-primary btn-sm">${ic('Filter', 'h-4 w-4')}Apply filters</button>
          </div>
        </form>
      </section>

      <section class="card overflow-hidden">
        <div id="ord-list">
          ${
            state.loading
              ? loadingBlock(6)
              : state.error
                ? errorBlock(state.error, 'data-ord-retry')
                : !state.orders.length
                  ? emptyState({ icon: 'Receipt', title: 'No orders found', text: 'Try clearing filters or widening the date range.' })
                  : `<div class="overflow-x-auto">
                      <table class="data-table">
                        <thead>
                          <tr>
                            <th>Order</th>
                            <th>Table / guest</th>
                            <th>Status</th>
                            <th class="text-right">Items</th>
                            <th class="text-right">Total</th>
                            <th class="text-right">Outstanding</th>
                            <th>Time</th>
                            <th class="text-right">Actions</th>
                          </tr>
                        </thead>
                        <tbody>
                          ${state.orders
                            .map((o) => {
                              const statusMeta = ORDER_STATUS_META[o.status] || ORDER_STATUS_META.pending;
                              const payMeta = PAYMENT_STATUS_META[o.paymentStatus] || PAYMENT_STATUS_META.unpaid;
                              const activeItems = (o.items || []).filter((i) => i.status !== 'cancelled');
                              const itemCount = activeItems.reduce((sum, i) => sum + i.quantity, 0);
                              const outstanding = Math.max(0, o.totalMinor - o.paidMinor);
                              return `<tr class="${o.status === 'cancelled' ? 'opacity-60' : ''}">
                                <td>
                                  <span class="font-mono text-xs font-bold text-ink">${escapeHtml(o.orderNumber)}</span>
                                  <p class="mt-0.5 text-[11px] text-muted">${o.source === 'qr' ? 'QR order' : 'Waiter order'}</p>
                                </td>
                                <td>
                                  <span class="text-sm font-medium text-ink">Table ${escapeHtml(o.tableName || '—')}</span>
                                  <p class="mt-0.5 text-xs text-muted">${escapeHtml(o.customerName || 'Guest')}</p>
                                </td>
                                <td><div class="flex flex-wrap gap-1">${statusBadge(statusMeta)}${statusBadge(payMeta)}</div></td>
                                <td class="text-right tabular-nums text-muted">${itemCount}</td>
                                <td class="text-right font-semibold tabular-nums">${escapeHtml(money(o.totalMinor, cur))}</td>
                                <td class="text-right tabular-nums ${outstanding > 0 ? 'font-semibold text-danger-strong' : 'text-primary-strong'}">${escapeHtml(money(outstanding, cur))}</td>
                                <td class="whitespace-nowrap text-xs text-muted" title="${escapeHtml(dateTime(o.createdAt, store.tenant?.timezone))}">
                                  <span class="block font-medium text-ink">${escapeHtml(timeOnly(o.createdAt, store.tenant?.timezone))}</span>
                                  ${escapeHtml(relativeTime(o.createdAt))}
                                </td>
                                <td>
                                  <div class="flex items-center justify-end gap-1.5">
                                    <button type="button" class="btn-secondary btn-sm" data-ord-view="${escapeHtml(o.id)}">${ic('Eye', 'h-3.5 w-3.5')}View</button>
                                    ${
                                      printingEnabled() && o.status !== 'cancelled'
                                        ? `<button type="button" class="btn-secondary btn-sm" data-ord-print="kitchen_ticket" data-ord-id="${escapeHtml(o.id)}" title="Reprint kitchen ticket" aria-label="Reprint kitchen ticket for ${escapeHtml(o.orderNumber)}">${ic('ChefHat', 'h-3.5 w-3.5')}</button>
                                           <button type="button" class="btn-secondary btn-sm" data-ord-print="receipt" data-ord-id="${escapeHtml(o.id)}" title="Reprint receipt" aria-label="Reprint receipt for ${escapeHtml(o.orderNumber)}">${ic('Printer', 'h-3.5 w-3.5')}</button>`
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
                    ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-ord-page' })}`
          }
        </div>
      </section>
    `;

    root.querySelector('#ord-refresh')?.addEventListener('click', () => load());
    const form = root.querySelector('#ord-filters');
    form.addEventListener('submit', (event) => {
      event.preventDefault();
      state.filters = {
        status: form.querySelector('#ord-status').value,
        paymentStatus: form.querySelector('#ord-payment').value,
        search: form.querySelector('#ord-search').value.trim(),
        from: form.querySelector('#ord-from').value,
        to: form.querySelector('#ord-to').value,
      };
      state.page = 1;
      load(true);
    });
    root.querySelector('#ord-clear').addEventListener('click', () => {
      state.filters = { status: '', paymentStatus: '', search: '', from: '', to: '' };
      state.page = 1;
      render();
      load();
    });
    root.querySelector('#ord-list [data-retry]')?.addEventListener('click', () => load(true));
    root.querySelectorAll('[data-ord-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.ordPage);
        if (next >= 1 && next <= state.pages && next !== state.page) {
          state.page = next;
          load(true);
        }
      }),
    );
    root.querySelectorAll('[data-ord-view]').forEach((btn) => btn.addEventListener('click', () => openOrderDrawer(btn.dataset.ordView)));
    root.querySelectorAll('[data-ord-print]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const { ordPrint, ordId } = btn.dataset;
        btn.disabled = true;
        const original = btn.innerHTML;
        btn.innerHTML = ic('Loader2', 'h-3.5 w-3.5 animate-ring');
        try {
          const res = await api.post(`/orders/${ordId}/print`, { type: ordPrint });
          toast(res.jobs?.length ? `${ordPrint === 'receipt' ? 'Receipt' : 'Kitchen ticket'} queued for printing` : 'Nothing to print for this order', res.jobs?.length ? 'success' : 'warning');
        } catch (err) {
          toast(errorMessage(err), 'error');
        }
        btn.disabled = false;
        btn.innerHTML = original;
      }),
    );
  };

  async function load(showListSpinner = false) {
    if (showListSpinner) {
      state.loading = true;
      const list = root.querySelector('#ord-list');
      if (list) list.innerHTML = loadingBlock(6);
      else render();
    }
    try {
      const res = await api.get('/orders', queryFor());
      if (state.destroyed) return;
      state.orders = res.orders || [];
      state.total = res.total || 0;
      state.page = res.page || 1;
      state.pages = res.pages || 1;
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loading = false;
    if (!state.destroyed) render();
  }

  function openCancelModal(order, onDone) {
    openModal({
      title: `Cancel ${order.orderNumber}?`,
      subtitle: 'The order and all its items are cancelled immediately. Orders with recorded payments cannot be cancelled.',
      size: 'md',
      body: `
        <label class="label" for="cancel-reason">Reason <span class="font-normal text-muted">(optional, shown in audit log)</span></label>
        <textarea id="cancel-reason" class="textarea" rows="3" maxlength="300" placeholder="e.g. Guest left before food arrived"></textarea>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Keep order</button>
        <button type="button" id="cancel-confirm" class="btn-danger">${ic('XCircle', 'h-4 w-4')}Cancel order</button>
      `,
      onMount: ({ el, close }) => {
        const btn = el.querySelector('#cancel-confirm');
        btn.addEventListener('click', async () => {
          btn.dataset.loadingLabel = 'Cancelling…';
          setButtonLoading(btn, true);
          try {
            await api.patch(`/orders/${order.id}/cancel`, { reason: el.querySelector('#cancel-reason').value.trim() });
            toast(`Order ${order.orderNumber} cancelled`, 'success');
            close();
            if (onDone) onDone();
          } catch (err) {
            setButtonLoading(btn, false);
            toast(errorMessage(err), 'error');
          }
        });
      },
    });
  }

  async function openOrderDrawer(orderId, existing = null) {
    let drawer = existing;
    if (!drawer || !drawer.el?.isConnected) {
      drawer = openDrawer({
        title: 'Order details',
        subtitle: 'Loading…',
        body: loadingBlock(5),
        width: 'max-w-xl',
        onClose: () => {
          if (state.drawer?.el === drawer?.el) state.drawer = null;
        },
      });
      drawer.orderId = orderId;
      state.drawer = drawer;
    }
    const el = drawer.el;
    const body = el.querySelector('[data-drawer-body]');
    const subtitle = el.querySelector('h2 + p');
    try {
      const res = await api.get(`/orders/${orderId}`);
      if (!el.isConnected) return;
      const { order, payments } = res;
      const cur = currency();
      const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.pending;
      const payMeta = PAYMENT_STATUS_META[order.paymentStatus] || PAYMENT_STATUS_META.unpaid;
      const outstanding = Math.max(0, order.totalMinor - order.paidMinor);
      const canCancel = order.status !== 'cancelled' && order.paidMinor === 0;
      el.querySelector('h2').textContent = order.orderNumber;
      if (subtitle) subtitle.textContent = `Table ${order.tableName || '—'} · ${order.source === 'qr' ? 'QR order' : 'Waiter order'} · ${dateTime(order.createdAt, store.tenant?.timezone)}`;

      body.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center gap-2">
            ${statusBadge(statusMeta)}
            ${statusBadge(payMeta)}
            <span class="badge-neutral">${order.source === 'qr' ? 'QR order' : 'Waiter order'}</span>
            ${order.billRequestedAt ? `<span class="badge-danger">Bill requested ${escapeHtml(relativeTime(order.billRequestedAt))}</span>` : ''}
          </div>

          <div class="grid grid-cols-2 gap-2 text-sm">
            <div class="rounded-xl border border-line bg-surface2/60 px-3 py-2.5">
              <p class="text-[11px] font-medium text-muted">Guest</p>
              <p class="mt-0.5 truncate font-semibold text-ink">${escapeHtml(order.customerName || 'Guest')}</p>
            </div>
            <div class="rounded-xl border border-line bg-surface2/60 px-3 py-2.5">
              <p class="text-[11px] font-medium text-muted">Placed</p>
              <p class="mt-0.5 font-semibold text-ink">${escapeHtml(relativeTime(order.createdAt))}</p>
            </div>
          </div>

          <div>
            <h3 class="mb-2 text-sm font-semibold text-ink">Items</h3>
            <ul class="divide-y divide-line rounded-xl border border-line">
              ${order.items
                .map((item) => {
                  const meta = ITEM_STATUS_META[item.status] || ITEM_STATUS_META.pending;
                  return `<li class="flex items-start gap-3 px-3.5 py-3 ${item.status === 'cancelled' ? 'opacity-55' : ''}">
                    <span class="mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-lg bg-surface2 px-1.5 text-xs font-bold text-ink">${item.quantity}×</span>
                    <div class="min-w-0 flex-1">
                      <div class="flex items-start justify-between gap-2">
                        <p class="text-sm font-semibold ${item.status === 'cancelled' ? 'line-through' : ''} text-ink">${escapeHtml(item.name)}</p>
                        <span class="shrink-0 text-sm font-semibold tabular-nums text-ink">${escapeHtml(money(item.priceMinor * item.quantity, cur))}</span>
                      </div>
                      <div class="mt-1 flex flex-wrap items-center gap-1.5">
                        <span class="${meta.cls} !px-2 !py-0 !text-[10px]">${escapeHtml(meta.label)}</span>
                        <span class="text-[11px] text-muted">${escapeHtml(STATION_META[item.station]?.label || item.station)} · ${escapeHtml(money(item.priceMinor, cur))} each</span>
                      </div>
                      ${item.notes ? `<p class="mt-1 text-xs italic text-muted">${escapeHtml(item.notes)}</p>` : ''}
                    </div>
                  </li>`;
                })
                .join('')}
            </ul>
          </div>

          <div class="rounded-xl border border-line bg-surface2/60 p-3.5">
            <dl class="space-y-1.5 text-sm">
              <div class="flex justify-between text-muted"><dt>Subtotal</dt><dd class="tabular-nums text-ink">${escapeHtml(money(order.subtotalMinor, cur))}</dd></div>
              <div class="flex justify-between text-muted"><dt>Tax (${((order.taxRateBps || 0) / 100).toFixed(2).replace(/\.?0+$/, '')}%)</dt><dd class="tabular-nums text-ink">${escapeHtml(money(order.taxMinor, cur))}</dd></div>
              <div class="flex justify-between border-t border-line pt-2 font-bold text-ink"><dt>Total</dt><dd class="tabular-nums">${escapeHtml(money(order.totalMinor, cur))}</dd></div>
              <div class="flex justify-between text-muted"><dt>Paid</dt><dd class="tabular-nums text-primary-strong">${escapeHtml(money(order.paidMinor, cur))}</dd></div>
              <div class="flex justify-between font-semibold text-ink"><dt>Outstanding</dt><dd class="tabular-nums">${escapeHtml(money(outstanding, cur))}</dd></div>
            </dl>
          </div>

          <div>
            <h3 class="mb-2 text-sm font-semibold text-ink">Payments (${payments.length})</h3>
            ${
              payments.length
                ? `<ul class="space-y-1.5">
                    ${payments
                      .map(
                        (p) => `<li class="flex items-center justify-between gap-2 rounded-xl border border-line px-3 py-2 text-sm">
                          <span class="text-muted">Cash · ${escapeHtml(timeOnly(p.createdAt, store.tenant?.timezone))}${p.note ? ` · ${escapeHtml(p.note)}` : ''}</span>
                          <span class="font-semibold tabular-nums text-ink">${escapeHtml(money(p.amountMinor, cur))}</span>
                        </li>`,
                      )
                      .join('')}
                  </ul>`
                : `<p class="rounded-xl border border-dashed border-line px-3 py-3 text-sm text-muted">No payments recorded yet.</p>`
            }
          </div>

          ${order.status === 'cancelled' ? inlineAlert(`This order was cancelled${order.cancelReason ? `: ${escapeHtml(order.cancelReason)}` : '.'}`, 'danger') : ''}
          ${order.status !== 'cancelled' && order.paidMinor > 0 && order.status !== 'served' ? inlineAlert('This order has recorded payments, so it can no longer be cancelled.', 'info') : ''}

          <div class="flex flex-wrap gap-2 border-t border-line pt-4">
            ${
              printingEnabled() && order.status !== 'cancelled'
                ? `<button type="button" id="drawer-print-kitchen" class="btn-secondary">${ic('ChefHat', 'h-4 w-4')}Reprint tickets</button>
                   <button type="button" id="drawer-print-receipt" class="btn-secondary">${ic('Printer', 'h-4 w-4')}Print receipt</button>`
                : ''
            }
            ${canCancel ? `<button type="button" id="drawer-cancel" class="btn-danger-soft ml-auto">${ic('XCircle', 'h-4 w-4')}Cancel order</button>` : ''}
          </div>
        </div>
      `;

      const printOrder = async (type, btn) => {
        const original = btn.innerHTML;
        btn.disabled = true;
        btn.innerHTML = `${ic('Loader2', 'h-4 w-4 animate-ring')}Queueing…`;
        try {
          const result = await api.post(`/orders/${order.id}/print`, { type });
          toast(result.jobs?.length ? `Queued ${result.jobs.length} print job${result.jobs.length === 1 ? '' : 's'}` : 'Nothing to print', result.jobs?.length ? 'success' : 'warning');
        } catch (err) {
          toast(errorMessage(err), 'error');
        }
        btn.disabled = false;
        btn.innerHTML = original;
      };
      body.querySelector('#drawer-print-kitchen')?.addEventListener('click', (e) => printOrder('kitchen_ticket', e.currentTarget));
      body.querySelector('#drawer-print-receipt')?.addEventListener('click', (e) => printOrder('receipt', e.currentTarget));
      body.querySelector('#drawer-cancel')?.addEventListener('click', () => {
        openCancelModal(order, () => {
          load();
          if (drawer.el?.isConnected) openOrderDrawer(order.id, drawer);
        });
      });
    } catch (err) {
      if (!el.isConnected) return;
      body.innerHTML = errorBlock(errorMessage(err), 'data-drawer-retry');
      body.querySelector('[data-drawer-retry]')?.addEventListener('click', () => openOrderDrawer(orderId, drawer));
    }
  }

  render();
  load();

  const offLive = reloadOn(['order:created', 'order:updated', 'order:item-updated', 'order:ready', 'order:served', 'order:cancelled', 'payment:created'], () => {
    load();
    if (state.drawer?.orderId && state.drawer.el?.isConnected && !document.querySelector('.modal-backdrop')) {
      openOrderDrawer(state.drawer.orderId, state.drawer);
    }
  }, 600);

  return () => {
    state.destroyed = true;
    offLive();
  };
}
