import { api, errorMessage } from '../../lib/api.js';
import { getTheme, toggleTheme } from '../../lib/store.js';
import { ic, logoSvg } from '../../lib/icons.js';
import { money, escapeHtml, pctFromBps, timeOnly, PAYMENT_STATUS_META, ITEM_STATUS_META } from '../../lib/format.js';
import { joinTrack, onSocket, onConnectionState } from '../../lib/socket.js';

function safeImage(url) {
  const value = String(url || '');
  if (/^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value)) return value;
  return '';
}

const STATUS_VIEW = {
  pending: { icon: 'Clock', tone: 'bg-info-soft text-info', title: 'Order received', text: 'We have sent your order to the kitchen. Sit tight!' },
  preparing: { icon: 'ChefHat', tone: 'bg-warning-soft text-warning-strong', title: 'Being prepared', text: 'Our team is preparing your food right now.' },
  ready: { icon: 'BellRing', tone: 'bg-primary-soft text-primary-strong', title: 'Ready — almost there!', text: 'Your food is ready and on its way to your table.' },
  served: { icon: 'CheckCircle2', tone: 'bg-primary-soft text-primary-strong', title: 'Served — enjoy your meal!', text: 'Your order has been served. Pay your waiter whenever you are ready.' },
  cancelled: { icon: 'XCircle', tone: 'bg-danger-soft text-danger-strong', title: 'Order cancelled', text: 'This order was cancelled. Please speak to a waiter if this is unexpected.' },
};

const STEPS = [
  { key: 'pending', label: 'Received', icon: 'Receipt' },
  { key: 'preparing', label: 'Preparing', icon: 'ChefHat' },
  { key: 'ready', label: 'Ready', icon: 'BellRing' },
  { key: 'served', label: 'Served', icon: 'CheckCircle2' },
];

export default function trackPage({ root, params, query }) {
  const token = params.publicToken || '';
  let state = { order: null, tenant: null, branch: null, table: null };
  let lastSnapshot = '';
  let destroyed = false;
  let pollTimer = null;
  let offLive = null;

  const renderShell = (content) => {
    root.innerHTML = content;
  };

  const renderLoading = () => {
    renderShell(`
      <div class="min-h-screen bg-bg">
        <div class="mx-auto max-w-2xl px-4 py-10 sm:px-6">
          <div class="card card-pad space-y-4">
            <div class="skeleton h-10 w-40"></div>
            <div class="skeleton h-24 w-full"></div>
            <div class="skeleton h-40 w-full"></div>
            <div class="skeleton h-28 w-full"></div>
          </div>
        </div>
      </div>
    `);
  };

  const renderError = (title, message) => {
    renderShell(`
      <div class="flex min-h-screen items-center justify-center bg-bg bg-grid px-4 py-10">
        <div class="w-full max-w-sm animate-slide-up text-center">
          <div class="mx-auto mb-5 w-fit">${logoSvg(40)}</div>
          <div class="card card-pad">
            <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-surface2 text-muted">${ic('Receipt', 'h-7 w-7')}</div>
            <h1 class="text-lg font-bold text-ink">${escapeHtml(title)}</h1>
            <p class="mt-2 text-sm leading-relaxed text-muted">${escapeHtml(message)}</p>
            <a href="/login" class="btn-secondary mt-5 w-full">Go to sign in</a>
          </div>
        </div>
      </div>
    `);
  };

  const renderOrder = () => {
    const { order, tenant, branch, table } = state;
    if (!order) return;
    const currency = tenant.currency || 'USD';
    const view = STATUS_VIEW[order.status] || STATUS_VIEW.pending;
    const paymentMeta = PAYMENT_STATUS_META[order.paymentStatus] || PAYMENT_STATUS_META.unpaid;
    const stepIndex = order.status === 'cancelled' ? -1 : Math.max(0, STEPS.findIndex((s) => s.key === order.status));
    const accent = tenant.brandColor || '#10B981';
    const logo = safeImage(tenant.logoUrl);
    const outstanding = Math.max(0, (order.totalMinor || 0) - (order.paidMinor || 0));
    const activeItems = (order.items || []).filter((item) => item.status !== 'cancelled');
    const lastMenuPath = (() => {
      try {
        const path = localStorage.getItem('rf_last_menu_path') || '';
        return /^\/m\/[a-z0-9]+$/i.test(path) ? path : '';
      } catch {
        return '';
      }
    })();

    root.innerHTML = `
      <div class="min-h-screen bg-bg pb-16">
        <header class="sticky top-0 z-20 border-b border-line bg-surface/90 backdrop-blur-md">
          <div class="mx-auto flex h-16 max-w-2xl items-center gap-3 px-4 sm:px-6">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white" style="background:${escapeHtml(accent)}">
              ${logo ? `<img src="${escapeHtml(logo)}" alt="" class="h-full w-full object-cover"/>` : `<span class="text-sm font-extrabold">${escapeHtml((tenant.name || 'R').slice(0, 1).toUpperCase())}</span>`}
            </div>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold leading-tight text-ink">${escapeHtml(tenant.name)}</p>
              <p class="truncate text-xs text-muted">${escapeHtml(branch.name)}${table?.name ? ` · Table ${escapeHtml(table.name)}` : ''}</p>
            </div>
            <span id="track-live" class="hidden items-center gap-1.5 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11px] font-medium text-muted sm:inline-flex"><span class="h-1.5 w-1.5 rounded-full bg-subtle"></span><span>Connecting…</span></span>
            <button type="button" id="track-theme" class="btn-icon btn-ghost" aria-label="Toggle dark mode">${ic(getTheme() === 'dark' ? 'Sun' : 'Moon', 'h-[18px] w-[18px]')}</button>
          </div>
        </header>

        <main class="mx-auto max-w-2xl px-4 py-5 sm:px-6 sm:py-7">
          ${
            query.new === '1'
              ? `<div class="mb-4 flex items-start gap-3 rounded-2xl border border-primary/30 bg-primary-soft px-4 py-3.5 text-primary-strong animate-slide-up">
                  <span class="mt-0.5">${ic('CheckCircle2', 'h-5 w-5')}</span>
                  <div>
                    <p class="text-sm font-semibold">Order placed successfully!</p>
                    <p class="mt-0.5 text-xs opacity-90">Keep this page open — it updates live as the kitchen prepares your food.</p>
                  </div>
                </div>`
              : ''
          }

          <section class="card overflow-hidden animate-slide-up">
            <div class="relative overflow-hidden p-5 sm:p-6" style="background:linear-gradient(135deg, ${escapeHtml(accent)}1f, transparent 65%)">
              <div class="flex items-start justify-between gap-3">
                <div>
                  <p class="text-xs font-semibold uppercase tracking-wider text-muted">Order</p>
                  <h1 class="mt-1 text-2xl font-bold tracking-tight text-ink">${escapeHtml(order.orderNumber)}</h1>
                  <p class="mt-1 text-xs text-muted">Placed at ${escapeHtml(timeOnly(order.createdAt, tenant.timezone))}${table?.name ? ` · Table ${escapeHtml(table.name)}` : ''}</p>
                </div>
                <span class="${paymentMeta.cls}">${escapeHtml(paymentMeta.label)}</span>
              </div>
              <div class="mt-5 flex items-start gap-3 rounded-xl border border-line bg-surface/80 p-3.5">
                <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${view.tone}">${ic(view.icon, 'h-5 w-5')}</span>
                <div class="min-w-0">
                  <p class="text-sm font-semibold text-ink">${escapeHtml(view.title)}</p>
                  <p class="mt-0.5 text-sm leading-relaxed text-muted">${escapeHtml(view.text)}</p>
                </div>
              </div>

              ${
                order.status !== 'cancelled'
                  ? `<ol class="mt-5 grid grid-cols-4 gap-2" aria-label="Order progress">
                      ${STEPS.map((step, index) => {
                        const done = index < stepIndex;
                        const current = index === stepIndex;
                        return `<li class="flex flex-col items-center gap-1.5 text-center">
                          <span class="flex h-8 w-8 items-center justify-center rounded-full border text-xs font-bold transition ${
                            done ? 'border-primary bg-primary text-white' : current ? 'border-primary bg-primary-soft text-primary-strong ring-4 ring-primary/15' : 'border-line bg-surface text-subtle'
                          }">${done ? ic('Check', 'h-4 w-4') : ic(step.icon, 'h-4 w-4')}</span>
                          <span class="text-[11px] font-semibold ${done || current ? 'text-ink' : 'text-subtle'}">${step.label}</span>
                        </li>`;
                      }).join('')}
                    </ol>`
                  : ''
              }
            </div>

            ${
              order.billRequestedAt && order.paymentStatus !== 'paid'
                ? `<div class="mx-5 mb-1 flex items-center gap-2.5 rounded-xl border border-warning/30 bg-warning-soft px-3.5 py-3 text-sm text-warning-strong sm:mx-6">
                    ${ic('BellRing', 'h-4 w-4')}<span>Bill requested — a waiter will be with you shortly. You can pay in cash at the table.</span>
                  </div>`
                : ''
            }

            <div class="border-t border-line px-5 py-4 sm:px-6">
              <h2 class="mb-3 text-sm font-semibold text-ink">Items</h2>
              <ul class="space-y-3">
                ${(order.items || [])
                  .map((item) => {
                    const meta = ITEM_STATUS_META[item.status] || ITEM_STATUS_META.pending;
                    return `<li class="flex items-start gap-3 ${item.status === 'cancelled' ? 'opacity-60' : ''}">
                      <span class="mt-0.5 flex h-6 min-w-6 items-center justify-center rounded-lg bg-surface2 px-1.5 text-xs font-bold tabular-nums text-ink">${item.quantity}×</span>
                      <div class="min-w-0 flex-1">
                        <div class="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
                          <p class="text-sm font-semibold ${item.status === 'cancelled' ? 'line-through' : ''} text-ink">${escapeHtml(item.name)}</p>
                          <span class="text-sm font-semibold tabular-nums text-ink">${escapeHtml(money(item.priceMinor * item.quantity, currency))}</span>
                        </div>
                        ${item.notes ? `<p class="mt-0.5 text-xs italic text-muted">${escapeHtml(item.notes)}</p>` : ''}
                        <div class="mt-1">${order.status !== 'cancelled' ? `<span class="${meta.cls}">${escapeHtml(meta.label)}</span>` : ''}</div>
                      </div>
                    </li>`;
                  })
                  .join('')}
              </ul>
            </div>

            <div class="border-t border-line bg-surface2/50 px-5 py-4 sm:px-6">
              <dl class="space-y-1.5 text-sm">
                <div class="flex justify-between text-muted"><dt>Subtotal</dt><dd class="tabular-nums text-ink">${escapeHtml(money(order.subtotalMinor, currency))}</dd></div>
                <div class="flex justify-between text-muted"><dt>Tax (${escapeHtml(pctFromBps(order.taxRateBps))})</dt><dd class="tabular-nums text-ink">${escapeHtml(money(order.taxMinor, currency))}</dd></div>
                <div class="flex justify-between border-t border-line pt-2 text-base font-bold text-ink"><dt>Total</dt><dd class="tabular-nums">${escapeHtml(money(order.totalMinor, currency))}</dd></div>
                ${
                  order.paidMinor > 0
                    ? `<div class="flex justify-between text-muted"><dt>Paid</dt><dd class="tabular-nums text-primary-strong">−${escapeHtml(money(order.paidMinor, currency))}</dd></div>
                       ${
                         outstanding > 0
                           ? `<div class="flex justify-between font-semibold text-ink"><dt>Outstanding</dt><dd class="tabular-nums">${escapeHtml(money(outstanding, currency))}</dd></div>`
                           : `<p class="pt-1 text-right text-xs font-semibold text-primary-strong">Paid in full — thank you!</p>`
                       }`
                    : ''
                }
              </dl>
              ${
                order.status !== 'cancelled' && order.paymentStatus !== 'paid'
                  ? `<p class="mt-3 rounded-xl bg-surface px-3 py-2 text-xs leading-relaxed text-muted">${ic('Info', 'mr-1 inline h-3.5 w-3.5 align-[-3px]')}Payment is handled by your waiter at the table. Cash is accepted in this version — card payments are not yet available.</p>`
                  : ''
              }
            </div>
          </section>

          <div class="mt-5 flex flex-wrap items-center justify-center gap-2">
            ${lastMenuPath ? `<a href="${escapeHtml(lastMenuPath)}" class="btn-secondary">${ic('Plus', 'h-4 w-4')}Order more</a>` : ''}
            <button type="button" id="track-refresh" class="btn-secondary">${ic('RefreshCw', 'h-4 w-4')}Refresh status</button>
          </div>
          <p class="mt-4 text-center text-xs text-muted">${activeItems.length} item${activeItems.length === 1 ? '' : 's'} · Updates automatically ${query.new === '1' ? '' : 'while this page is open'}</p>
        </main>
      </div>
    `;

    root.querySelector('#track-theme')?.addEventListener('click', (event) => {
      const theme = toggleTheme();
      event.currentTarget.innerHTML = ic(theme === 'dark' ? 'Sun' : 'Moon', 'h-[18px] w-[18px]');
    });
    root.querySelector('#track-refresh')?.addEventListener('click', () => refresh(true));
  };

  const applyLiveIndicator = (connected) => {
    const chip = root.querySelector('#track-live');
    if (!chip) return;
    chip.innerHTML = `<span class="h-1.5 w-1.5 rounded-full ${connected ? 'bg-primary' : 'animate-pulse bg-warning'}"></span><span>${connected ? 'Live updates on' : 'Reconnecting…'}</span>`;
  };

  const updateFromOrder = (orderPayload) => {
    if (!orderPayload) return;
    state.order = { ...state.order, ...orderPayload };
    const snapshot = JSON.stringify(state.order);
    if (snapshot === lastSnapshot) return;
    lastSnapshot = snapshot;
    renderOrder();
  };

  async function refresh(showToast = false) {
    try {
      const res = await api.get(`/public/orders/${encodeURIComponent(token)}`, undefined, { auth: false });
      if (destroyed) return;
      state = { order: res.order, tenant: res.tenant, branch: res.branch, table: res.table };
      const snapshot = JSON.stringify(state.order);
      if (snapshot !== lastSnapshot || !root.querySelector('main')) {
        lastSnapshot = snapshot;
        renderOrder();
      }
      if (showToast) {
        const { toast } = await import('../../components/ui.js');
        toast('Status is up to date', 'info', { duration: 1600 });
      }
    } catch (err) {
      if (destroyed) return;
      if (!state.order) {
        if (err?.code === 'ORDER_NOT_FOUND') renderError('Order not found', 'This tracking link is invalid or the order no longer exists. Ask your waiter for help.');
        else renderError('Could not load your order', errorMessage(err));
      }
    }
  }

  const start = async () => {
    renderLoading();
    await refresh();
    if (destroyed || !state.order) return;

    offs.push(joinTrack(token));
    const handler = (payload) => updateFromOrder(payload);
    for (const event of ['order:updated', 'order:item-updated', 'order:ready', 'order:served', 'order:cancelled']) {
      offs.push(onSocket(event, handler));
    }
    pollTimer = setInterval(() => refresh(false), 15000);
    offs.push(onConnectionState((connected) => applyLiveIndicator(connected)));
    offLive = () => {};
  };

  const offs = [];
  start();

  return () => {
    destroyed = true;
    if (pollTimer) clearInterval(pollTimer);
    offs.forEach((off) => {
      try {
        off();
      } catch {
        // ignore
      }
    });
  };
}
