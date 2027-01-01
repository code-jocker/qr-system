import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, dateTime, relativeTime, ROLE_META } from '../../lib/format.js';
import {
  pageHeader,
  loadingBlock,
  errorBlock,
  emptyState,
  pagination,
} from '../../components/ui.js';
import { branchName, todayInput } from '../../lib/helpers.js';

const ACTION_HINTS = [
  'auth.',
  'order.',
  'payment.',
  'product.',
  'category.',
  'table.',
  'staff.',
  'branch.',
  'settings.',
  'printer.',
  'print_job.',
  'print_agent.',
];

const ACTION_META = {
  auth: { label: 'Auth', cls: 'badge-info' },
  order: { label: 'Order', cls: 'badge-neutral' },
  payment: { label: 'Payment', cls: 'badge-primary' },
  cash_session: { label: 'Cash session', cls: 'badge-primary' },
  staff: { label: 'Staff', cls: 'badge-warning' },
  settings: { label: 'Settings', cls: 'badge-warning' },
  product: { label: 'Menu', cls: 'badge-neutral' },
  category: { label: 'Menu', cls: 'badge-neutral' },
  table: { label: 'Tables', cls: 'badge-neutral' },
  branch: { label: 'Branches', cls: 'badge-neutral' },
  printer: { label: 'Printing', cls: 'badge-neutral' },
  print_job: { label: 'Printing', cls: 'badge-neutral' },
  print_agent: { label: 'Printing', cls: 'badge-neutral' },
};

const actionMeta = (action) => {
  if (!action) return { label: 'Event', cls: 'badge-neutral' };
  const prefix = String(action).split('.')[0];
  return ACTION_META[prefix] || { label: prefix, cls: 'badge-neutral' };
};

export default function managerAuditPage({ root }) {
  const state = {
    logs: [],
    total: 0,
    page: 1,
    pages: 1,
    action: '',
    from: '',
    to: '',
    loaded: false,
    error: '',
    featureBlocked: false,
    destroyed: false,
  };

  const queryFor = () => {
    const q = { page: state.page, limit: 30 };
    if (state.action) q.action = state.action;
    if (state.from) q.from = new Date(`${state.from}T00:00:00`).toISOString();
    if (state.to) q.to = new Date(`${state.to}T23:59:59.999`).toISOString();
    return q;
  };

  const render = () => {
    if (state.featureBlocked) {
      root.innerHTML = `
        ${pageHeader({ title: 'Audit logs', subtitle: 'Who changed what, and when' })}
        <div class="card">${emptyState({
          icon: 'ScrollText',
          title: 'Audit logs are not included in your plan',
          text: 'Upgrade to a plan with audit logging to review sign-ins, order changes, payments, price edits and staff activity.',
        })}</div>
      `;
      return;
    }

    const filters = `
      <section class="card mb-4 p-4 sm:p-5">
        <form id="aud-filters" class="flex flex-wrap items-end gap-3" novalidate>
          <div>
            <label class="label" for="aud-action">Action starts with</label>
            <input id="aud-action" class="input sm:w-52 font-mono" maxlength="80" list="aud-action-hints" placeholder="e.g. order. or payment." value="${escapeHtml(state.action)}" />
            <datalist id="aud-action-hints">${ACTION_HINTS.map((a) => `<option value="${a}"></option>`).join('')}</datalist>
          </div>
          <div>
            <label class="label" for="aud-from">From</label>
            <input id="aud-from" type="date" class="input" value="${escapeHtml(state.from)}" max="${todayInput(1)}" />
          </div>
          <div>
            <label class="label" for="aud-to">To</label>
            <input id="aud-to" type="date" class="input" value="${escapeHtml(state.to)}" max="${todayInput(1)}" />
          </div>
          <button type="submit" class="btn-primary btn-sm">${ic('Filter', 'h-4 w-4')}Apply</button>
          ${state.action || state.from || state.to ? `<button type="button" id="aud-clear" class="btn-ghost btn-sm">Clear</button>` : ''}
        </form>
      </section>
    `;

    if (!state.loaded && !state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Audit logs', subtitle: 'Who changed what, and when' })}
        ${filters}
        <div class="card">${loadingBlock(6)}</div>
      `;
      bindFilters();
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Audit logs', subtitle: 'Who changed what, and when' })}
        ${filters}
        <div class="card">${errorBlock(state.error, 'data-aud-retry')}</div>
      `;
      bindFilters();
      root.querySelector('[data-aud-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    root.innerHTML = `
      ${pageHeader({
        title: 'Audit logs',
        subtitle: `${store.tenant?.name || 'Restaurant'} · ${state.total} event${state.total === 1 ? '' : 's'} recorded`,
        actions: `<button type="button" id="aud-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}
      ${filters}
      <section class="card overflow-hidden">
        ${
          !state.logs.length
            ? emptyState({
                icon: 'ScrollText',
                title: 'No audit events match',
                text: state.action || state.from || state.to ? 'Try clearing the action prefix or widening the date range.' : 'Staff actions like sign-ins, order changes, payments and setting updates will be recorded here.',
              })
            : `<div class="overflow-x-auto">
                <table class="data-table">
                  <thead><tr><th>When</th><th>Actor</th><th>Action</th><th>Summary</th><th>Branch</th><th>IP</th></tr></thead>
                  <tbody>
                    ${state.logs
                      .map((log) => {
                        const meta = actionMeta(log.action);
                        const role = ROLE_META[log.actorRole] || { label: log.actorRole || 'System', cls: 'badge-neutral' };
                        return `<tr>
                          <td class="whitespace-nowrap text-xs">
                            <span class="block font-medium text-ink">${escapeHtml(dateTime(log.createdAt, store.tenant?.timezone))}</span>
                            <span class="text-muted">${escapeHtml(relativeTime(log.createdAt))}</span>
                          </td>
                          <td class="text-xs">
                            <span class="block max-w-[180px] truncate font-medium text-ink" title="${escapeHtml(log.actorEmail || '')}">${escapeHtml(log.actorEmail || 'System')}</span>
                            <span class="${role.cls} mt-0.5 !px-2 !py-0 !text-[10px]">${escapeHtml(role.label)}</span>
                          </td>
                          <td><span class="${meta.cls} !px-2 !py-0 !text-[11px]">${escapeHtml(meta.label)}</span><p class="mt-1 font-mono text-[11px] text-muted">${escapeHtml(log.action)}</p></td>
                          <td class="max-w-[320px] text-sm text-ink">${escapeHtml(log.summary || '—')}</td>
                          <td class="text-xs text-muted">${log.branch ? escapeHtml(branchName(log.branch)) : '—'}</td>
                          <td class="whitespace-nowrap font-mono text-[11px] text-muted">${escapeHtml(log.ip || '—')}</td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>
              ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-aud-page' })}`
        }
      </section>
    `;

    bindFilters();
    root.querySelector('#aud-refresh')?.addEventListener('click', () => load(true));
    root.querySelectorAll('[data-aud-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.audPage);
        if (next >= 1 && next <= state.pages && next !== state.page) {
          state.page = next;
          load(true);
        }
      }),
    );
  };

  const bindFilters = () => {
    const form = root.querySelector('#aud-filters');
    form?.addEventListener('submit', (event) => {
      event.preventDefault();
      state.action = form.querySelector('#aud-action').value.trim().replace(/[^a-zA-Z0-9_.-]/g, '');
      const nextFrom = form.querySelector('#aud-from').value;
      const nextTo = form.querySelector('#aud-to').value;
      if (nextFrom && nextTo && nextFrom > nextTo) {
        state.from = nextTo;
        state.to = nextFrom;
      } else {
        state.from = nextFrom;
        state.to = nextTo;
      }
      state.page = 1;
      load(true);
    });
    root.querySelector('#aud-clear')?.addEventListener('click', () => {
      state.action = '';
      state.from = '';
      state.to = '';
      state.page = 1;
      load(true);
    });
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loaded = false;
      state.error = '';
      render();
    }
    try {
      const res = await api.get('/settings/audit-logs', queryFor());
      if (state.destroyed) return;
      state.logs = res.logs || [];
      state.total = res.total || 0;
      state.page = res.page || 1;
      state.pages = res.pages || 1;
      state.error = '';
      state.featureBlocked = false;
    } catch (err) {
      if (state.destroyed) return;
      if (err?.code === 'PLAN_FEATURE') {
        state.featureBlocked = true;
        state.error = '';
      } else if (err?.code === 'VALIDATION_ERROR') {
        state.error = errorMessage(err);
        state.loaded = true;
        render();
        return;
      } else {
        state.error = errorMessage(err);
      }
    }
    state.loaded = true;
    if (!state.destroyed) render();
  }

  render();
  load();

  return () => {
    state.destroyed = true;
  };
}
