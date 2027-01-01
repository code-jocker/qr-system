import { api, errorMessage } from '../../lib/api.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, dateTime, relativeTime, debounce } from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openModal,
  confirmDialog,
  loadingBlock,
  errorBlock,
  emptyState,
  setButtonLoading,
  formValues,
  pagination,
} from '../../components/ui.js';

export default function adminBranchesPage({ root }) {
  const state = {
    items: [],
    total: 0,
    page: 1,
    pages: 1,
    search: '',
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
      const res = await api.get('/admin/branches', q);
      if (state.destroyed) return;
      state.items = res.branches || [];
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
    const listEl = root.querySelector('#ab-list');
    if (!listEl) return;
    if (!state.loaded && !state.error) {
      listEl.innerHTML = `<div class="card">${loadingBlock(6)}</div>`;
      return;
    }
    if (state.error) {
      listEl.innerHTML = `<div class="card">${errorBlock(state.error, 'data-ab-retry')}</div>`;
      listEl.querySelector('[data-ab-retry]')?.addEventListener('click', () => load(true));
      return;
    }
    if (!state.items.length) {
      listEl.innerHTML = `<div class="card">${emptyState({
        icon: 'Building2',
        title: state.search ? 'No branches match' : 'No branches found',
        text: state.search ? 'Try a shorter search term or search by address.' : 'Branches are created together with each restaurant.',
      })}</div>`;
      return;
    }

    listEl.innerHTML = `
      <div class="card overflow-hidden">
        <div class="overflow-x-auto">
          <table class="data-table">
            <thead><tr><th>Branch</th><th>Restaurant</th><th>Contact</th><th>Status</th><th>Created</th><th class="text-right"></th></tr></thead>
            <tbody>
              ${state.items
                .map(
                  (b) => `<tr>
                    <td>
                      <div class="flex items-center gap-3">
                        <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${b.isActive ? 'bg-primary-soft text-primary-strong' : 'bg-surface2 text-subtle'}">${ic('Building2', 'h-4 w-4')}</span>
                        <div class="min-w-0">
                          <p class="truncate text-sm font-semibold text-ink">${escapeHtml(b.name)}</p>
                          <p class="truncate font-mono text-[11px] text-muted">${escapeHtml(b.slug || '—')}</p>
                        </div>
                      </div>
                    </td>
                    <td>
                      <p class="text-sm text-ink">${escapeHtml(b.tenantName || '—')}</p>
                      <p class="font-mono text-[11px] text-muted">${escapeHtml(b.tenantSlug || '')}</p>
                    </td>
                    <td class="max-w-[240px] text-xs text-muted">
                      ${b.address ? `<p class="truncate text-ink">${escapeHtml(b.address)}</p>` : ''}
                      ${b.phone ? `<p class="truncate">${escapeHtml(b.phone)}</p>` : ''}
                      ${!b.address && !b.phone ? '—' : ''}
                    </td>
                    <td>${b.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Disabled</span>'}</td>
                    <td class="whitespace-nowrap text-xs text-muted" title="${escapeHtml(dateTime(b.createdAt))}">${escapeHtml(relativeTime(b.createdAt))}</td>
                    <td class="whitespace-nowrap text-right">
                      <button type="button" class="btn-secondary btn-sm" data-ab-edit="${escapeHtml(b.id)}">${ic('Pencil', 'h-3.5 w-3.5')}Edit</button>
                      ${
                        b.isActive
                          ? `<button type="button" class="btn-ghost btn-sm" data-ab-toggle="${escapeHtml(b.id)}">Disable</button>`
                          : `<button type="button" class="btn-ghost btn-sm text-primary-strong" data-ab-toggle="${escapeHtml(b.id)}">Enable</button>`
                      }
                    </td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
        ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-ab-page' })}
      </div>
    `;

    listEl.querySelectorAll('[data-ab-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const branch = state.items.find((b) => String(b.id) === btn.dataset.abEdit);
        if (branch) openEditModal(branch);
      }),
    );
    listEl.querySelectorAll('[data-ab-toggle]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const branch = state.items.find((b) => String(b.id) === btn.dataset.abToggle);
        if (!branch) return;
        if (branch.isActive) {
          const ok = await confirmDialog({
            title: `Disable ${branch.name}?`,
            message: `QR ordering and staff access for this branch of ${branch.tenantName || 'this restaurant'} will stop. A restaurant must keep at least one active branch.`,
            confirmLabel: 'Disable branch',
            tone: 'danger',
          });
          if (!ok) return;
        }
        btn.disabled = true;
        try {
          await api.patch(`/admin/branches/${branch.id}`, { isActive: !branch.isActive });
          toast(branch.isActive ? 'Branch disabled' : 'Branch enabled', 'success');
          await load();
        } catch (err) {
          if (err?.code === 'LAST_BRANCH') toast('A restaurant needs at least one active branch', 'error', { duration: 5000 });
          else toast(errorMessage(err), 'error', { duration: 5000 });
          btn.disabled = false;
        }
      }),
    );
    listEl.querySelectorAll('[data-ab-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.abPage);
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
        title: 'Branches',
        subtitle: 'Every branch across all restaurants on the platform',
        actions: `<button type="button" id="ab-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}
      <section class="card mb-4 p-4 sm:p-5">
        <div class="flex flex-wrap items-end gap-3">
          <div class="min-w-[220px] flex-1 sm:max-w-sm">
            <label class="label" for="ab-search">Search</label>
            <div class="relative">
              <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">${ic('Search', 'h-4 w-4')}</span>
              <input id="ab-search" class="input pl-9" maxlength="100" placeholder="Branch name, slug or address…" value="${escapeHtml(state.search)}" />
            </div>
          </div>
          <button type="button" id="ab-clear" class="btn-ghost btn-sm">Clear</button>
        </div>
      </section>
      <div id="ab-list"></div>
    `;
    root.querySelector('#ab-refresh')?.addEventListener('click', () => load(true));
    const searchInput = root.querySelector('#ab-search');
    onSearch = debounce(() => {
      state.search = searchInput.value.trim();
      state.page = 1;
      load();
    }, 350);
    searchInput?.addEventListener('input', onSearch);
    root.querySelector('#ab-clear')?.addEventListener('click', () => {
      state.search = '';
      state.page = 1;
      searchInput.value = '';
      load(true);
    });
  };

  function openEditModal(branch) {
    openModal({
      title: `Edit ${branch.name}`,
      subtitle: `${branch.tenantName || 'Restaurant'} · ${branch.slug || ''}`,
      size: 'sm',
      body: `
        <form id="ab-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="ab-name">Branch name</label>
            <input id="ab-name" name="name" class="input" maxlength="120" required value="${escapeHtml(branch.name || '')}" />
            <p class="hint">The slug stays <span class="font-mono">${escapeHtml(branch.slug || '—')}</span> — it is not changed by renaming.</p>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="ab-form" id="ab-save" class="btn-primary" data-loading-label="Saving…">Save changes</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#ab-form');
        const saveBtn = el.querySelector('#ab-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Branch name is required', 'warning');
            return;
          }
          setButtonLoading(saveBtn, true);
          try {
            await api.patch(`/admin/branches/${branch.id}`, { name: values.name });
            toast('Branch updated', 'success');
            close();
            await load();
          } catch (err) {
            toast(errorMessage(err), 'error', { duration: 5000 });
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
