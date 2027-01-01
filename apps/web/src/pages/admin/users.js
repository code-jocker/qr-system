import { api, errorMessage } from '../../lib/api.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, initials, relativeTime, ROLE_META, debounce } from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openModal,
  loadingBlock,
  errorBlock,
  emptyState,
  setButtonLoading,
  formValues,
  pagination,
} from '../../components/ui.js';

const ROLES = ['manager', 'waiter', 'kitchen', 'cashier'];

export default function adminUsersPage({ root }) {
  const state = {
    items: [],
    total: 0,
    page: 1,
    pages: 1,
    search: '',
    role: '',
    loaded: false,
    error: '',
    destroyed: false,
  };
  let onSearch = null;

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loaded = false;
      state.error = '';
      renderList();
    }
    try {
      const q = { page: state.page, limit: 20 };
      if (state.search) q.search = state.search;
      if (state.role) q.role = state.role;
      const res = await api.get('/admin/users', q);
      if (state.destroyed) return;
      state.items = res.users || [];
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

  const renderList = () => {
    const listEl = root.querySelector('#au-list');
    if (!listEl) return;
    if (!state.loaded && !state.error) {
      listEl.innerHTML = `<div class="card">${loadingBlock(6)}</div>`;
      return;
    }
    if (state.error) {
      listEl.innerHTML = `<div class="card">${errorBlock(state.error, 'data-au-retry')}</div>`;
      listEl.querySelector('[data-au-retry]')?.addEventListener('click', () => load(true));
      return;
    }
    if (!state.items.length) {
      const filtered = Boolean(state.search || state.role);
      listEl.innerHTML = `<div class="card">${emptyState({
        icon: 'Users',
        title: filtered ? 'No users match' : 'No users found',
        text: filtered ? 'Try a different search term or role filter.' : 'Restaurant staff accounts appear here once restaurants are created.',
      })}</div>`;
      return;
    }

    listEl.innerHTML = `
      <div class="card overflow-hidden">
        <div class="overflow-x-auto">
          <table class="data-table">
            <thead><tr><th>User</th><th>Restaurant</th><th>Role</th><th>Status</th><th>Last login</th><th>Created</th><th class="text-right"></th></tr></thead>
            <tbody>
              ${state.items
                .map((u) => {
                  const roleMeta = ROLE_META[u.role] || { label: u.role, cls: 'badge-neutral' };
                  return `<tr>
                    <td>
                      <div class="flex items-center gap-3">
                        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface2 text-xs font-bold text-muted">${escapeHtml(initials(u.name || u.email))}</span>
                        <div class="min-w-0">
                          <p class="truncate text-sm font-semibold text-ink">${escapeHtml(u.name || '—')}</p>
                          <p class="truncate text-xs text-muted">${escapeHtml(u.email)}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <p class="text-sm text-ink">${escapeHtml(u.tenantName || '—')}</p>
                      <p class="font-mono text-[11px] text-muted">${escapeHtml(u.tenantSlug || '')}</p>
                    </td>
                    <td><span class="${roleMeta.cls}">${escapeHtml(roleMeta.label)}</span></td>
                    <td>${u.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Disabled</span>'}</td>
                    <td class="whitespace-nowrap text-xs text-muted">${u.lastLoginAt ? escapeHtml(relativeTime(u.lastLoginAt)) : 'Never'}</td>
                    <td class="whitespace-nowrap text-xs text-muted">${escapeHtml(relativeTime(u.createdAt))}</td>
                    <td class="whitespace-nowrap text-right">
                      <button type="button" class="btn-secondary btn-sm" data-au-edit="${escapeHtml(u.id)}">${ic('Pencil', 'h-3.5 w-3.5')}Edit</button>
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
        ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-au-page' })}
      </div>
    `;

    listEl.querySelectorAll('[data-au-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const user = state.items.find((u) => String(u.id) === btn.dataset.auEdit);
        if (user) openEditModal(user);
      }),
    );
    listEl.querySelectorAll('[data-au-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.auPage);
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
        title: 'Users',
        subtitle: 'Staff accounts across every restaurant — sign-in access only, roles are managed by each restaurant',
        actions: `<button type="button" id="au-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}
      <section class="card mb-4 p-4 sm:p-5">
        <div class="flex flex-wrap items-end gap-3">
          <div class="min-w-[220px] flex-1 sm:max-w-sm">
            <label class="label" for="au-search">Search</label>
            <div class="relative">
              <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">${ic('Search', 'h-4 w-4')}</span>
              <input id="au-search" class="input pl-9" maxlength="100" placeholder="Name or email…" value="${escapeHtml(state.search)}" />
            </div>
          </div>
          <div>
            <label class="label" for="au-role">Role</label>
            <select id="au-role" class="select">
              <option value="">All roles</option>
              ${ROLES.map((r) => `<option value="${r}" ${state.role === r ? 'selected' : ''}>${escapeHtml(ROLE_META[r]?.label || r)}</option>`).join('')}
            </select>
          </div>
          <button type="button" id="au-clear" class="btn-ghost btn-sm">Clear filters</button>
        </div>
      </section>
      <div id="au-list"></div>
    `;
    root.querySelector('#au-refresh')?.addEventListener('click', () => load(true));
    const searchInput = root.querySelector('#au-search');
    onSearch = debounce(() => {
      state.search = searchInput.value.trim();
      state.page = 1;
      load();
    }, 350);
    searchInput?.addEventListener('input', onSearch);
    root.querySelector('#au-role')?.addEventListener('change', (event) => {
      state.role = event.target.value;
      state.page = 1;
      load(true);
    });
    root.querySelector('#au-clear')?.addEventListener('click', () => {
      state.search = '';
      state.role = '';
      state.page = 1;
      searchInput.value = '';
      root.querySelector('#au-role').value = '';
      load(true);
    });
  };

  function openEditModal(user) {
    const roleMeta = ROLE_META[user.role] || { label: user.role, cls: 'badge-neutral' };
    openModal({
      title: `Edit ${user.name || user.email}`,
      subtitle: `${user.email} · ${user.tenantName || 'Restaurant'}`,
      size: 'sm',
      body: `
        <form id="au-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="au-name">Full name</label>
            <input id="au-name" name="name" class="input" maxlength="120" required value="${escapeHtml(user.name || '')}" />
          </div>
          <div class="rounded-xl border border-line bg-surface2/60 px-3.5 py-3 text-xs text-muted">
            Role: <span class="${roleMeta.cls} !px-2 !py-0 !text-[10px]">${escapeHtml(roleMeta.label)}</span>
            <p class="mt-1.5">Roles and branch assignments are changed by the restaurant’s own manager from their Staff page.</p>
          </div>
          <label class="flex items-center gap-2.5 text-sm text-ink">
            <input type="checkbox" name="isActive" class="checkbox" ${user.isActive ? 'checked' : ''} />
            Account active (can sign in)
          </label>
          ${user.role === 'manager' ? '<p class="hint">A restaurant must keep at least one active manager — the server will block disabling the last one.</p>' : ''}
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="au-form" id="au-save" class="btn-primary" data-loading-label="Saving…">Save changes</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#au-form');
        const saveBtn = el.querySelector('#au-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Name is required', 'warning');
            return;
          }
          setButtonLoading(saveBtn, true);
          try {
            await api.patch(`/admin/users/${user.id}`, { name: values.name, isActive: Boolean(values.isActive) });
            toast('User updated', 'success');
            close();
            await load();
          } catch (err) {
            if (err?.code === 'LAST_MANAGER') toast('Cannot disable the only active manager of this restaurant', 'error', { duration: 5000 });
            else toast(errorMessage(err), 'error', { duration: 5000 });
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
      },
    });
  }

  renderShell();
  renderList();
  load();

  return () => {
    state.destroyed = true;
    if (onSearch?.cancel) onSearch.cancel();
  };
}
