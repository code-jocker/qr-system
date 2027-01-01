import { api, errorMessage } from '../../lib/api.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, money, dateTime, relativeTime, ROLE_META, SUB_STATUS_META } from '../../lib/format.js';
import { pageHeader, loadingBlock, errorBlock, emptyState, statusBadge, inlineAlert } from '../../components/ui.js';
import { donutChart } from '../../components/charts.js';
import { reloadOn, poll } from '../../lib/helpers.js';

const planStatus = (tenant) => {
  const sub = tenant.subscription;
  if (!sub) return { label: 'No plan', cls: 'badge-neutral' };
  return SUB_STATUS_META[sub.effectiveStatus || sub.status] || { label: sub.status, cls: 'badge-neutral' };
};

const actionMeta = (action) => {
  const prefix = String(action || '').split('.')[0] || 'event';
  return prefix;
};

export default function adminOverviewPage({ root }) {
  const state = { data: null, loading: true, error: '', destroyed: false };

  const metricCard = ({ label, value, sub = '', icon, tone = 'bg-surface2 text-muted' }) => `
    <div class="card p-5">
      <div class="flex items-start justify-between gap-3">
        <div class="min-w-0">
          <p class="stat-label">${escapeHtml(label)}</p>
          <p class="stat-value">${escapeHtml(value)}</p>
        </div>
        <span class="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${tone}">${ic(icon, 'h-5 w-5')}</span>
      </div>
      ${sub ? `<p class="mt-3 text-xs text-muted">${sub}</p>` : ''}
    </div>
  `;

  const render = () => {
    if (state.loading) {
      root.innerHTML = `${pageHeader({ title: 'Platform overview', subtitle: 'RESTROFLOW control plane' })}<div class="card">${loadingBlock(6)}</div>`;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Platform overview', subtitle: 'RESTROFLOW control plane' })}
        <div class="card">${errorBlock(state.error, 'data-adm-retry')}</div>
      `;
      root.querySelector('[data-adm-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    const { counts, planDistribution = [], recentTenants = [], recentAudit = [] } = state.data;
    const attention = [];
    if (counts.suspendedTenants > 0) attention.push(`${counts.suspendedTenants} suspended restaurant${counts.suspendedTenants === 1 ? '' : 's'}`);
    if (counts.pastDueSubscriptions > 0) attention.push(`${counts.pastDueSubscriptions} past-due subscription${counts.pastDueSubscriptions === 1 ? '' : 's'}`);
    const planItems = planDistribution.map((row) => ({ label: row.plan, value: row.count }));

    root.innerHTML = `
      ${pageHeader({
        title: 'Platform overview',
        subtitle: 'Every restaurant, subscription and recent action across RESTROFLOW',
        actions: `
          <a href="/admin/tenants" class="btn-primary btn-sm">${ic('Store', 'h-4 w-4')}Restaurants</a>
          <button type="button" id="adm-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
        `,
      })}

      ${
        attention.length
          ? `<div class="mb-5">${inlineAlert(`${escapeHtml(attention.join(' · '))}. <a href="/admin/tenants" class="font-semibold underline underline-offset-2">Review restaurants</a>`, 'warning')}</div>`
          : ''
      }

      <div class="mb-5 grid grid-cols-1 gap-4 sm:grid-cols-2 xl:grid-cols-4">
        ${metricCard({
          label: 'Restaurants',
          value: String(counts.tenants),
          sub: `${counts.suspendedTenants} suspended · ${Math.max(0, counts.tenants - counts.suspendedTenants)} active accounts`,
          icon: 'Store',
          tone: 'bg-primary-soft text-primary-strong',
        })}
        ${metricCard({
          label: 'Branches',
          value: String(counts.branches),
          sub: 'Across all restaurant accounts',
          icon: 'Building2',
          tone: 'bg-info-soft text-info',
        })}
        ${metricCard({
          label: 'Staff accounts',
          value: String(counts.users),
          sub: 'Excludes platform administrators',
          icon: 'Users',
          tone: 'bg-warning-soft text-warning-strong',
        })}
        ${metricCard({
          label: 'Active subscriptions',
          value: String(counts.activeSubscriptions),
          sub: `${counts.trialAccounts} on trial · ${counts.pastDueSubscriptions} past due`,
          icon: 'CreditCard',
          tone: 'bg-primary-soft text-primary-strong',
        })}
      </div>

      <div class="mb-5 grid grid-cols-1 gap-4 xl:grid-cols-3">
        <section class="card p-5">
          <div class="mb-4">
            <h2 class="section-title">Plan distribution</h2>
            <p class="mt-0.5 text-xs text-muted">Subscriptions per plan</p>
          </div>
          ${
            planItems.length
              ? donutChart({ items: planItems, formatValue: (v) => `${v} restaurant${v === 1 ? '' : 's'}`, centerLabel: 'Accounts', emptyMessage: 'No subscriptions yet' })
              : `<div class="py-10 text-center text-sm text-muted">No subscriptions yet — create a restaurant to get started.</div>`
          }
          ${
            planItems.length
              ? `<ul class="mt-4 space-y-1.5 border-t border-line pt-3 text-xs">
                  ${planItems
                    .map(
                      (item, idx) => `<li class="flex items-center justify-between gap-2">
                        <span class="flex min-w-0 items-center gap-2"><span class="h-2 w-2 shrink-0 rounded-full" style="background:${['#10B981', '#3B82F6', '#F59E0B', '#8B5CF6', '#EC4899', '#14B8A6', '#F97316', '#64748B'][idx % 8]}"></span><span class="truncate text-muted">${escapeHtml(item.label)}</span></span>
                        <span class="font-semibold tabular-nums text-ink">${item.value}</span>
                      </li>`,
                    )
                    .join('')}
                </ul>`
              : ''
          }
        </section>

        <section class="card overflow-hidden xl:col-span-2">
          <div class="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
            <div>
              <h2 class="section-title">Newest restaurants</h2>
              <p class="mt-0.5 text-xs text-muted">Latest accounts created on the platform</p>
            </div>
            <a href="/admin/tenants" class="btn-secondary btn-sm">Manage all${ic('ArrowRight', 'h-3.5 w-3.5')}</a>
          </div>
          ${
            recentTenants.length
              ? `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Restaurant</th><th>Plan</th><th>Subscription</th><th class="text-right">Branches</th><th class="text-right">Users</th><th class="text-right">Orders</th><th>Joined</th></tr></thead>
                    <tbody>
                      ${recentTenants
                        .map((t) => {
                          const subMeta = planStatus(t);
                          return `<tr>
                            <td>
                              <a href="/admin/tenants?focus=${escapeHtml(t.id)}" class="block text-sm font-semibold text-ink hover:text-primary-strong">${escapeHtml(t.name)}</a>
                              <span class="font-mono text-[11px] text-muted">${escapeHtml(t.slug)}</span>
                            </td>
                            <td class="text-xs text-ink">${escapeHtml(t.subscription?.plan?.name || '—')}</td>
                            <td>${statusBadge(subMeta)}</td>
                            <td class="text-right tabular-nums text-muted">${t.counts?.branches ?? 0}</td>
                            <td class="text-right tabular-nums text-muted">${t.counts?.users ?? 0}</td>
                            <td class="text-right tabular-nums text-muted">${t.counts?.orders ?? 0}</td>
                            <td class="whitespace-nowrap text-xs text-muted">${escapeHtml(relativeTime(t.createdAt))}</td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>`
              : emptyState({ icon: 'Store', title: 'No restaurants yet', text: 'Create the first restaurant account from the Restaurants page.' })
          }
        </section>
      </div>

      <section class="card overflow-hidden">
        <div class="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 class="section-title">Recent platform activity</h2>
            <p class="mt-0.5 text-xs text-muted">Latest audit events from restaurants and the console</p>
          </div>
          <a href="/admin/audit" class="btn-secondary btn-sm">Audit logs${ic('ArrowRight', 'h-3.5 w-3.5')}</a>
        </div>
        ${
          recentAudit.length
            ? `<ul class="divide-y divide-line">
                ${recentAudit
                  .map((log) => {
                    const role = ROLE_META[log.actorRole] || { label: log.actorRole || 'System', cls: 'badge-neutral' };
                    return `<li class="flex flex-col gap-1.5 px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0">
                        <p class="flex flex-wrap items-center gap-2 text-sm text-ink">
                          <span class="font-mono text-[11px] font-semibold text-primary-strong">${escapeHtml(log.action || 'event')}</span>
                          <span class="truncate">${escapeHtml(log.summary || '—')}</span>
                        </p>
                        <p class="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-muted">
                          <span>${escapeHtml(log.actorEmail || 'System')}</span>
                          <span class="${role.cls} !px-2 !py-0 !text-[10px]">${escapeHtml(role.label)}</span>
                          ${log.tenantName ? `<span>· ${escapeHtml(log.tenantName)}</span>` : '<span>· Platform</span>'}
                        </p>
                      </div>
                      <span class="shrink-0 text-xs text-muted" title="${escapeHtml(dateTime(log.createdAt))}">${escapeHtml(relativeTime(log.createdAt))}</span>
                    </li>`;
                  })
                  .join('')}
              </ul>`
            : emptyState({ icon: 'ScrollText', title: 'No audit events yet', text: 'Platform and restaurant activity will be logged here.' })
        }
      </section>
    `;

    root.querySelector('#adm-refresh')?.addEventListener('click', () => load(true));
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loading = true;
      render();
    }
    try {
      const res = await api.get('/admin/overview');
      if (state.destroyed) return;
      state.data = res;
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

  const offLive = reloadOn(['tenant:updated'], () => load(), 800);
  const stopPoll = poll(() => load(), 45000);

  return () => {
    state.destroyed = true;
    offLive();
    stopPoll();
  };
}
