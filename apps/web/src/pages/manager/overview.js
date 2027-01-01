import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import {
  escapeHtml,
  money,
  moneyShort,
  shortDayLabel,
  timeOnly,
  relativeTime,
  ORDER_STATUS_META,
  PAYMENT_STATUS_META,
} from '../../lib/format.js';
import { pageHeader, loadingBlock, errorBlock, emptyState, statusBadge, inlineAlert } from '../../components/ui.js';
import { areaChart, donutChart, barList } from '../../components/charts.js';
import { currency, reloadOn, poll } from '../../lib/helpers.js';

export default function managerOverviewPage({ root }) {
  const state = { data: null, loading: true, error: null, featureBlocked: false, destroyed: false };

  const metricCard = ({ label, value, sub = '', icon, tone = 'bg-surface2 text-muted', trend = null, trendLabel = '' }) => `
    <div class="card p-5">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="stat-label">${escapeHtml(label)}</p>
          <p class="stat-value">${escapeHtml(value)}</p>
        </div>
        <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}">${ic(icon, 'h-5 w-5')}</span>
      </div>
      <div class="mt-3 flex flex-wrap items-center gap-2 text-xs">
        ${
          trend !== null && trend !== undefined
            ? `<span class="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-semibold ${trend >= 0 ? 'bg-primary-soft text-primary-strong' : 'bg-danger-soft text-danger-strong'}">
                ${ic(trend >= 0 ? 'TrendingUp' : 'TrendingDown', 'h-3.5 w-3.5')}${trend >= 0 ? '+' : ''}${trend}%
              </span>
              <span class="text-muted">vs yesterday</span>`
            : trendLabel
              ? `<span class="text-muted">${escapeHtml(trendLabel)}</span>`
              : ''
        }
        ${sub ? `<span class="text-muted">${escapeHtml(sub)}</span>` : ''}
      </div>
    </div>
  `;

  const render = () => {
    const cur = currency();
    if (state.loading) {
      root.innerHTML = `${pageHeader({ title: 'Overview', subtitle: 'Loading your restaurant snapshot…' })}<div class="card">${loadingBlock(6)}</div>`;
      return;
    }
    if (state.featureBlocked) {
      root.innerHTML = `
        ${pageHeader({ title: 'Overview', subtitle: 'Live snapshot of today’s service' })}
        <div class="card">${emptyState({
          icon: 'BarChart3',
          title: 'Reports are not included in your plan',
          text: 'Upgrade to a plan with reporting enabled to see sales metrics and trends. Floor, kitchen and cashier views still work normally.',
        })}</div>
      `;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Overview', subtitle: 'Live snapshot of today’s service' })}
        <div class="card">${errorBlock(state.error, 'data-ov-retry')}</div>
      `;
      root.querySelector('[data-ov-retry]')?.addEventListener('click', () => load(true));
      return;
    }
    const data = state.data;
    const m = data.metrics || {};
    const series = (data.salesSeries || []).map((s) => ({ label: shortDayLabel(s.key), value: s.salesMinor, sub: `${s.orders} orders` }));
    const categories = (data.categorySales || []).map((c) => ({ label: c.name, value: c.revenueMinor }));
    const popular = (data.popularProducts || []).map((p) => ({ label: p.name, value: p.quantity, sub: moneyShort(p.revenueMinor, cur) }));

    root.innerHTML = `
      ${pageHeader({
        title: 'Overview',
        subtitle: `${store.branch()?.name || 'Branch'} · today at a glance (${store.tenant?.timezone || 'UTC'})`,
        actions: `
          <a href="/waiter" class="btn-secondary btn-sm">${ic('LayoutGrid', 'h-4 w-4')}Floor</a>
          <a href="/kitchen" class="btn-secondary btn-sm">${ic('ChefHat', 'h-4 w-4')}Kitchen</a>
          <a href="/cashier" class="btn-secondary btn-sm">${ic('CreditCard', 'h-4 w-4')}Cashier</a>
          <button type="button" id="ov-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
        `,
      })}

      ${
        m.unpaidOrders > 0
          ? `<div class="mb-5">${inlineAlert(`${m.unpaidOrders} order${m.unpaidOrders === 1 ? '' : 's'} still unpaid — ${escapeHtml(money(m.unpaidAmountMinor, cur))} outstanding. <a href="/cashier" class="font-semibold underline underline-offset-2">Open cashier POS</a>`, 'warning')}</div>`
          : ''
      }

      <div class="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        ${metricCard({
          label: "Today's sales",
          value: money(m.todaySalesMinor, cur),
          icon: 'Banknote',
          tone: 'bg-primary-soft text-primary-strong',
          trend: m.changePct,
          trendLabel: m.changePct === null ? `Yesterday: ${money(m.yesterdaySalesMinor, cur)}` : '',
        })}
        ${metricCard({
          label: "Today's orders",
          value: String(m.todayOrders || 0),
          icon: 'ClipboardList',
          tone: 'bg-info-soft text-info',
          trendLabel: `Avg order ${money(m.averageOrderValueMinor, cur)}`,
        })}
        ${metricCard({
          label: 'Active kitchen',
          value: String((m.pendingOrders || 0) + (m.preparingOrders || 0) + (m.readyOrders || 0)),
          icon: 'ChefHat',
          tone: 'bg-warning-soft text-warning-strong',
          trendLabel: `${m.pendingOrders || 0} pending · ${m.preparingOrders || 0} preparing · ${m.readyOrders || 0} ready`,
        })}
        ${metricCard({
          label: 'Unpaid balance',
          value: money(m.unpaidAmountMinor, cur),
          icon: 'Wallet',
          tone: 'bg-danger-soft text-danger-strong',
          trendLabel: `${m.unpaidOrders || 0} open order${m.unpaidOrders === 1 ? '' : 's'}`,
        })}
      </div>

      <div class="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <section class="card p-5 xl:col-span-2">
          <div class="mb-4 flex items-center justify-between gap-3">
            <div>
              <h2 class="section-title">Sales — last 7 days</h2>
              <p class="mt-0.5 text-xs text-muted">Order totals including tax, excluding cancelled orders</p>
            </div>
            <span class="badge-neutral">${escapeHtml(cur)}</span>
          </div>
          ${areaChart({ data: series, formatValue: (v) => moneyShort(Math.round(v), cur), emptyMessage: 'No sales in the last 7 days yet' })}
        </section>
        <section class="card p-5">
          <div class="mb-4">
            <h2 class="section-title">Sales by category</h2>
            <p class="mt-0.5 text-xs text-muted">Today’s item revenue</p>
          </div>
          ${donutChart({ items: categories, formatValue: (v) => moneyShort(Math.round(v), cur), centerLabel: 'Today', emptyMessage: 'No category sales yet today' })}
        </section>
      </div>

      <div class="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card p-5">
          <div class="mb-4">
            <h2 class="section-title">Popular dishes today</h2>
            <p class="mt-0.5 text-xs text-muted">Ranked by quantity sold</p>
          </div>
          ${barList({ items: popular, formatValue: (v) => `${v} sold` })}
        </section>
        <section class="card overflow-hidden">
          <div class="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div>
              <h2 class="section-title">Recent orders</h2>
              <p class="mt-0.5 text-xs text-muted">Latest activity in this branch</p>
            </div>
            <a href="/manager/orders" class="btn-secondary btn-sm">View all${ic('ArrowRight', 'h-3.5 w-3.5')}</a>
          </div>
          ${
            (data.recentOrders || []).length
              ? `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Order</th><th>Table</th><th>Status</th><th class="text-right">Total</th><th>Time</th></tr></thead>
                    <tbody>
                      ${data.recentOrders
                        .map((o) => {
                          const statusMeta = ORDER_STATUS_META[o.status] || ORDER_STATUS_META.pending;
                          const payMeta = PAYMENT_STATUS_META[o.paymentStatus] || PAYMENT_STATUS_META.unpaid;
                          return `<tr>
                            <td>
                              <span class="font-mono text-xs font-bold text-ink">${escapeHtml(o.orderNumber)}</span>
                              <p class="mt-0.5 text-[11px] text-muted">${o.source === 'qr' ? 'QR' : 'Waiter'}${o.customerName ? ` · ${escapeHtml(o.customerName)}` : ''}</p>
                            </td>
                            <td class="text-sm">${escapeHtml(o.tableName || '—')}</td>
                            <td><div class="flex flex-wrap gap-1">${statusBadge(statusMeta)}${statusBadge(payMeta)}</div></td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(o.totalMinor, cur))}</td>
                            <td class="whitespace-nowrap text-xs text-muted" title="${escapeHtml(timeOnly(o.createdAt, store.tenant?.timezone))}">${escapeHtml(relativeTime(o.createdAt))}</td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({ icon: 'Receipt', title: 'No orders yet', text: 'Orders from QR tables and waiters will show up here.' })
          }
        </section>
      </div>
    `;

    root.querySelector('#ov-refresh')?.addEventListener('click', () => load(true));
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loading = true;
      render();
    }
    try {
      const res = await api.get('/reports/dashboard');
      if (state.destroyed) return;
      state.data = res;
      state.error = null;
      state.featureBlocked = false;
    } catch (err) {
      if (state.destroyed) return;
      if (err?.code === 'PLAN_FEATURE') {
        state.featureBlocked = true;
        state.error = null;
      } else {
        state.error = errorMessage(err);
      }
    }
    state.loading = false;
    if (!state.destroyed) render();
  }

  render();
  load();

  const offLive = reloadOn(['order:created', 'order:updated', 'order:item-updated', 'order:ready', 'order:served', 'order:cancelled', 'payment:created'], () => {
    if (!state.featureBlocked) load();
  }, 600);
  const stopPoll = poll(() => {
    if (!state.featureBlocked) load();
  }, 30000);

  return () => {
    state.destroyed = true;
    offLive();
    stopPoll();
  };
}
