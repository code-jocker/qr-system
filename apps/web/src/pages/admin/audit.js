import { api, errorMessage } from '../../lib/api.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, dateTime, relativeTime, ROLE_META } from '../../lib/format.js';
import {
  pageHeader,
  loadingBlock,
  errorBlock,
  emptyState,
  pagination,
} from '../../components/ui.js';

const ACTION_HINTS = ['tenant.', 'tenant.subscription', 'plan.', 'admin.', 'branch.', 'auth.'];

const ACTION_META = {
  tenant: { label: 'Restaurant', cls: 'badge-info' },
  plan: { label: 'Plan', cls: 'badge-primary' },
  admin: { label: 'Admin', cls: 'badge-warning' },
  branch: { label: 'Branch', cls: 'badge-neutral' },
  auth: { label: 'Auth', cls: 'badge-neutral' },
  order: { label: 'Order', cls: 'badge-neutral' },
  payment: { label: 'Payment', cls: 'badge-primary' },
  staff: { label: 'Staff', cls: 'badge-warning' },
  settings: { label: 'Settings', cls: 'badge-warning' },
  product: { label: 'Menu', cls: 'badge-neutral' },
  category: { label: 'Menu', cls: 'badge-neutral' },
  table: { label: 'Tables', cls: 'badge-neutral' },
  printer: { label: 'Printing', cls: 'badge-neutral' },
  print_job: { label: 'Printing', cls: 'badge-neutral' },
  print_agent: { label: 'Printing', cls: 'badge-neutral' },
};

const actionMeta = (action) => {
  if (!action) return { label: 'Event', cls: 'badge-neutral' };
  const prefix = String(action).split('.')[0];
  return ACTION_META[prefix] || { label: prefix, cls: 'badge-neutral' };
};

export default function adminAuditPage({ root, query }) {
  const initialTenant = query?.tenantId && /^[a-f0-9]{24}$/i.test(query.tenantId) ? query.tenantId : '';
  const state = {
    logs: [],
    total: 0,
    page: 1,
    pages: 1,
    action: '',
    tenantId: initialTenant,
    tenants: [],
    loaded: false,
    error: '',
    destroyed: false,
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loaded = false;
      state.error = '';
      renderList();
    }
    try {
      const q = { page: state.page, limit: 40 };
      if (state.action) q.action = state.action;
      if (state.tenantId) q.tenantId = state.tenantId;
      const res = await api.get('/admin/audit-logs', q);
      if (state.destroyed) return;
      state.logs = res.logs || [];
      state.total = res.total || 0;
      state.page = res.page || 1;
      state.pages = res.pages || 1;
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loaded = true;
    if (!state.destroyed) renderList();
  }

  async function loadTenants() {
    try {
      const res = await api.get('/admin/tenants', { page: 1, limit: 100 });
      if (state.destroyed) return;
      state.tenants = res.tenants || [];
      const select = root.querySelector('#aa-tenant');
      if (select) {
        select.innerHTML = tenantOptionsHtml();
        select.value = state.tenantId;
      }
    } catch {
      // tenant filter stays limited to "All restaurants" if the list cannot be fetched
    }
  }

  const tenantOptionsHtml = () => `
    <option value="">All restaurants</option>
    ${state.tenants.map((t) => `<option value="${escapeHtml(t.id)}">${escapeHtml(t.name)}</option>`).join('')}
  `;

  const renderList = () => {
    const listEl = root.querySelector('#aa-list');
    if (!listEl) return;
    if (!state.loaded && !state.error) {
      listEl.innerHTML = `<div class="card">${loadingBlock(8)}</div>`;
      return;
    }
    if (state.error) {
      listEl.innerHTML = `<div class="card">${errorBlock(state.error, 'data-aa-retry')}</div>`;
      listEl.querySelector('[data-aa-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    listEl.innerHTML = `
      <section class="card overflow-hidden">
        ${
          !state.logs.length
            ? emptyState({
                icon: 'ScrollText',
                title: 'No audit events match',
                text: state.action || state.tenantId ? 'Try clearing the action prefix or choosing another restaurant.' : 'Platform and restaurant activity will appear here as it happens.',
              })
            : `<div class="overflow-x-auto">
                <table class="data-table">
                  <thead><tr><th>When</th><th>Restaurant</th><th>Actor</th><th>Action</th><th>Summary</th><th>IP</th></tr></thead>
                  <tbody>
                    ${state.logs
                      .map((log) => {
                        const meta = actionMeta(log.action);
                        const role = ROLE_META[log.actorRole] || { label: log.actorRole || 'System', cls: 'badge-neutral' };
                        return `<tr>
                          <td class="whitespace-nowrap text-xs">
                            <span class="block font-medium text-ink">${escapeHtml(dateTime(log.createdAt))}</span>
                            <span class="text-muted">${escapeHtml(relativeTime(log.createdAt))}</span>
                          </td>
                          <td class="text-xs">${
                            log.tenantName
                              ? `<span class="block max-w-[160px] truncate font-medium text-ink" title="${escapeHtml(log.tenantName)}">${escapeHtml(log.tenantName)}</span>`
                              : '<span class="badge-neutral !px-2 !py-0 !text-[10px]">Platform</span>'
                          }</td>
                          <td class="text-xs">
                            <span class="block max-w-[180px] truncate font-medium text-ink" title="${escapeHtml(log.actorEmail || '')}">${escapeHtml(log.actorEmail || 'System')}</span>
                            <span class="${role.cls} mt-0.5 !px-2 !py-0 !text-[10px]">${escapeHtml(role.label)}</span>
                          </td>
                          <td><span class="${meta.cls} !px-2 !py-0 !text-[11px]">${escapeHtml(meta.label)}</span><p class="mt-1 font-mono text-[11px] text-muted">${escapeHtml(log.action)}</p></td>
                          <td class="max-w-[320px] text-sm text-ink">${escapeHtml(log.summary || '—')}</td>
                          <td class="whitespace-nowrap font-mono text-[11px] text-muted">${escapeHtml(log.ip || '—')}</td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
              ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-aa-page' })}`
        }
      </section>
    `;

    listEl.querySelectorAll('[data-aa-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.aaPage);
        if (next >= 1 && next <= state.pages && next !== state.page) {
          state.page = next;
          load(true);
        }
      }),
    );
  };

  const renderShell = () => {
    root.innerHTML = `
      ${pageHeader({
        title: 'Audit logs',
        subtitle: 'Platform and restaurant activity across every account',
        actions: `<button type="button" id="aa-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}
      <section class="card mb-4 p-4 sm:p-5">
        <form id="aa-filters" class="flex flex-wrap items-end gap-3" novalidate>
          <div>
            <label class="label" for="aa-action">Action starts with</label>
            <input id="aa-action" class="input font-mono sm:w-52" maxlength="80" list="aa-action-hints" placeholder="e.g. tenant. or plan." value="${escapeHtml(state.action)}" />
            <datalist id="aa-action-hints">${ACTION_HINTS.map((a) => `<option value="${a}"></option>`).join('')}</datalist>
          </div>
          <div>
            <label class="label" for="aa-tenant">Restaurant</label>
            <select id="aa-tenant" class="select sm:w-56">
              ${state.tenants.length ? tenantOptionsHtml() : '<option value="">All restaurants</option>'}
            </select>
          </div>
          <button type="submit" class="btn-primary btn-sm">${ic('Filter', 'h-4 w-4')}Apply</button>
          <button type="button" id="aa-clear" class="btn-ghost btn-sm">Clear filters</button>
        </form>
      </section>
      <div id="aa-list"></div>
    `;

    const form = root.querySelector('#aa-filters');
    const tenantSelect = root.querySelector('#aa-tenant');
    tenantSelect.value = state.tenantId;
    root.querySelector('#aa-refresh')?.addEventListener('click', () => load(true));
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      state.action = form.querySelector('#aa-action').value.trim().replace(/[^a-zA-Z0-9_.-]/g, '');
      state.tenantId = tenantSelect.value;
      state.page = 1;
      load(true);
    });
    root.querySelector('#aa-clear')?.addEventListener('click', () => {
      state.action = '';
      state.tenantId = '';
      state.page = 1;
      form.querySelector('#aa-action').value = '';
      tenantSelect.value = '';
      load(true);
    });
  };

  renderShell();
  renderList();
  load();
  loadTenants();

  return () => {
    state.destroyed = true;
  };
}
