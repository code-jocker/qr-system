import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, timeOnly, minutesSince, durationLabel, ORDER_STATUS_META, ITEM_STATUS_META, STATION_META, relativeTime } from '../../lib/format.js';
import { toast, confirmDialog, loadingBlock, errorBlock, emptyState, statusBadge } from '../../components/ui.js';
import { poll } from '../../lib/helpers.js';
import { onSocket } from '../../lib/socket.js';

const ACTIVE_STATUSES = ['pending', 'preparing', 'ready'];
const STATIONS = [
  { key: 'all', label: 'All stations' },
  { key: 'kitchen', label: 'Kitchen' },
  { key: 'bar', label: 'Bar' },
  { key: 'dessert', label: 'Dessert' },
  { key: 'other', label: 'Other' },
];

let audioCtx = null;
function playChime() {
  try {
    const Ctx = window.AudioContext || window.webkitAudioContext;
    if (!Ctx) return;
    if (!audioCtx) audioCtx = new Ctx();
    if (audioCtx.state === 'suspended') audioCtx.resume();
    const now = audioCtx.currentTime;
    [880, 1174].forEach((freq, index) => {
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.value = freq;
      const start = now + index * 0.16;
      gain.gain.setValueAtTime(0.0001, start);
      gain.gain.exponentialRampToValueAtTime(0.18, start + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + 0.28);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(start);
      osc.stop(start + 0.3);
    });
  } catch {
    // audio unavailable
  }
}

export default function kitchenDisplayPage({ root }) {
  const state = {
    orders: [],
    station: 'all',
    sound: localStorage.getItem('rf_kds_sound') === '1',
    loading: true,
    error: '',
    destroyed: false,
    busy: new Set(),
    flash: new Set(),
  };
  let ticker = null;

  const upsertOrder = (order) => {
    if (!order?.id) return;
    const index = state.orders.findIndex((o) => String(o.id) === String(order.id));
    if (!ACTIVE_STATUSES.includes(order.status)) {
      if (index >= 0) state.orders.splice(index, 1);
      return;
    }
    if (index >= 0) state.orders[index] = { ...state.orders[index], ...order };
    else state.orders.unshift(order);
  };

  const stationItems = (order) => (order.items || []).filter((item) => item.status !== 'cancelled' && (state.station === 'all' || item.station === state.station));

  const visibleTickets = () =>
    state.orders
      .filter((order) => ACTIVE_STATUSES.includes(order.status))
      .map((order) => ({ order, items: stationItems(order) }))
      .filter((entry) => entry.items.length > 0);

  const elapsedMeta = (iso) => {
    const mins = minutesSince(iso);
    if (mins >= 10) return { tone: 'border-danger bg-danger-soft text-danger-strong', label: durationLabel(mins), urgency: 'high' };
    if (mins >= 5) return { tone: 'border-warning/40 bg-warning-soft text-warning-strong', label: durationLabel(mins), urgency: 'medium' };
    return { tone: 'border-line bg-surface2 text-muted', label: durationLabel(mins), urgency: 'low' };
  };

  const renderItem = (order, item) => {
    const busy = state.busy.has(`${order.id}:${item.id}`) || state.busy.has(order.id);
    const meta = ITEM_STATUS_META[item.status] || ITEM_STATUS_META.pending;
    return `<li class="flex items-start gap-3 rounded-xl border border-line bg-surface px-3 py-2.5 ${item.status === 'ready' ? 'border-primary/30 bg-primary-soft/40' : ''} ${item.status === 'preparing' ? 'border-warning/30' : ''}">
      <span class="mt-0.5 flex h-7 min-w-7 items-center justify-center rounded-lg ${item.status === 'pending' ? 'bg-surface2 text-ink' : item.status === 'preparing' ? 'bg-warning-soft text-warning-strong' : 'bg-primary text-white'} px-1.5 text-sm font-bold tabular-nums">${item.quantity}×</span>
      <div class="min-w-0 flex-1">
        <div class="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
          <p class="text-sm font-semibold leading-snug text-ink">${escapeHtml(item.name)}</p>
          <span class="${meta.cls} !px-2 !py-0 !text-[10px]">${escapeHtml(meta.label)}</span>
        </div>
        ${item.notes ? `<p class="mt-1 rounded-lg bg-warning-soft px-2 py-1 text-xs font-medium italic text-warning-strong">${ic('Info', 'mr-1 inline h-3 w-3 align-[-2px]')}${escapeHtml(item.notes)}</p>` : ''}
        <div class="mt-2 flex flex-wrap items-center gap-1.5">
          ${
            item.status === 'pending'
              ? `<button type="button" class="btn-secondary btn-sm" data-item-action="preparing" data-order="${escapeHtml(order.id)}" data-item="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>${ic('Play', 'h-3.5 w-3.5')}Start</button>`
              : ''
          }
          ${
            item.status === 'preparing'
              ? `<button type="button" class="btn-primary btn-sm" data-item-action="ready" data-order="${escapeHtml(order.id)}" data-item="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>${ic('Check', 'h-3.5 w-3.5')}Mark ready</button>
                 <button type="button" class="btn-ghost btn-sm" data-item-action="pending" data-order="${escapeHtml(order.id)}" data-item="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>${ic('RotateCcw', 'h-3.5 w-3.5')}Back</button>`
              : ''
          }
          ${
            item.status === 'ready'
              ? `<button type="button" class="btn-ghost btn-sm" data-item-action="preparing" data-order="${escapeHtml(order.id)}" data-item="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>${ic('RotateCcw', 'h-3.5 w-3.5')}Reopen</button>`
              : ''
          }
          ${
            item.status !== 'cancelled'
              ? `<button type="button" class="btn-ghost btn-sm ml-auto text-danger-strong" data-item-action="cancel" data-order="${escapeHtml(order.id)}" data-item="${escapeHtml(item.id)}" ${busy ? 'disabled' : ''}>${ic('X', 'h-3.5 w-3.5')}Cancel item</button>`
              : ''
          }
        </div>
      </div>
    </li>`;
  };

  const renderTicket = ({ order, items }) => {
    const elapsed = elapsedMeta(order.createdAt);
    const statusMeta = ORDER_STATUS_META[order.status] || ORDER_STATUS_META.pending;
    const flash = state.flash.has(String(order.id));
    const pendingCount = items.filter((i) => i.status === 'pending').length;
    const preparingCount = items.filter((i) => i.status === 'preparing').length;
    const readyCount = items.filter((i) => i.status === 'ready').length;
    const orderBusy = state.busy.has(order.id);
    return `<article class="card flex flex-col overflow-hidden ${flash ? 'animate-scale-in ring-2 ring-primary/60' : ''} ${order.status === 'ready' ? 'border-primary/40' : ''}" data-ticket="${escapeHtml(order.id)}">
      <div class="flex items-start justify-between gap-3 border-b border-line px-4 py-3.5 ${order.status === 'pending' ? 'bg-info-soft/50' : order.status === 'preparing' ? 'bg-warning-soft/40' : 'bg-primary-soft/50'}">
        <div class="min-w-0">
          <div class="flex items-center gap-2">
            <h3 class="truncate font-mono text-base font-bold tracking-tight text-ink">${escapeHtml(order.orderNumber)}</h3>
            ${statusBadge(statusMeta)}
          </div>
          <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
            <span class="font-semibold text-ink">Table ${escapeHtml(order.tableName || '—')}</span>
            <span>·</span>
            <span>${order.source === 'qr' ? 'QR order' : 'Waiter order'}</span>
            ${order.customerName ? `<span>·</span><span class="truncate">${escapeHtml(order.customerName)}</span>` : ''}
          </p>
        </div>
        <div class="flex shrink-0 flex-col items-end gap-1.5">
          <span class="inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-bold tabular-nums ${elapsed.tone}" data-since="${escapeHtml(order.createdAt)}" data-prefix="">
            ${ic('Timer', 'h-3.5 w-3.5')}<span data-elapsed>${escapeHtml(elapsed.label)}</span>
          </span>
          <span class="text-[11px] text-muted">${escapeHtml(timeOnly(order.createdAt, store.tenant?.timezone))}</span>
        </div>
      </div>
      <ul class="flex-1 space-y-2 px-4 py-3.5">
        ${items.map((item) => renderItem(order, item)).join('')}
      </ul>
      <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line bg-surface2/50 px-4 py-2.5 text-[11px] font-medium text-muted">
        <span class="flex items-center gap-2">
          ${pendingCount ? `<span class="badge-neutral !px-2 !py-0 !text-[10px]">${pendingCount} waiting</span>` : ''}
          ${preparingCount ? `<span class="badge-warning !px-2 !py-0 !text-[10px]">${preparingCount} cooking</span>` : ''}
          ${readyCount ? `<span class="badge-primary !px-2 !py-0 !text-[10px]">${readyCount} ready</span>` : ''}
        </span>
        ${
          order.status === 'ready'
            ? `<span class="inline-flex items-center gap-1 font-semibold text-primary-strong">${ic('BellRing', 'h-3.5 w-3.5')}Ready for service</span>`
            : orderBusy
              ? `<span class="inline-flex items-center gap-1">${ic('Loader2', 'h-3.5 w-3.5 animate-ring')}Updating…</span>`
              : `<span>${escapeHtml(relativeTime(order.createdAt))}</span>`
        }
      </div>
    </article>`;
  };

  const renderBody = () => {
    if (state.loading) return `<div class="card">${loadingBlock(5)}</div>`;
    if (state.error) return `<div class="card">${errorBlock(state.error)}</div>`;
    const tickets = visibleTickets();
    if (!tickets.length) {
      return `<div class="card">${emptyState({
        icon: 'ChefHat',
        title: 'All quiet in the kitchen',
        text: state.station === 'all' ? 'New orders from QR tables and waiters appear here instantly.' : `No active tickets for the ${STATION_META[state.station]?.label || state.station} station right now.`,
      })}</div>`;
    }
    const cooking = tickets.filter((t) => t.order.status !== 'ready');
    const ready = tickets.filter((t) => t.order.status === 'ready');
    return `
      ${
        cooking.length
          ? `<section>
              <div class="mb-3 flex items-center gap-2">
                <h2 class="section-title">In the kitchen</h2>
                <span class="badge-neutral">${cooking.length}</span>
              </div>
              <div class="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">${cooking.map(renderTicket).join('')}</div>
            </section>`
          : ''
      }
      ${
        ready.length
          ? `<section class="${cooking.length ? 'mt-7' : ''}">
              <div class="mb-3 flex items-center gap-2">
                <h2 class="section-title">Ready — waiting to be served</h2>
                <span class="badge-primary">${ready.length}</span>
              </div>
              <div class="grid grid-cols-1 gap-4 md:grid-cols-2 2xl:grid-cols-3">${ready.map(renderTicket).join('')}</div>
            </section>`
          : ''
      }
    `;
  };

  const bindActions = () => {
    root.querySelectorAll('[data-item-action]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const { order: orderId, item: itemId, itemAction } = btn.dataset;
        if (state.busy.has(orderId)) return;
        if (itemAction === 'cancel') {
          const ok = await confirmDialog({
            title: 'Cancel this item?',
            message: 'The item will be removed from the order and the guest’s total will be recalculated. This cannot be undone.',
            confirmLabel: 'Cancel item',
            cancelLabel: 'Keep item',
            tone: 'danger',
          });
          if (!ok) return;
        }
        state.busy.add(orderId);
        state.busy.add(`${orderId}:${itemId}`);
        render();
        try {
          const res = await api.patch(`/orders/${orderId}/items/${itemId}`, { status: itemAction });
          if (res.order) upsertOrder(res.order);
          if (itemAction === 'cancel') toast('Item cancelled and total updated', 'success', { duration: 2200 });
        } catch (err) {
          toast(errorMessage(err), 'error');
        } finally {
          state.busy.delete(orderId);
          state.busy.delete(`${orderId}:${itemId}`);
          if (!state.destroyed) render();
        }
      }),
    );
  };

  const render = () => {
    const tickets = visibleTickets();
    const waiting = tickets.reduce((sum, t) => sum + t.items.filter((i) => i.status === 'pending').length, 0);
    const cookingCount = tickets.reduce((sum, t) => sum + t.items.filter((i) => i.status === 'preparing').length, 0);
    const readyCount = tickets.reduce((sum, t) => sum + t.items.filter((i) => i.status === 'ready').length, 0);

    root.innerHTML = `
      <div class="mb-6 flex flex-col gap-3 lg:flex-row lg:items-end lg:justify-between">
        <div class="min-w-0">
          <h1 class="page-title">Kitchen display</h1>
          <p class="page-subtitle">${escapeHtml(store.branch()?.name || 'Branch')} · ${escapeHtml(store.tenant?.name || '')} · tickets update live as orders arrive</p>
        </div>
        <div class="flex flex-wrap items-center gap-2">
          <button type="button" id="kds-sound" class="btn-secondary btn-sm" aria-pressed="${state.sound ? 'true' : 'false'}">${ic(state.sound ? 'Volume2' : 'VolumeX', 'h-4 w-4')}Sound ${state.sound ? 'on' : 'off'}</button>
          <button type="button" id="kds-fullscreen" class="btn-secondary btn-sm">${ic('Maximize', 'h-4 w-4')}Fullscreen</button>
          <button type="button" id="kds-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
        </div>
      </div>

      <div class="mb-5 flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
        <div class="segmented no-scrollbar max-w-full overflow-x-auto">
          ${STATIONS.map((s) => `<button type="button" class="segment ${state.station === s.key ? 'active' : ''}" data-station="${s.key}">${escapeHtml(s.label)}${s.key !== 'all' ? `<span class="ml-1 text-[10px] font-bold opacity-70">${tickets.reduce((n, t) => n + t.items.filter((i) => i.station === s.key).length, 0) || ''}</span>` : ''}</button>`).join('')}
        </div>
        <div class="flex flex-wrap items-center gap-2 text-xs text-muted">
          <span class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1"><span class="h-1.5 w-1.5 rounded-full bg-info"></span>${waiting} waiting</span>
          <span class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1"><span class="h-1.5 w-1.5 rounded-full bg-warning"></span>${cookingCount} cooking</span>
          <span class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1"><span class="h-1.5 w-1.5 rounded-full bg-primary"></span>${readyCount} ready</span>
        </div>
      </div>

      <div id="kds-body">${renderBody()}</div>
    `;

    root.querySelectorAll('[data-station]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.station = btn.dataset.station;
        render();
      }),
    );
    root.querySelector('#kds-sound').addEventListener('click', () => {
      state.sound = !state.sound;
      localStorage.setItem('rf_kds_sound', state.sound ? '1' : '0');
      if (state.sound) playChime();
      render();
    });
    root.querySelector('#kds-fullscreen').addEventListener('click', async () => {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch {
        toast('Fullscreen is not available in this browser', 'warning');
      }
    });
    root.querySelector('#kds-refresh').addEventListener('click', () => load(true));
    root.querySelector('#kds-body [data-retry]')?.addEventListener('click', () => load(true));
    bindActions();
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loading = true;
      state.error = '';
      render();
    }
    try {
      const res = await api.get('/orders', { status: 'active', limit: 100 });
      if (state.destroyed) return;
      state.orders = res.orders || [];
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loading = false;
    if (!state.destroyed) render();
  }

  render();
  load();

  ticker = setInterval(() => {
    root.querySelectorAll('[data-since]').forEach((node) => {
      const label = node.querySelector('[data-elapsed]');
      if (label) label.textContent = durationLabel(minutesSince(node.dataset.since));
    });
  }, 15000);

  const offs = [];
  const apply = (order) => {
    if (state.destroyed || !order) return;
    upsertOrder(order);
    render();
  };
  offs.push(
    onSocket('order:created', (order) => {
      if (order?.id) {
        const flashId = String(order.id);
        state.flash.add(flashId);
        setTimeout(() => {
          state.flash.delete(flashId);
          if (!state.destroyed) render();
        }, 6000);
      }
      if (state.sound) playChime();
      apply(order);
    }),
  );
  ['order:updated', 'order:item-updated', 'order:ready', 'order:served', 'order:cancelled'].forEach((event) => offs.push(onSocket(event, (order) => apply(order))));
  offs.push(
    onSocket('payment:created', (payload) => {
      if (payload?.order) apply(payload.order);
    }),
  );

  const stopPoll = poll(() => load(), 25000);

  return () => {
    state.destroyed = true;
    if (ticker) clearInterval(ticker);
    stopPoll();
    offs.forEach((off) => {
      try {
        off();
      } catch {
        // ignore
      }
    });
  };
}
