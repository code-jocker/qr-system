import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import {
  escapeHtml,
  money,
  timeOnly,
  relativeTime,
  minutesSince,
  TABLE_STATUS_META,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
  ITEM_STATUS_META,
  STATION_META,
} from '../../lib/format.js';
import { pageHeader, toast, openDrawer, openModal, confirmDialog, setButtonLoading, loadingBlock, errorBlock, emptyState, statusBadge, inlineAlert } from '../../components/ui.js';
import { currency, reloadOn, safeImage } from '../../lib/helpers.js';

const FLOOR_FILTERS = [
  { key: 'all', label: 'All tables' },
  { key: 'attention', label: 'Needs attention' },
  { key: 'ordering', label: 'Ordering' },
  { key: 'occupied', label: 'Occupied' },
  { key: 'available', label: 'Available' },
];

export default function waiterFloorPage({ root }) {
  const state = {
    tables: [],
    filter: 'all',
    loading: true,
    error: '',
    drawer: null,
    destroyed: false,
  };

  const matchesFilter = (table) => {
    if (state.filter === 'all') return true;
    if (state.filter === 'attention') return table.status === 'needs_attention' || table.status === 'bill_requested';
    return table.status === state.filter;
  };

  const counts = () => {
    const c = { available: 0, ordering: 0, occupied: 0, needs_attention: 0, bill_requested: 0 };
    for (const t of state.tables) c[t.status] = (c[t.status] || 0) + 1;
    return c;
  };

  const renderCard = (table) => {
    const meta = TABLE_STATUS_META[table.status] || TABLE_STATUS_META.available;
    const order = table.activeOrder;
    const mins = order ? minutesSince(order.createdAt) : 0;
    const cur = currency();
    return `<article class="card relative flex flex-col overflow-hidden transition hover:shadow-lift ${order ? meta.ring : ''} border" data-table-card="${escapeHtml(table.id)}">
      <div class="flex items-start justify-between gap-2 px-4 pt-4">
        <div class="min-w-0">
          <h3 class="truncate text-lg font-bold tracking-tight text-ink">Table ${escapeHtml(table.name)}</h3>
          <p class="mt-0.5 text-xs text-muted">${table.seats} seat${table.seats === 1 ? '' : 's'}</p>
        </div>
        ${statusBadge(meta)}
      </div>
      <div class="mt-3 flex-1 px-4">
        ${
          order
            ? `<div class="rounded-xl border border-line bg-surface2/70 p-3">
                <div class="flex items-center justify-between gap-2">
                  <span class="font-mono text-xs font-semibold text-ink">${escapeHtml(order.orderNumber)}</span>
                  <span class="text-[11px] font-medium text-muted">${mins < 1 ? 'Just now' : `${mins} min`}</span>
                </div>
                <div class="mt-1.5 flex flex-wrap items-center gap-1.5 text-[11px] text-muted">
                  <span class="badge-neutral !px-2 !py-0 !text-[10px]">${order.source === 'qr' ? 'QR' : 'Waiter'}</span>
                  <span>${order.itemCount} item${order.itemCount === 1 ? '' : 's'}</span>
                  ${order.readyCount > 0 ? `<span class="badge-primary !px-2 !py-0 !text-[10px]">${order.readyCount} ready</span>` : ''}
                  ${order.billRequestedAt ? `<span class="badge-danger !px-2 !py-0 !text-[10px]">Bill asked</span>` : ''}
                </div>
                <div class="mt-2 flex items-center justify-between gap-2 text-sm">
                  <span class="truncate text-xs text-muted">${escapeHtml(order.customerName || 'Guest')}</span>
                  <span class="font-semibold tabular-nums text-ink">${escapeHtml(money(order.totalMinor, cur))}</span>
                </div>
              </div>`
            : `<div class="flex h-full min-h-[92px] flex-col items-center justify-center rounded-xl border border-dashed border-line bg-surface2/40 px-3 text-center text-xs text-muted">
                <span class="mb-1.5 text-subtle">${ic('UtensilsCrossed', 'h-5 w-5')}</span>
                No active order
              </div>`
        }
      </div>
      <div class="mt-3 flex flex-wrap gap-1.5 border-t border-line bg-surface2/40 px-4 py-3">
        ${
          order
            ? `${order.status === 'ready' || order.status === 'preparing' ? `<button type="button" class="btn-primary btn-sm flex-1" data-serve="${escapeHtml(order.id)}">${ic('CheckCheck', 'h-3.5 w-3.5')}Serve</button>` : ''}
               <button type="button" class="btn-secondary btn-sm flex-1" data-view="${escapeHtml(order.id)}">${ic('Eye', 'h-3.5 w-3.5')}Details</button>`
            : `<button type="button" class="btn-secondary btn-sm w-full" data-new-order="${escapeHtml(table.id)}">${ic('Plus', 'h-3.5 w-3.5')}New order</button>`
        }
      </div>
    </article>`;
  };

  const render = () => {
    const c = counts();
    const visible = state.tables.filter(matchesFilter);

    root.innerHTML = `
      ${pageHeader({
        title: 'Floor & orders',
        subtitle: `${store.branch()?.name || 'Branch'} · live table status and service actions`,
        actions: `
          <button type="button" id="floor-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
          <button type="button" id="new-order-btn" class="btn-primary btn-sm">${ic('Plus', 'h-4 w-4')}New order</button>
        `,
      })}

      <div class="mb-5 grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        ${[
          { label: 'Available', value: c.available, icon: 'CircleCheck', tone: 'text-muted bg-surface2' },
          { label: 'Ordering', value: c.ordering, icon: 'Clock', tone: 'text-info bg-info-soft' },
          { label: 'Occupied', value: c.occupied, icon: 'Users', tone: 'text-warning-strong bg-warning-soft' },
          { label: 'Food ready', value: c.needs_attention, icon: 'BellRing', tone: 'text-primary-strong bg-primary-soft' },
          { label: 'Bill requested', value: c.bill_requested, icon: 'Receipt', tone: 'text-danger-strong bg-danger-soft' },
        ]
          .map(
            (card) => `<div class="card flex items-center gap-3 p-4">
              <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${card.tone}">${ic(card.icon, 'h-5 w-5')}</span>
              <div class="min-w-0">
                <p class="stat-label !mt-0 !text-xs">${card.label}</p>
                <p class="text-xl font-bold tabular-nums text-ink">${card.value}</p>
              </div>
            </div>`,
          )
          .join('')}
      </div>

      <div class="mb-4 flex flex-wrap items-center gap-2">
        <div class="segmented no-scrollbar max-w-full overflow-x-auto">
          ${FLOOR_FILTERS.map((f) => `<button type="button" class="segment ${state.filter === f.key ? 'active' : ''}" data-filter="${f.key}">${escapeHtml(f.label)}</button>`).join('')}
        </div>
        <span class="ml-auto text-xs text-muted">${visible.length} of ${state.tables.length} tables</span>
      </div>

      <div id="floor-body">
        ${
          state.loading
            ? `<div class="card">${loadingBlock(6)}</div>`
            : state.error
              ? `<div class="card">${errorBlock(state.error)}</div>`
              : !state.tables.length
                ? `<div class="card">${emptyState({ icon: 'Table2', title: 'No tables yet', text: 'Add tables and print their QR codes from Manager → Tables & QR.' })}</div>`
                : visible.length
                  ? `<div class="grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-3 2xl:grid-cols-4">${visible.map(renderCard).join('')}</div>`
                  : `<div class="card">${emptyState({ icon: 'Filter', title: 'No tables in this view', text: 'Try a different filter to see the rest of the floor.' })}</div>`
        }
      </div>
    `;

    root.querySelector('#floor-refresh')?.addEventListener('click', () => load(true));
    root.querySelector('#new-order-btn')?.addEventListener('click', () => openOrderModal(''));
    root.querySelectorAll('[data-filter]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.filter = btn.dataset.filter;
        render();
      }),
    );
    bindCardActions();
  };

  function bindCardActions() {
    root.querySelectorAll('[data-view]').forEach((btn) => btn.addEventListener('click', () => openOrderDrawer(btn.dataset.view)));
    root.querySelectorAll('[data-new-order]').forEach((btn) => btn.addEventListener('click', () => openOrderModal(btn.dataset.newOrder)));
    root.querySelectorAll('[data-serve]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        const original = btn.innerHTML;
        btn.innerHTML = `${ic('Loader2', 'h-3.5 w-3.5 animate-ring')}Serving…`;
        try {
          await api.patch(`/orders/${btn.dataset.serve}/serve`, {});
          toast('Order marked as served', 'success');
          await load();
          if (state.drawer?.orderId === btn.dataset.serve) openOrderDrawer(btn.dataset.serve, state.drawer);
        } catch (err) {
          toast(errorMessage(err), 'error');
          btn.disabled = false;
          btn.innerHTML = original;
        }
      }),
    );
  }

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loading = true;
      render();
    }
    try {
      const res = await api.get('/tables', { floor: 1 });
      if (state.destroyed) return;
      state.tables = res.tables || [];
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loading = false;
    if (!state.destroyed) render();
  }

  /* ---------------- Order detail drawer ---------------- */

  async function openOrderDrawer(orderId, existing = null) {
    let drawer = existing;
    if (!drawer || !drawer.el?.isConnected) {
      drawer = openDrawer({
        title: 'Order details',
        subtitle: 'Loading…',
        body: loadingBlock(5),
        width: 'max-w-lg',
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
      const orderMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.pending;
      const payMeta = PAYMENT_STATUS_META[order.paymentStatus] || PAYMENT_STATUS_META.unpaid;
      const outstanding = Math.max(0, order.totalMinor - order.paidMinor);
      const canServe = order.status !== 'served' && order.status !== 'cancelled';
      const canRequestBill = order.status !== 'cancelled' && order.paymentStatus !== 'paid' && !order.billRequestedAt;
      const canCancel = order.status !== 'cancelled' && order.paidMinor === 0;
      el.querySelector('h2').textContent = order.orderNumber;
      if (subtitle) subtitle.textContent = `Table ${order.tableName || '—'} · ${order.source === 'qr' ? 'QR order' : 'Waiter order'} · ${timeOnly(order.createdAt, store.tenant?.timezone)}`;

      body.innerHTML = `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center gap-2">
            ${statusBadge(orderMeta)}
            ${statusBadge(payMeta)}
            <span class="badge-neutral">${escapeHtml(STATION_META[order.source]?.label || (order.source === 'qr' ? 'QR order' : 'Waiter order'))}</span>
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
                        <span class="text-[11px] text-muted">${escapeHtml(STATION_META[item.station]?.label || item.station)}</span>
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
              <div class="flex justify-between text-muted"><dt>Tax</dt><dd class="tabular-nums text-ink">${escapeHtml(money(order.taxMinor, cur))}</dd></div>
              <div class="flex justify-between border-t border-line pt-2 font-bold text-ink"><dt>Total</dt><dd class="tabular-nums">${escapeHtml(money(order.totalMinor, cur))}</dd></div>
              ${
                order.paidMinor > 0
                  ? `<div class="flex justify-between text-muted"><dt>Paid</dt><dd class="tabular-nums text-primary-strong">−${escapeHtml(money(order.paidMinor, cur))}</dd></div>
                     <div class="flex justify-between font-semibold text-ink"><dt>Outstanding</dt><dd class="tabular-nums">${escapeHtml(money(outstanding, cur))}</dd></div>`
                  : ''
              }
            </dl>
          </div>

          ${
            payments?.length
              ? `<div>
                  <h3 class="mb-2 text-sm font-semibold text-ink">Payments</h3>
                  <ul class="space-y-1.5">
                    ${payments
                      .map(
                        (p) => `<li class="flex items-center justify-between rounded-xl border border-line px-3 py-2 text-sm">
                          <span class="text-muted">Cash · ${escapeHtml(timeOnly(p.createdAt, store.tenant?.timezone))}</span>
                          <span class="font-semibold tabular-nums text-ink">${escapeHtml(money(p.amountMinor, cur))}</span>
                        </li>`,
                      )
                      .join('')}
                  </ul>
                </div>`
              : ''
          }

          ${
            order.status === 'cancelled'
              ? inlineAlert(`This order was cancelled${order.cancelReason ? `: ${escapeHtml(order.cancelReason)}` : '.'}`, 'danger')
              : ''
          }

          <div class="flex flex-wrap gap-2 border-t border-line pt-4">
            ${canServe ? `<button type="button" id="drawer-serve" class="btn-primary flex-1">${ic('CheckCheck', 'h-4 w-4')}Mark served</button>` : ''}
            ${canRequestBill ? `<button type="button" id="drawer-bill" class="btn-secondary flex-1">${ic('Receipt', 'h-4 w-4')}Request bill</button>` : ''}
            ${order.billRequestedAt && order.paymentStatus !== 'paid' ? `<span class="w-full text-xs text-muted">${ic('Info', 'mr-1 inline h-3.5 w-3.5 align-[-3px]')}Bill requested — collect cash payment at the cashier.</span>` : ''}
            ${canCancel ? `<button type="button" id="drawer-cancel" class="btn-danger-soft w-full">${ic('XCircle', 'h-4 w-4')}Cancel order</button>` : ''}
          </div>
        </div>
      `;

      body.querySelector('#drawer-serve')?.addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        btn.dataset.loadingLabel = 'Serving…';
        setButtonLoading(btn, true);
        try {
          await api.patch(`/orders/${order.id}/serve`, {});
          toast('Order marked as served', 'success');
          await load();
          openOrderDrawer(order.id, drawer);
        } catch (err) {
          setButtonLoading(btn, false);
          toast(errorMessage(err), 'error');
        }
      });

      body.querySelector('#drawer-bill')?.addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        btn.dataset.loadingLabel = 'Requesting…';
        setButtonLoading(btn, true);
        try {
          await api.post(`/orders/${order.id}/request-bill`, {});
          toast('Bill requested — flagged for the cashier', 'success');
          await load();
          openOrderDrawer(order.id, drawer);
        } catch (err) {
          setButtonLoading(btn, false);
          toast(errorMessage(err), 'error');
        }
      });

      body.querySelector('#drawer-cancel')?.addEventListener('click', async (event) => {
        const btn = event.currentTarget;
        const ok = await confirmDialog({
          title: `Cancel ${order.orderNumber}?`,
          message: 'This cancels the whole order and all of its items. The kitchen and the guest will see it as cancelled immediately.',
          confirmLabel: 'Cancel order',
          cancelLabel: 'Keep order',
          tone: 'danger',
        });
        if (!ok) return;
        btn.dataset.loadingLabel = 'Cancelling…';
        setButtonLoading(btn, true);
        try {
          await api.patch(`/orders/${order.id}/cancel`, { reason: 'Cancelled at table by staff' });
          toast('Order cancelled', 'success');
          await load();
          openOrderDrawer(order.id, drawer);
        } catch (err) {
          setButtonLoading(btn, false);
          toast(errorMessage(err), 'error');
        }
      });
    } catch (err) {
      if (!el.isConnected) return;
      body.innerHTML = errorBlock(errorMessage(err), 'data-drawer-retry');
      body.querySelector('[data-drawer-retry]')?.addEventListener('click', () => openOrderDrawer(orderId, drawer));
    }
  }

  /* ---------------- New order modal ---------------- */

  async function openOrderModal(presetTableId = '') {
    const activeTables = state.tables.filter((t) => t.isActive !== false);
    if (!activeTables.length) {
      toast('Add tables first from Manager → Tables & QR', 'warning');
      return;
    }
    const cart = new Map();
    let products = [];
    let categories = [];
    let activeCategory = 'all';
    let search = '';
    let submitting = false;

    const modal = openModal({
      title: 'New waiter order',
      subtitle: 'Prices and totals are calculated on the server when the order is placed.',
      size: 'xl',
      body: `<div class="py-8">${loadingBlock(4)}</div>`,
      footer: `<button type="button" class="btn-secondary" data-overlay-close>Cancel</button><button type="button" id="wo-submit" class="btn-primary" disabled>${ic('Send', 'h-4 w-4')}Place order</button>`,
      onMount: ({ el, close }) => {
        const panel = el;
        const submitBtn = panel.querySelector('#wo-submit');
        const cur = currency();

        const totalMinor = () => {
          let sum = 0;
          for (const [id, qty] of cart) {
            const p = products.find((x) => String(x.id) === String(id));
            if (p) sum += p.priceMinor * qty;
          }
          return sum;
        };

        const renderProductList = () => {
          const listEl = panel.querySelector('#wo-products');
          if (!listEl) return;
          let list = products;
          if (activeCategory !== 'all') list = list.filter((p) => String(p.category) === activeCategory);
          if (search) {
            const q = search.toLowerCase();
            list = list.filter((p) => p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q));
          }
          if (!list.length) {
            listEl.innerHTML = `<div class="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">No menu items match this selection.</div>`;
            return;
          }
          listEl.innerHTML = list
            .map((p) => {
              const img = safeImage(p.imageUrl);
              const qty = cart.get(String(p.id)) || 0;
              return `<div class="flex items-center gap-3 rounded-xl border border-line bg-surface p-2.5">
                <div class="h-12 w-12 shrink-0 overflow-hidden rounded-lg bg-surface2">
                  ${img ? `<img src="${escapeHtml(img)}" alt="" class="h-full w-full object-cover"/>` : `<span class="flex h-full w-full items-center justify-center text-muted">${ic('Utensils', 'h-5 w-5')}</span>`}
                </div>
                <div class="min-w-0 flex-1">
                  <p class="truncate text-sm font-semibold text-ink">${escapeHtml(p.name)}</p>
                  <p class="text-xs text-muted">${escapeHtml(p.categoryName || '')} · ${escapeHtml(STATION_META[p.station]?.label || p.station)}</p>
                </div>
                <div class="flex shrink-0 items-center gap-2">
                  <span class="text-sm font-semibold tabular-nums text-ink">${escapeHtml(money(p.priceMinor, cur))}</span>
                  ${
                    qty > 0
                      ? `<div class="flex items-center gap-1 rounded-lg border border-line bg-surface2 p-0.5">
                          <button type="button" class="btn-icon-sm btn-ghost !h-7 !w-7" data-wo-dec="${escapeHtml(p.id)}" aria-label="Remove one ${escapeHtml(p.name)}">${ic('Minus', 'h-3.5 w-3.5')}</button>
                          <span class="min-w-5 text-center text-xs font-bold tabular-nums text-ink">${qty}</span>
                          <button type="button" class="btn-icon-sm btn-ghost !h-7 !w-7" data-wo-inc="${escapeHtml(p.id)}" aria-label="Add one ${escapeHtml(p.name)}">${ic('Plus', 'h-3.5 w-3.5')}</button>
                        </div>`
                      : `<button type="button" class="btn-secondary btn-sm" data-wo-inc="${escapeHtml(p.id)}" aria-label="Add ${escapeHtml(p.name)}">${ic('Plus', 'h-3.5 w-3.5')}Add</button>`
                  }
                </div>
              </div>`;
            })
            .join('');

          listEl.querySelectorAll('[data-wo-inc]').forEach((btn) =>
            btn.addEventListener('click', () => {
              const id = btn.dataset.woInc;
              cart.set(id, (cart.get(id) || 0) + 1);
              renderProductList();
              renderCart();
            }),
          );
          listEl.querySelectorAll('[data-wo-dec]').forEach((btn) =>
            btn.addEventListener('click', () => {
              const id = btn.dataset.woDec;
              const next = (cart.get(id) || 0) - 1;
              if (next <= 0) cart.delete(id);
              else cart.set(id, next);
              renderProductList();
              renderCart();
            }),
          );
        };

        const renderCart = () => {
          const cartEl = panel.querySelector('#wo-cart');
          const total = totalMinor();
          submitBtn.disabled = submitting || cart.size === 0;
          if (!cartEl) return;
          if (!cart.size) {
            cartEl.innerHTML = `<div class="rounded-xl border border-dashed border-line px-4 py-8 text-center text-sm text-muted">Tap “Add” on menu items to build the order.</div>`;
            return;
          }
          cartEl.innerHTML = `<ul class="space-y-2">
            ${[...cart.entries()]
              .map(([id, qty]) => {
                const p = products.find((x) => String(x.id) === String(id));
                if (!p) return '';
                return `<li class="flex items-center gap-2 rounded-xl border border-line bg-surface px-3 py-2">
                  <span class="flex h-6 min-w-6 items-center justify-center rounded-lg bg-surface2 px-1.5 text-xs font-bold text-ink">${qty}</span>
                  <span class="min-w-0 flex-1 truncate text-sm font-medium text-ink">${escapeHtml(p.name)}</span>
                  <span class="text-sm font-semibold tabular-nums text-ink">${escapeHtml(money(p.priceMinor * qty, cur))}</span>
                  <button type="button" class="btn-icon-sm btn-ghost !h-7 !w-7 text-danger-strong" data-wo-dec="${escapeHtml(p.id)}" aria-label="Remove ${escapeHtml(p.name)}">${ic('X', 'h-3.5 w-3.5')}</button>
                </li>`;
              })
              .join('')}
          </ul>
          <div class="mt-3 flex items-center justify-between rounded-xl bg-surface2 px-3 py-2.5 text-sm">
            <span class="font-medium text-muted">Estimated subtotal</span>
            <span class="font-bold tabular-nums text-ink">${escapeHtml(money(total, cur))}</span>
          </div>
          <p class="mt-1.5 text-[11px] text-muted">Tax is added automatically based on your restaurant tax rate.</p>`;
          cartEl.querySelectorAll('[data-wo-dec]').forEach((btn) =>
            btn.addEventListener('click', () => {
              const id = btn.dataset.woDec;
              const next = (cart.get(id) || 0) - 1;
              if (next <= 0) cart.delete(id);
              else cart.set(id, next);
              renderProductList();
              renderCart();
            }),
          );
        };

        panel.querySelector('.modal-body').innerHTML = `
          <div class="grid gap-4 lg:grid-cols-[1fr_320px]">
            <div class="min-w-0">
              <div class="relative">
                <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">${ic('Search', 'h-4 w-4')}</span>
                <input id="wo-search" type="search" class="input pl-9" placeholder="Search the menu…" autocomplete="off" />
              </div>
              <div id="wo-categories" class="no-scrollbar mt-3 flex gap-1.5 overflow-x-auto pb-1"></div>
              <div id="wo-products" class="mt-3 max-h-[46vh] space-y-2 overflow-y-auto pr-1"></div>
            </div>
            <aside class="flex min-w-0 flex-col rounded-xl border border-line bg-surface2/50 p-3">
              <div class="space-y-3">
                <div>
                  <label class="label" for="wo-table">Table</label>
                  <select id="wo-table" class="select">
                    ${activeTables
                      .map((t) => `<option value="${escapeHtml(t.id)}" ${String(t.id) === String(presetTableId) ? 'selected' : ''}>Table ${escapeHtml(t.name)} · ${escapeHtml(TABLE_STATUS_META[t.status]?.label || '')}</option>`)
                      .join('')}
                  </select>
                </div>
                <div>
                  <label class="label" for="wo-name">Guest name <span class="font-normal text-muted">(optional)</span></label>
                  <input id="wo-name" type="text" class="input" maxlength="120" placeholder="e.g. Table guest" />
                </div>
              </div>
              <div class="mt-4 min-h-0 flex-1">
                <p class="mb-2 text-xs font-semibold uppercase tracking-wider text-muted">Order items</p>
                <div id="wo-cart" class="max-h-[30vh] overflow-y-auto"></div>
              </div>
            </aside>
          </div>
        `;

        panel.querySelector('#wo-search').addEventListener('input', (event) => {
          search = event.target.value.trim();
          renderProductList();
        });

        submitBtn.addEventListener('click', async () => {
          if (submitting || cart.size === 0) return;
          submitting = true;
          submitBtn.dataset.loadingLabel = 'Placing order…';
          setButtonLoading(submitBtn, true);
          try {
            const res = await api.post('/orders', {
              tableId: panel.querySelector('#wo-table').value,
              customerName: panel.querySelector('#wo-name').value.trim(),
              items: [...cart.entries()].map(([productId, quantity]) => ({ productId, quantity })),
            });
            toast(`Order ${res.order?.orderNumber || ''} sent to the kitchen`, 'success');
            close();
            await load();
          } catch (err) {
            submitting = false;
            setButtonLoading(submitBtn, false);
            submitBtn.disabled = cart.size === 0;
            toast(errorMessage(err), 'error');
          }
        });

        api
          .get('/products')
          .then((res) => {
            categories = res.categories || [];
            const branchId = store.branchId;
            products = (res.products || []).filter((p) => !p.branches?.length || p.branches.some((b) => String(b) === String(branchId)));
            if (!panel.isConnected) return;
            panel.querySelector('#wo-categories').innerHTML = [{ id: 'all', name: 'All' }, ...categories]
              .map((c) => `<button type="button" class="segment shrink-0 ${String(c.id) === String(activeCategory) ? 'active' : ''}" data-wo-cat="${escapeHtml(c.id)}">${escapeHtml(c.name)}</button>`)
              .join('');
            panel.querySelectorAll('[data-wo-cat]').forEach((btn) =>
              btn.addEventListener('click', () => {
                activeCategory = btn.dataset.woCat;
                panel.querySelectorAll('[data-wo-cat]').forEach((b) => b.classList.toggle('active', b === btn));
                renderProductList();
              }),
            );
            renderProductList();
            renderCart();
          })
          .catch((err) => {
            if (!panel.isConnected) return;
            panel.querySelector('.modal-body').innerHTML = errorBlock(errorMessage(err));
          });
      },
    });
    return modal;
  }

  render();
  load();

  const offLive = reloadOn(['order:created', 'order:updated', 'order:item-updated', 'order:ready', 'order:served', 'order:cancelled', 'payment:created'], async () => {
    await load();
    if (state.drawer?.orderId && state.drawer.el?.isConnected) openOrderDrawer(state.drawer.orderId, state.drawer);
  });

  return () => {
    state.destroyed = true;
    offLive();
  };
}
