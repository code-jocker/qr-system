import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, dateTime } from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openModal,
  confirmDialog,
  loadingBlock,
  errorBlock,
  emptyState,
  inlineAlert,
  setButtonLoading,
  formValues,
} from '../../components/ui.js';

export default function managerBranchesPage({ root, refresh }) {
  const state = {
    branches: [],
    loaded: false,
    error: '',
    destroyed: false,
  };

  const syncSession = async () => {
    try {
      const me = await api.get('/auth/me');
      store.updateSession(me);
    } catch {
      // keep existing session; branch list refreshes on next login
    }
    const current = store.branch();
    if (!current || !current.isActive) {
      const firstActive = store.branches.find((b) => b.isActive);
      if (firstActive) store.setBranch(firstActive.id);
    }
  };

  const afterChange = async () => {
    await syncSession();
    refresh();
  };

  const render = () => {
    if (!state.loaded && !state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Branches', subtitle: 'Locations of your restaurant' })}
        <div class="card">${loadingBlock(4)}</div>
      `;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Branches', subtitle: 'Locations of your restaurant' })}
        <div class="card">${errorBlock(state.error, 'data-br-retry')}</div>
      `;
      root.querySelector('[data-br-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    const limits = store.entitlements.limits || {};
    const branchLimit = limits.branches ?? 1;
    const canMulti = store.canFeature('multiBranch');
    const atLimit = state.branches.length >= branchLimit;
    const blockedByFeature = state.branches.length >= 1 && !canMulti;
    const activeCount = state.branches.filter((b) => b.isActive).length;
    const nearLimit = atLimit || blockedByFeature;

    root.innerHTML = `
      ${pageHeader({
        title: 'Branches',
        subtitle: `${activeCount} active of ${state.branches.length} · each branch has its own menu availability, tables, staff and orders`,
        actions: `
          <button type="button" id="br-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
          <button type="button" id="br-add" class="btn-primary btn-sm">${ic('Plus', 'h-4 w-4')}Add branch</button>
        `,
      })}

      ${
        nearLimit
          ? `<div class="mb-5">${inlineAlert(
              blockedByFeature
                ? `Multi-branch management is not included in your current plan (limit: ${branchLimit} branch${branchLimit === 1 ? '' : 'es'}). Adding another location requires a plan upgrade — ask your platform administrator.`
                : `You have reached your plan’s branch limit (${state.branches.length} of ${branchLimit}). Adding another branch requires a plan upgrade — ask your platform administrator.`,
              'info',
            )}</div>`
          : ''
      }

      <section class="card overflow-hidden">
        ${
          !state.branches.length
            ? emptyState({ icon: 'Building2', title: 'No branches', text: 'Add your first branch to start taking orders.' })
            : `<div class="overflow-x-auto">
                <table class="data-table">
                  <thead><tr><th>Branch</th><th>Contact</th><th>Status</th><th>Created</th><th class="text-right"></th></tr></thead>
                  <tbody>
                    ${state.branches
                      .map((b) => {
                        const isCurrent = String(b.id) === String(store.branchId);
                        return `<tr>
                          <td>
                            <div class="flex items-center gap-3">
                              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${b.isActive ? 'bg-primary-soft text-primary-strong' : 'bg-surface2 text-subtle'}">${ic('Building2', 'h-4 w-4')}</span>
                              <div class="min-w-0">
                                <p class="truncate text-sm font-semibold text-ink">${escapeHtml(b.name)} ${isCurrent ? '<span class="ml-1 rounded bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary-strong">Viewing</span>' : ''}</p>
                                <p class="truncate font-mono text-[11px] text-muted">${escapeHtml(b.slug || '—')}</p>
                              </div>
                            </div>
                          </td>
                          <td class="text-xs text-muted">
                            ${b.address ? `<p class="max-w-[240px] truncate text-ink">${escapeHtml(b.address)}</p>` : ''}
                            <p>${escapeHtml(b.phone || (b.address ? '' : '—'))}</p>
                          </td>
                          <td>${b.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Disabled</span>'}</td>
                          <td class="whitespace-nowrap text-xs text-muted">${escapeHtml(dateTime(b.createdAt, store.tenant?.timezone))}</td>
                          <td class="whitespace-nowrap text-right">
                            <button type="button" class="btn-secondary btn-sm" data-br-edit="${escapeHtml(b.id)}">${ic('Pencil', 'h-3.5 w-3.5')}Edit</button>
                            ${
                              b.isActive
                                ? `<button type="button" class="btn-ghost btn-sm" data-br-toggle="${escapeHtml(b.id)}" ${activeCount <= 1 ? 'disabled title="At least one active branch is required"' : ''}>Disable</button>`
                                : `<button type="button" class="btn-ghost btn-sm text-primary-strong" data-br-toggle="${escapeHtml(b.id)}">Enable</button>`
                            }
                            <button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Delete branch" aria-label="Delete ${escapeHtml(b.name)}" data-br-del="${escapeHtml(b.id)}">${ic('Trash2', 'h-4 w-4')}</button>
                          </td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>

      <div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section class="card p-5">
          <h2 class="section-title">How branches work</h2>
          <ul class="mt-3 space-y-2 text-sm text-muted">
            <li class="flex gap-2">${ic('Check', 'mt-0.5 h-4 w-4 shrink-0 text-primary-strong')}<span>Tables, QR codes, orders, cash sessions and printers all belong to the branch selected in the top bar.</span></li>
            <li class="flex gap-2">${ic('Check', 'mt-0.5 h-4 w-4 shrink-0 text-primary-strong')}<span>Managers can view every branch. Waiter, kitchen and cashier accounts only see the branches assigned to them.</span></li>
            <li class="flex gap-2">${ic('Check', 'mt-0.5 h-4 w-4 shrink-0 text-primary-strong')}<span>Products can be limited to specific branches from the Menu page — by default they appear everywhere.</span></li>
            <li class="flex gap-2">${ic('Check', 'mt-0.5 h-4 w-4 shrink-0 text-primary-strong')}<span>Disabling a branch stops its QR ordering and sign-in access, but only when it has no active orders and no open cash session.</span></li>
          </ul>
        </section>
        <section class="card p-5">
          <h2 class="section-title">Plan usage</h2>
          <div class="mt-3 space-y-3">
            <div>
              <div class="mb-1 flex items-center justify-between text-sm"><span class="text-muted">Branches</span><span class="font-semibold text-ink">${state.branches.length} / ${branchLimit}</span></div>
              <div class="h-2 w-full overflow-hidden rounded-full bg-surface3"><div class="h-full rounded-full bg-primary" style="width:${Math.min(100, Math.round((state.branches.length / Math.max(1, branchLimit)) * 100))}%"></div></div>
            </div>
            <p class="text-xs text-muted">Current plan: <span class="font-semibold text-ink">${escapeHtml(store.subscription?.plan?.name || '—')}</span>. Branches left to add: <span class="font-semibold text-ink">${Math.max(0, branchLimit - state.branches.length)}</span>.</p>
          </div>
        </section>
      </div>
    `;

    root.querySelector('#br-refresh')?.addEventListener('click', () => load(true));
    root.querySelector('#br-add')?.addEventListener('click', () => openBranchModal(null));
    root.querySelectorAll('[data-br-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const branch = state.branches.find((b) => String(b.id) === btn.dataset.brEdit);
        if (branch) openBranchModal(branch);
      }),
    );
    root.querySelectorAll('[data-br-toggle]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const branch = state.branches.find((b) => String(b.id) === btn.dataset.brToggle);
        if (!branch) return;
        if (branch.isActive) {
          const ok = await confirmDialog({
            title: `Disable ${branch.name}?`,
            message: 'QR ordering and staff access for this branch will stop. It must have no active orders and no open cash session.',
            confirmLabel: 'Disable branch',
            cancelLabel: 'Keep active',
            tone: 'danger',
          });
          if (!ok) return;
        }
        btn.disabled = true;
        try {
          await api.patch(`/branches/${branch.id}`, { isActive: !branch.isActive });
          toast(branch.isActive ? 'Branch disabled' : 'Branch enabled', 'success');
          await afterChange();
        } catch (err) {
          toast(errorMessage(err), 'error', { duration: 5000 });
          btn.disabled = false;
        }
      }),
    );
    root.querySelectorAll('[data-br-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const branch = state.branches.find((b) => String(b.id) === btn.dataset.brDel);
        if (!branch) return;
        const ok = await confirmDialog({
          title: `Delete ${branch.name}?`,
          message: 'Branches with orders, payments, cash sessions, tables or assigned staff cannot be deleted — disable them instead.',
          confirmLabel: 'Delete branch',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.del(`/branches/${branch.id}`);
          toast('Branch deleted', 'success');
          await afterChange();
        } catch (err) {
          toast(errorMessage(err), 'error', { duration: 5000 });
        }
      }),
    );
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loaded = false;
      state.error = '';
      render();
    }
    try {
      const res = await api.get('/branches');
      if (state.destroyed) return;
      state.branches = res.branches || [];
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loaded = true;
    if (!state.destroyed) render();
  }

  function openBranchModal(branch) {
    const isEdit = Boolean(branch);
    openModal({
      title: isEdit ? `Edit ${branch.name}` : 'Add branch',
      subtitle: 'Each branch is billed and limited by your plan',
      size: 'md',
      body: `
        <form id="branch-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="bf-name">Branch name</label>
            <input id="bf-name" name="name" class="input" maxlength="120" required placeholder="e.g. Downtown or Main branch" value="${escapeHtml(branch?.name || '')}" />
          </div>
          <div>
            <label class="label" for="bf-slug">Slug (optional)</label>
            <input id="bf-slug" name="slug" class="input font-mono" maxlength="80" pattern="[a-z0-9]+(?:-[a-z0-9]+)*" placeholder="auto-generated from name" value="${escapeHtml(branch?.slug || '')}" />
            <p class="hint">Lowercase letters, numbers and hyphens. Must be unique within your restaurant.</p>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="bf-phone">Phone (optional)</label>
              <input id="bf-phone" name="phone" class="input" maxlength="40" placeholder="+250 …" value="${escapeHtml(branch?.phone || '')}" />
            </div>
            <div class="flex items-end pb-1">
              <label class="flex items-center gap-2.5 text-sm text-ink">
                <input type="checkbox" name="isActive" class="checkbox" ${!isEdit || branch?.isActive ? 'checked' : ''} />
                Active (accepts QR orders)
              </label>
            </div>
          </div>
          <div>
            <label class="label" for="bf-address">Address (optional)</label>
            <textarea id="bf-address" name="address" class="textarea" rows="2" maxlength="300" placeholder="Shown on receipts">${escapeHtml(branch?.address || '')}</textarea>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="branch-form" id="branch-save" class="btn-primary" data-loading-label="Saving…">${isEdit ? 'Save changes' : 'Add branch'}</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#branch-form');
        const saveBtn = el.querySelector('#branch-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Branch name is required', 'warning');
            return;
          }
          if (values.slug && !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(values.slug)) {
            toast('Slug must be lowercase letters, numbers and hyphens', 'warning');
            return;
          }
          if (isEdit && !values.isActive && branch.isActive) {
            const ok = await confirmDialog({
              title: `Disable ${branch.name}?`,
              message: 'QR ordering and staff access for this branch will stop. It must have no active orders and no open cash session.',
              confirmLabel: 'Disable and save',
              cancelLabel: 'Keep active',
              tone: 'danger',
            });
            if (!ok) {
              const checkbox = el.querySelector('input[name="isActive"]');
              if (checkbox) checkbox.checked = true;
              return;
            }
          }
          const payload = {
            name: values.name,
            address: values.address || '',
            phone: values.phone || '',
            isActive: Boolean(values.isActive),
          };
          if (values.slug) payload.slug = values.slug;
          setButtonLoading(saveBtn, true);
          try {
            if (isEdit) await api.patch(`/branches/${branch.id}`, payload);
            else await api.post('/branches', payload);
            toast(isEdit ? 'Branch updated' : 'Branch added', 'success');
            close();
            await afterChange();
          } catch (err) {
            toast(errorMessage(err), 'error', { duration: 5500 });
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
      },
    });
  }

  render();
  load();

  return () => {
    state.destroyed = true;
  };
}
