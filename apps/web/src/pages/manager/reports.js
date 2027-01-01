import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, money, moneyShort, shortDayLabel, PAYMENT_STATUS_META } from '../../lib/format.js';
import { pageHeader, loadingBlock, errorBlock, emptyState, inlineAlert, statusBadge } from '../../components/ui.js';
import { areaChart, donutChart, barList, PALETTE } from '../../components/charts.js';
import { currency, todayInput } from '../../lib/helpers.js';

const GRANULARITIES = [
  { key: 'daily', label: 'Daily' },
  { key: 'weekly', label: 'Weekly' },
  { key: 'monthly', label: 'Monthly' },
];

const bucketLabel = (key, granularity) => {
  if (granularity === 'daily') return shortDayLabel(key);
  if (granularity === 'weekly') return `Wk ${String(key).replace(/^.*?-?W/, 'W')}`;
  return String(key);
};

export default function managerReportsPage({ root }) {
  const today = todayInput();
  const monthAgo = todayInput(-29);
  const state = {
    granularity: 'daily',
    from: monthAgo,
    to: today,
    sales: null,
    products: null,
    categories: null,
    payments: null,
    branches: null,
    loading: true,
    error: '',
    featureBlocked: false,
    destroyed: false,
  };

  const rangeQuery = () => {
    const q = {};
    if (state.from) q.from = new Date(`${state.from}T00:00:00`).toISOString();
    if (state.to) q.to = new Date(`${state.to}T23:59:59.999`).toISOString();
    return q;
  };

  const render = () => {
    const cur = currency();
    if (state.featureBlocked) {
      root.innerHTML = `
        ${pageHeader({ title: 'Reports', subtitle: 'Sales, products, payments and branch performance' })}
        <div class="card">${emptyState({
          icon: 'BarChart3',
          title: 'Reports are not included in your plan',
          text: 'Upgrade your subscription to unlock sales analytics, product performance and payment breakdowns.',
        })}</div>
      `;
      return;
    }
    if (state.loading) {
      root.innerHTML = `${pageHeader({ title: 'Reports', subtitle: 'Loading analytics…' })}<div class="card">${loadingBlock(7)}</div>`;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Reports', subtitle: 'Sales, products, payments and branch performance' })}
        <div class="card">${errorBlock(state.error, 'data-rep-retry')}</div>
      `;
      root.querySelector('[data-rep-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    const sales = state.sales;
    const buckets = sales?.buckets || [];
    const totals = sales?.totals || {};
    const series = buckets.map((b) => ({ label: bucketLabel(b.key, state.granularity), value: b.salesMinor, sub: `${b.orders} orders · ${moneyShort(b.collectedMinor, cur)} collected` }));
    const products = state.products?.products || [];
    const categories = state.categories?.categories || [];
    const byMethod = state.payments?.byMethod || [];
    const byStatus = state.payments?.orderPaymentStatus || [];
    const branches = state.branches?.branches || [];
    const catItems = categories.map((c, idx) => ({ label: c.name, value: c.revenueMinor, color: PALETTE[idx % PALETTE.length] }));

    root.innerHTML = `
      ${pageHeader({
        title: 'Reports',
        subtitle: `${store.branch()?.name || 'Branch'} · ${store.tenant?.timezone || 'UTC'} · cash payments only`,
        actions: `<button type="button" id="rep-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}

      <section class="card mb-5 p-4 sm:p-5">
        <form id="rep-filters" class="flex flex-wrap items-end gap-3" novalidate>
          <div>
            <label class="label" for="rep-from">From</label>
            <input id="rep-from" type="date" class="input" value="${escapeHtml(state.from)}" max="${todayInput(1)}" />
          </div>
          <div>
            <label class="label" for="rep-to">To</label>
            <input id="rep-to" type="date" class="input" value="${escapeHtml(state.to)}" max="${todayInput(1)}" />
          </div>
          <div>
            <span class="label">Sales granularity</span>
            <div class="segmented" id="rep-granularity">
              ${GRANULARITIES.map((g) => `<button type="button" class="segment ${state.granularity === g.key ? 'active' : ''}" data-granularity="${g.key}">${g.label}</button>`).join('')}
            </div>
          </div>
          <button type="submit" class="btn-primary btn-sm">${ic('Filter', 'h-4 w-4')}Apply</button>
          <button type="button" id="rep-reset" class="btn-ghost btn-sm">Reset to 30 days</button>
        </form>
      </section>

      <div class="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        <div class="card p-5"><p class="stat-label">Sales in period</p><p class="stat-value">${escapeHtml(money(totals.salesMinor || 0, cur))}</p><p class="mt-2 text-xs text-muted">Order totals incl. tax, excl. cancelled</p></div>
        <div class="card p-5"><p class="stat-label">Orders</p><p class="stat-value">${escapeHtml(String(totals.orders || 0))}</p><p class="mt-2 text-xs text-muted">Avg ${escapeHtml(money(totals.orders ? Math.round((totals.salesMinor || 0) / totals.orders) : 0, cur))}</p></div>
        <div class="card p-5"><p class="stat-label">Cash collected</p><p class="stat-value">${escapeHtml(money(totals.collectedMinor || 0, cur))}</p><p class="mt-2 text-xs text-muted">Payments recorded in period</p></div>
        <div class="card p-5"><p class="stat-label">Outstanding</p><p class="stat-value">${escapeHtml(money(byStatus.reduce((sum, row) => sum + row.outstandingMinor, 0), cur))}</p><p class="mt-2 text-xs text-muted">Unpaid balance on open orders</p></div>
      </div>

      <section class="card mb-5 p-5">
        <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 class="section-title">Sales trend</h2>
            <p class="mt-0.5 text-xs text-muted">${escapeHtml(state.from || 'earliest')} → ${escapeHtml(state.to || 'today')} · ${escapeHtml(state.granularity)}</p>
          </div>
          <span class="badge-neutral">${escapeHtml(cur)}</span>
        </div>
        ${areaChart({ data: series, formatValue: (v) => moneyShort(Math.round(v), cur), emptyMessage: 'No sales in this range yet' })}
      </section>

      <div class="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <section class="card overflow-hidden xl:col-span-2">
          <div class="border-b border-line px-5 py-4">
            <h2 class="section-title">Sales by period</h2>
            <p class="mt-0.5 text-xs text-muted">Match the chart above — collected is cash actually received</p>
          </div>
          ${
            buckets.length
              ? `<div class="max-h-[420px] overflow-auto">
                  <table class="data-table">
                    <thead><tr><th>Period</th><th class="text-right">Orders</th><th class="text-right">Sales</th><th class="text-right">Collected</th></tr></thead>
                    <tbody>
                      ${buckets
                        .map(
                          (b) => `<tr>
                            <td class="whitespace-nowrap text-sm font-medium text-ink">${escapeHtml(b.key)}</td>
                            <td class="text-right tabular-nums text-muted">${b.orders}</td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(b.salesMinor, cur))}</td>
                            <td class="text-right tabular-nums text-muted">${escapeHtml(money(b.collectedMinor, cur))}</td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({ icon: 'LineChart', title: 'No buckets in this range', text: 'Pick a wider date range or a coarser granularity.' })
          }
        </section>
        <section class="card p-5">
          <div class="mb-4">
            <h2 class="section-title">Category mix</h2>
            <p class="mt-0.5 text-xs text-muted">Revenue by menu category in period</p>
          </div>
          ${donutChart({ items: catItems, formatValue: (v) => moneyShort(Math.round(v), cur), centerLabel: 'Period', emptyMessage: 'No category sales in this range' })}
        </section>
      </div>

      <div class="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card overflow-hidden">
          <div class="border-b border-line px-5 py-4">
            <h2 class="section-title">Top products</h2>
            <p class="mt-0.5 text-xs text-muted">By revenue, cancelled items excluded (top 50)</p>
          </div>
          ${
            products.length
              ? `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Product</th><th>Category</th><th class="text-right">Qty</th><th class="text-right">Revenue</th></tr></thead>
                    <tbody>
                      ${products
                        .map(
                          (p) => `<tr>
                            <td class="text-sm font-medium text-ink">${escapeHtml(p.name)}</td>
                            <td class="text-xs text-muted">${escapeHtml(p.category || '—')}</td>
                            <td class="text-right tabular-nums text-muted">${p.quantity}</td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(p.revenueMinor, cur))}</td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({ icon: 'Package', title: 'No product sales', text: 'Products sold in this period will be ranked here.' })
          }
        </section>
        <section class="card overflow-hidden">
          <div class="border-b border-line px-5 py-4">
            <h2 class="section-title">Categories</h2>
            <p class="mt-0.5 text-xs text-muted">Revenue and quantity by category</p>
          </div>
          ${barList({ items: categories.map((c) => ({ label: c.name, value: c.revenueMinor, sub: `${c.quantity} sold` })), formatValue: (v) => moneyShort(Math.round(v), cur) })}
        </section>
      </div>

      <div class="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-2">
        <section class="card overflow-hidden">
          <div class="border-b border-line px-5 py-4">
            <h2 class="section-title">Payments collected by method</h2>
            <p class="mt-0.5 text-xs text-muted">Only cash is integrated in this version</p>
          </div>
          ${
            byMethod.length
              ? `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Method</th><th class="text-right">Payments</th><th class="text-right">Total</th></tr></thead>
                    <tbody>
                      ${byMethod
                        .map(
                          (m) => `<tr>
                            <td><span class="badge-primary">${escapeHtml(String(m.method || 'cash').toUpperCase())}</span></td>
                            <td class="text-right tabular-nums text-muted">${m.count}</td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(m.totalMinor, cur))}</td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({ icon: 'Banknote', title: 'No payments in this period', text: 'Cash payments recorded by the cashier will be summarised here.' })
          }
        </section>
        <section class="card overflow-hidden">
          <div class="border-b border-line px-5 py-4">
            <h2 class="section-title">Order payment status</h2>
            <p class="mt-0.5 text-xs text-muted">Orders created in this period by settlement state</p>
          </div>
          ${
            byStatus.length
              ? `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Status</th><th class="text-right">Orders</th><th class="text-right">Total</th><th class="text-right">Paid</th><th class="text-right">Outstanding</th></tr></thead>
                    <tbody>
                      ${byStatus
                        .map((row) => {
                          const meta = PAYMENT_STATUS_META[row.status] || PAYMENT_STATUS_META.unpaid;
                          return `<tr>
                            <td>${statusBadge(meta)}</td>
                            <td class="text-right tabular-nums text-muted">${row.count}</td>
                            <td class="text-right tabular-nums">${escapeHtml(money(row.totalMinor, cur))}</td>
                            <td class="text-right tabular-nums text-muted">${escapeHtml(money(row.paidMinor, cur))}</td>
                            <td class="text-right font-semibold tabular-nums">${escapeHtml(money(row.outstandingMinor, cur))}</td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({ icon: 'CreditCard', title: 'No orders in this period', text: 'Order payment status is calculated from non-cancelled orders.' })
          }
        </section>
      </div>

      <section class="card overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 class="section-title">Branch performance</h2>
            <p class="mt-0.5 text-xs text-muted">All branches of ${escapeHtml(store.tenant?.name || 'your restaurant')} for the selected period</p>
          </div>
          ${!store.canFeature('multiBranch') ? inlineAlert('Multi-branch reporting is part of the multi-branch feature; totals below cover every branch on your account.', 'info') : ''}
        </div>
        ${
          branches.length
            ? `<div class="overflow-x-auto">
                <table class="data-table">
                  <thead><tr><th>Branch</th><th class="text-right">Orders</th><th class="text-right">Sales</th><th class="text-right">Avg order</th><th class="text-right">Cash collected</th><th class="text-right">Payments</th></tr></thead>
                  <tbody>
                    ${branches
                      .map(
                        (b) => `<tr>
                          <td>
                            <span class="text-sm font-medium text-ink">${escapeHtml(b.name)}</span>
                            ${b.isActive ? '' : '<span class="badge-neutral ml-1 !px-2 !py-0 !text-[10px]">Inactive</span>'}
                          </td>
                          <td class="text-right tabular-nums text-muted">${b.orders}</td>
                          <td class="text-right font-semibold tabular-nums">${escapeHtml(money(b.salesMinor, cur))}</td>
                          <td class="text-right tabular-nums text-muted">${escapeHtml(money(b.averageOrderValueMinor, cur))}</td>
                          <td class="text-right tabular-nums">${escapeHtml(money(b.collectedMinor, cur))}</td>
                          <td class="text-right tabular-nums text-muted">${b.payments}</td>
                        </tr>`,
                      )
                      .join('')}
                  </tbody>
                </table>
              </div>`
            : `<div class="p-5">${emptyState({ icon: 'Building2', title: 'No branches found', text: 'Create a branch in Settings → Branches to see per-branch performance.' })}</div>`
        }
      </section>
    `;

    root.querySelector('#rep-refresh')?.addEventListener('click', () => load(true));
    root.querySelector('#rep-reset')?.addEventListener('click', () => {
      state.from = todayInput(-29);
      state.to = todayInput();
      state.granularity = 'daily';
      load(true);
    });
    const form = root.querySelector('#rep-filters');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      const nextFrom = form.querySelector('#rep-from').value;
      const nextTo = form.querySelector('#rep-to').value;
      if (nextFrom && nextTo && nextFrom > nextTo) {
        state.from = nextTo;
        state.to = nextFrom;
      } else {
        state.from = nextFrom;
        state.to = nextTo;
      }
      load(true);
    });
    root.querySelectorAll('#rep-granularity [data-granularity]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.granularity = btn.dataset.granularity;
        load(true);
      }),
    );
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loading = true;
      render();
    }
    try {
      const range = rangeQuery();
      const [sales, products, categories, payments, branches] = await Promise.all([
        api.get('/reports/sales', { ...range, granularity: state.granularity }),
        api.get('/reports/products', range),
        api.get('/reports/categories', range),
        api.get('/reports/payments', range),
        api.get('/reports/branches', range),
      ]);
      if (state.destroyed) return;
      state.sales = sales;
      state.products = products;
      state.categories = categories;
      state.payments = payments;
      state.branches = branches;
      state.error = '';
      state.featureBlocked = false;
    } catch (err) {
      if (state.destroyed) return;
      if (err?.code === 'PLAN_FEATURE') {
        state.featureBlocked = true;
        state.error = '';
      } else {
        state.error = errorMessage(err);
      }
    }
    state.loading = false;
    if (!state.destroyed) render();
  }

  render();
  load();

  return () => {
    state.destroyed = true;
  };
}
