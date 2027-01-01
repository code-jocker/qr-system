import { api, errorMessage } from '../../lib/api.js';
import { ic } from '../../lib/icons.js';
import {
  escapeHtml,
  money,
  pctFromBps,
  dateTime,
  dateOnly,
  relativeTime,
  ROLE_META,
  SUB_STATUS_META,
  toDateInput,
  debounce,
} from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openModal,
  openDrawer,
  confirmDialog,
  loadingBlock,
  errorBlock,
  emptyState,
  statusBadge,
  setButtonLoading,
  formValues,
  pagination,
} from '../../components/ui.js';

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

const taxPctInput = (bps) => {
  const value = (Number(bps) || 0) / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
};

const isoToDateInput = (iso) => {
  if (!iso) return '';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '' : toDateInput(d);
};

const dateInputToIso = (value) => (value ? new Date(`${value}T12:00:00`).toISOString() : null);

const subKey = (sub) => {
  if (!sub) return 'none';
  if (sub.effectiveStatus) return sub.effectiveStatus;
  if (sub.status === 'trial' && sub.trialEndsAt && new Date(sub.trialEndsAt) < new Date()) return 'past_due';
  return sub.status;
};

const subMetaFor = (sub) => {
  if (!sub) return { label: 'No plan', cls: 'badge-neutral' };
  const key = subKey(sub);
  return SUB_STATUS_META[key] || { label: key, cls: 'badge-neutral' };
};

const SUB_STATUSES = ['trial', 'active', 'past_due', 'suspended', 'cancelled'];

const collectTaxBps = (raw) => {
  const text = String(raw ?? '').trim();
  if (text === '') return { ok: true, value: 0 };
  if (!/^\d+([.,]\d{1,2})?$/.test(text)) return { ok: false, message: 'Tax rate must be a number like 0, 7.5 or 18' };
  const pct = Number(text.replace(',', '.'));
  if (pct > 50) return { ok: false, message: 'Tax rate cannot exceed 50%' };
  return { ok: true, value: Math.round(pct * 100) };
};

export default function adminTenantsPage({ root, query }) {
  const state = {
    items: [],
    total: 0,
    page: 1,
    pages: 1,
    search: '',
    status: '',
    loaded: false,
    error: '',
    plans: [],
    destroyed: false,
  };
  let drawerState = null;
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
      if (state.status) q.status = state.status;
      const res = await api.get('/admin/tenants', q);
      if (state.destroyed) return;
      state.items = res.tenants || [];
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

  async function loadPlans() {
    try {
      const res = await api.get('/admin/plans');
      if (state.destroyed) return;
      state.plans = res.plans || [];
    } catch {
      // plan list is only needed for the create and subscription dialogs
    }
  }

  const clearFilters = () => {
    state.search = '';
    state.status = '';
    state.page = 1;
    const s = root.querySelector('#tn-search');
    if (s) s.value = '';
    const st = root.querySelector('#tn-status');
    if (st) st.value = '';
    load(true);
  };

  const renderList = () => {
    const listEl = root.querySelector('#tn-list');
    if (!listEl) return;
    if (!state.loaded && !state.error) {
      listEl.innerHTML = `<div class="card">${loadingBlock(6)}</div>`;
      return;
    }
    if (state.error) {
      listEl.innerHTML = `<div class="card">${errorBlock(state.error, 'data-tn-retry')}</div>`;
      listEl.querySelector('[data-tn-retry]')?.addEventListener('click', () => load(true));
      return;
    }
    if (!state.items.length) {
      const filtered = Boolean(state.search || state.status);
      listEl.innerHTML = `<div class="card">${emptyState({
        icon: 'Store',
        title: filtered ? 'No restaurants match' : 'No restaurants yet',
        text: filtered
          ? 'Try a different search term or clear the account status filter.'
          : 'Create the first restaurant account — the owner manager login, first branch and subscription are set up together.',
        action: filtered
          ? `<button type="button" class="btn-secondary btn-sm" id="tn-clear-empty">Clear filters</button>`
          : `<button type="button" class="btn-primary btn-sm" id="tn-new-empty">${ic('Plus', 'h-4 w-4')}New restaurant</button>`,
      })}</div>`;
      listEl.querySelector('#tn-clear-empty')?.addEventListener('click', clearFilters);
      listEl.querySelector('#tn-new-empty')?.addEventListener('click', openCreateTenantModal);
      return;
    }

    listEl.innerHTML = `
      <div class="card overflow-hidden">
        <div class="overflow-x-auto">
          <table class="data-table">
            <thead><tr><th>Restaurant</th><th>Plan</th><th>Subscription</th><th class="text-right">Branches</th><th class="text-right">Staff</th><th class="text-right">Orders</th><th>Account</th><th>Created</th><th class="text-right"></th></tr></thead>
            <tbody>
              ${state.items
                .map((t) => {
                  const sub = t.subscription;
                  const subM = subMetaFor(sub);
                  const subNote =
                    subKey(sub) === 'trial'
                      ? sub?.trialEndsAt
                        ? `Trial ends ${dateOnly(sub.trialEndsAt)}`
                        : 'Trial'
                      : sub?.currentPeriodEnd
                        ? `Renews ${dateOnly(sub.currentPeriodEnd)}`
                        : '';
                  return `<tr>
                    <td>
                      <p class="text-sm font-semibold text-ink">${escapeHtml(t.name)}</p>
                      <p class="font-mono text-[11px] text-muted">${escapeHtml(t.slug)}</p>
                    </td>
                    <td class="text-xs text-ink">${escapeHtml(sub?.plan?.name || '—')}</td>
                    <td>
                      ${statusBadge(subM)}
                      ${subNote ? `<p class="mt-1 text-[11px] text-muted">${escapeHtml(subNote)}</p>` : ''}
                    </td>
                    <td class="text-right tabular-nums text-muted">${t.counts?.branches ?? 0}</td>
                    <td class="text-right tabular-nums text-muted">${t.counts?.users ?? 0}</td>
                    <td class="text-right tabular-nums text-muted">${t.counts?.orders ?? 0}</td>
                    <td>${t.status === 'active' ? '<span class="badge-primary">Active</span>' : '<span class="badge-danger">Suspended</span>'}</td>
                    <td class="whitespace-nowrap text-xs text-muted">${escapeHtml(relativeTime(t.createdAt))}</td>
                    <td class="whitespace-nowrap text-right">
                      <button type="button" class="btn-secondary btn-sm" data-tn-open="${escapeHtml(t.id)}">${ic('Eye', 'h-3.5 w-3.5')}Manage</button>
                    </td>
                  </tr>`;
                })
                .join('')}
            </tbody>
          </table>
        </div>
        ${pagination({ page: state.page, pages: state.pages, total: state.total, onAttr: 'data-tn-page' })}
      </div>
    `;

    listEl.querySelectorAll('[data-tn-open]').forEach((btn) =>
      btn.addEventListener('click', () => openTenantDrawer(btn.dataset.tnOpen)),
    );
    listEl.querySelectorAll('[data-tn-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.tnPage);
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
        title: 'Restaurants',
        subtitle: 'Every restaurant account on the platform, its plan and subscription',
        actions: `
          <button type="button" id="tn-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
          <button type="button" id="tn-new" class="btn-primary btn-sm">${ic('Plus', 'h-4 w-4')}New restaurant</button>
        `,
      })}
      <section class="card mb-4 p-4 sm:p-5">
        <div class="flex flex-wrap items-end gap-3">
          <div class="min-w-[220px] flex-1 sm:max-w-sm">
            <label class="label" for="tn-search">Search</label>
            <div class="relative">
              <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-muted">${ic('Search', 'h-4 w-4')}</span>
              <input id="tn-search" class="input pl-9" maxlength="100" placeholder="Name or slug…" value="${escapeHtml(state.search)}" />
            </div>
          </div>
          <div>
            <label class="label" for="tn-status">Account status</label>
            <select id="tn-status" class="select">
              <option value="">All statuses</option>
              <option value="active" ${state.status === 'active' ? 'selected' : ''}>Active</option>
              <option value="suspended" ${state.status === 'suspended' ? 'selected' : ''}>Suspended</option>
            </select>
          </div>
          <button type="button" id="tn-clear" class="btn-ghost btn-sm">Clear filters</button>
        </div>
      </section>
      <div id="tn-list"></div>
    `;
    root.querySelector('#tn-refresh')?.addEventListener('click', () => load(true));
    root.querySelector('#tn-new')?.addEventListener('click', openCreateTenantModal);
    const searchInput = root.querySelector('#tn-search');
    onSearch = debounce(() => {
      state.search = searchInput.value.trim();
      state.page = 1;
      load();
    }, 350);
    searchInput?.addEventListener('input', onSearch);
    root.querySelector('#tn-status')?.addEventListener('change', (event) => {
      state.status = event.target.value;
      state.page = 1;
      load(true);
    });
    root.querySelector('#tn-clear')?.addEventListener('click', clearFilters);
  };

  async function refreshAfterChange(id) {
    await load();
    if (drawerState && drawerState.id === id) await loadDrawer(id);
  }

  function openTenantDrawer(id) {
    openDrawer({
      title: 'Restaurant',
      subtitle: 'Loading details…',
      width: 'max-w-2xl',
      body: loadingBlock(8),
      onMount: ({ el, close }) => {
        drawerState = { id, el, close };
        loadDrawer(id);
      },
      onClose: () => {
        if (drawerState && drawerState.id === id) drawerState = null;
      },
    });
  }

  async function loadDrawer(id) {
    const ctx = drawerState;
    if (!ctx || ctx.id !== id) return;
    const bodyEl = ctx.el.querySelector('[data-drawer-body]');
    if (!bodyEl) return;
    try {
      const data = await api.get(`/admin/tenants/${id}`);
      if (!drawerState || drawerState.id !== id) return;
      const titleEl = ctx.el.querySelector('h2');
      const subEl = ctx.el.querySelector('h2 + p');
      if (titleEl) titleEl.textContent = data.tenant.name;
      if (subEl) subEl.textContent = `${data.tenant.slug} · ${data.tenant.timezone}`;
      bodyEl.innerHTML = detailHtml(data);
      bindDrawerActions(data);
    } catch (err) {
      if (!drawerState || drawerState.id !== id) return;
      bodyEl.innerHTML = errorBlock(errorMessage(err), 'data-tn-detail-retry');
      bodyEl.querySelector('[data-tn-detail-retry]')?.addEventListener('click', () => {
        bodyEl.innerHTML = loadingBlock(8);
        loadDrawer(id);
      });
    }
  }

  const detailHtml = (data) => {
    const { tenant, subscription, branches = [], staff = [], counts = {} } = data;
    const subM = subMetaFor(subscription);
    const plan = subscription?.plan;
    const tile = (label, value) =>
      `<div class="rounded-xl border border-line bg-surface2/60 px-3 py-2.5">
        <p class="text-[11px] font-medium uppercase tracking-wide text-subtle">${escapeHtml(label)}</p>
        <p class="mt-0.5 text-lg font-bold tabular-nums text-ink">${value}</p>
      </div>`;
    return `
      <div class="space-y-5">
        <div class="rounded-xl border border-line bg-surface2/60 p-4">
          <div class="flex flex-wrap items-center gap-2">
            <p class="text-base font-bold text-ink">${escapeHtml(tenant.name)}</p>
            ${tenant.status === 'active' ? '<span class="badge-primary">Account active</span>' : '<span class="badge-danger">Account suspended</span>'}
            ${statusBadge(subM)}
          </div>
          <p class="mt-1.5 text-xs text-muted">Slug <span class="font-mono">${escapeHtml(tenant.slug)}</span> · ${escapeHtml(tenant.currency)} · ${escapeHtml(tenant.timezone)} · Tax ${escapeHtml(pctFromBps(tenant.taxRateBps))}</p>
          <p class="mt-0.5 text-xs text-muted">Created ${escapeHtml(dateTime(tenant.createdAt))}</p>
          <div class="mt-3 flex flex-wrap gap-2">
            <button type="button" class="btn-secondary btn-sm" id="tn-edit">${ic('Pencil', 'h-3.5 w-3.5')}Edit details</button>
            <button type="button" class="btn-secondary btn-sm" id="tn-sub">${ic('CreditCard', 'h-3.5 w-3.5')}Manage subscription</button>
            ${
              tenant.status === 'active'
                ? `<button type="button" class="btn-danger-soft btn-sm" id="tn-suspend">${ic('Ban', 'h-3.5 w-3.5')}Suspend</button>`
                : `<button type="button" class="btn-primary btn-sm" id="tn-activate">${ic('CheckCircle2', 'h-3.5 w-3.5')}Activate</button>`
            }
          </div>
        </div>

        <div class="grid grid-cols-2 gap-3 sm:grid-cols-5">
          ${tile('Branches', counts.branches ?? 0)}
          ${tile('Staff', counts.users ?? 0)}
          ${tile('Products', counts.products ?? 0)}
          ${tile('Orders', counts.orders ?? 0)}
          ${tile('Tables', counts.tables ?? 0)}
        </div>

        <section class="rounded-xl border border-line p-4">
          <h3 class="text-sm font-semibold text-ink">Subscription</h3>
          ${
            subscription
              ? `<dl class="mt-3 grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2">
                  <div class="flex items-center justify-between gap-3"><dt class="text-muted">Plan</dt><dd class="text-right font-medium text-ink">${escapeHtml(plan?.name || '—')}${plan?.code ? ` <span class="font-mono text-[11px] font-normal text-muted">(${escapeHtml(plan.code)})</span>` : ''}</dd></div>
                  <div class="flex items-center justify-between gap-3"><dt class="text-muted">Price</dt><dd class="font-medium text-ink">${plan ? escapeHtml(money(plan.priceMinor, plan.currency)) : '—'}</dd></div>
                  <div class="flex items-center justify-between gap-3"><dt class="text-muted">Status</dt><dd>${statusBadge(subM)}</dd></div>
                  <div class="flex items-center justify-between gap-3"><dt class="text-muted">Trial ends</dt><dd class="font-medium text-ink">${subscription.trialEndsAt ? escapeHtml(dateOnly(subscription.trialEndsAt)) : '—'}</dd></div>
                  <div class="flex items-center justify-between gap-3"><dt class="text-muted">Period start</dt><dd class="font-medium text-ink">${subscription.currentPeriodStart ? escapeHtml(dateOnly(subscription.currentPeriodStart)) : '—'}</dd></div>
                  <div class="flex items-center justify-between gap-3"><dt class="text-muted">Period end</dt><dd class="font-medium text-ink">${subscription.currentPeriodEnd ? escapeHtml(dateOnly(subscription.currentPeriodEnd)) : '—'}</dd></div>
                </dl>
                ${
                  plan?.limits
                    ? `<p class="mt-3 text-xs text-muted">Plan limits: ${plan.limits.branches} branch${plan.limits.branches === 1 ? '' : 'es'} · ${plan.limits.staff} staff seats · ${plan.limits.products} products</p>`
                    : ''
                }
                ${subscription.notes ? `<p class="mt-2 rounded-lg bg-surface2 px-3 py-2 text-xs text-muted">${escapeHtml(subscription.notes)}</p>` : ''}`
              : '<p class="mt-2 text-sm text-muted">This restaurant has no subscription record yet. Use Manage subscription to assign a plan.</p>'
          }
        </section>

        <section class="rounded-xl border border-line p-4">
          <h3 class="text-sm font-semibold text-ink">Branches <span class="ml-1 text-xs font-normal text-muted">${branches.length}</span></h3>
          ${
            branches.length
              ? `<ul class="mt-2 divide-y divide-line">${branches
                  .map(
                    (b) => `<li class="flex items-center justify-between gap-3 py-2">
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium text-ink">${escapeHtml(b.name)}</p>
                        <p class="truncate text-xs text-muted"><span class="font-mono">${escapeHtml(b.slug || '—')}</span>${b.address ? ` · ${escapeHtml(b.address)}` : ''}${b.phone ? ` · ${escapeHtml(b.phone)}` : ''}</p>
                      </div>
                      ${b.isActive ? '<span class="badge-primary shrink-0">Active</span>' : '<span class="badge-neutral shrink-0">Disabled</span>'}
                    </li>`,
                  )
                  .join('')}</ul>`
              : '<p class="mt-2 text-sm text-muted">No branches.</p>'
          }
        </section>

        <section class="rounded-xl border border-line p-4">
          <h3 class="text-sm font-semibold text-ink">Team <span class="ml-1 text-xs font-normal text-muted">${staff.length}</span></h3>
          ${
            staff.length
              ? `<ul class="mt-2 divide-y divide-line">${staff
                  .map((u) => {
                    const rm = ROLE_META[u.role] || { label: u.role, cls: 'badge-neutral' };
                    return `<li class="flex items-center justify-between gap-3 py-2">
                      <div class="min-w-0">
                        <p class="truncate text-sm font-medium text-ink">${escapeHtml(u.name || '—')} <span class="font-normal text-muted">· ${escapeHtml(u.email)}</span></p>
                        <p class="text-xs text-muted">${u.lastLoginAt ? `Last login ${escapeHtml(relativeTime(u.lastLoginAt))}` : 'Never signed in'}</p>
                      </div>
                      <div class="flex shrink-0 items-center gap-1.5">
                        <span class="${rm.cls}">${escapeHtml(rm.label)}</span>
                        ${u.isActive ? '' : '<span class="badge-neutral">Disabled</span>'}
                      </div>
                    </li>`;
                  })
                  .join('')}</ul>`
              : '<p class="mt-2 text-sm text-muted">No staff accounts.</p>'
          }
        </section>
      </div>
    `;
  };

  const bindDrawerActions = (data) => {
    const el = drawerState?.el;
    if (!el) return;
    el.querySelector('#tn-edit')?.addEventListener('click', () => openEditTenantModal(data.tenant));
    el.querySelector('#tn-sub')?.addEventListener('click', () => openSubscriptionModal(data));
    el.querySelector('#tn-suspend')?.addEventListener('click', () => suspendTenant(data.tenant));
    el.querySelector('#tn-activate')?.addEventListener('click', () => activateTenant(data.tenant));
  };

  async function suspendTenant(tenant) {
    const ok = await confirmDialog({
      title: `Suspend ${tenant.name}?`,
      message: 'Staff sign-in and guest ordering for this restaurant will be blocked immediately. You can reactivate it at any time.',
      confirmLabel: 'Suspend restaurant',
      tone: 'danger',
    });
    if (!ok) return;
    try {
      await api.post(`/admin/tenants/${tenant.id}/suspend`);
      toast('Restaurant suspended', 'success');
      await refreshAfterChange(tenant.id);
    } catch (err) {
      toast(errorMessage(err), 'error', { duration: 5000 });
    }
  }

  async function activateTenant(tenant) {
    const ok = await confirmDialog({
      title: `Activate ${tenant.name}?`,
      message: 'The restaurant account and its subscription return to active. If the billing period had already ended, a fresh 30-day period starts today.',
      confirmLabel: 'Activate restaurant',
    });
    if (!ok) return;
    try {
      await api.post(`/admin/tenants/${tenant.id}/activate`);
      toast('Restaurant activated', 'success');
      await refreshAfterChange(tenant.id);
    } catch (err) {
      toast(errorMessage(err), 'error', { duration: 5000 });
    }
  }

  function openEditTenantModal(tenant) {
    openModal({
      title: `Edit ${tenant.name}`,
      subtitle: 'Restaurant profile and localisation',
      size: 'md',
      body: `
        <form id="et-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="et-name">Restaurant name</label>
            <input id="et-name" name="name" class="input" maxlength="120" required value="${escapeHtml(tenant.name || '')}" />
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label class="label" for="et-currency">Currency</label>
              <input id="et-currency" name="currency" class="input uppercase" maxlength="3" required value="${escapeHtml(tenant.currency || 'USD')}" />
            </div>
            <div>
              <label class="label" for="et-tz">Timezone</label>
              <input id="et-tz" name="timezone" class="input" maxlength="64" required value="${escapeHtml(tenant.timezone || 'UTC')}" />
            </div>
            <div>
              <label class="label" for="et-tax">Tax rate (%)</label>
              <input id="et-tax" name="taxPct" class="input" inputmode="decimal" value="${escapeHtml(taxPctInput(tenant.taxRateBps))}" />
            </div>
          </div>
          <div>
            <label class="label" for="et-color">Brand colour</label>
            <div class="flex items-center gap-2">
              <input id="et-color" name="brandColor" type="color" class="h-10 w-20 cursor-pointer rounded-lg border border-line bg-surface p-1" value="${escapeHtml(/^#[0-9a-fA-F]{6}$/.test(tenant.brandColor || '') ? tenant.brandColor : '#10B981')}" />
              <span class="font-mono text-xs text-muted">${escapeHtml(tenant.brandColor || '#10B981')}</span>
            </div>
            <p class="hint">Changing this does not rename the slug used at sign-in.</p>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="et-form" id="et-save" class="btn-primary" data-loading-label="Saving…">Save changes</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#et-form');
        const saveBtn = el.querySelector('#et-save');
        const colorInput = el.querySelector('#et-color');
        colorInput?.addEventListener('input', () => {
          const label = colorInput.nextElementSibling;
          if (label) label.textContent = colorInput.value;
        });
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Restaurant name is required', 'warning');
            return;
          }
          const currency = String(values.currency || '').toUpperCase();
          if (!/^[A-Z]{3}$/.test(currency)) {
            toast('Currency must be a 3-letter code like USD or RWF', 'warning');
            return;
          }
          if (!values.timezone) {
            toast('Timezone is required', 'warning');
            return;
          }
          const tax = collectTaxBps(values.taxPct);
          if (!tax.ok) {
            toast(tax.message, 'warning');
            return;
          }
          const payload = {
            name: values.name,
            currency,
            timezone: values.timezone,
            taxRateBps: tax.value,
            brandColor: colorInput.value,
          };
          setButtonLoading(saveBtn, true);
          try {
            await api.patch(`/admin/tenants/${tenant.id}`, payload);
            toast('Restaurant updated', 'success');
            close();
            await refreshAfterChange(tenant.id);
          } catch (err) {
            if (err?.code === 'INVALID_TIMEZONE') toast('Timezone must be a valid IANA name like Africa/Kigali or UTC', 'error', { duration: 5000 });
            else toast(errorMessage(err), 'error', { duration: 5000 });
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
      },
    });
  }

  function openSubscriptionModal(data) {
    const { tenant, subscription } = data;
    const activePlans = state.plans.filter((p) => p.isActive);
    const currentCode = subscription?.plan?.code || '';
    const hasCurrent = activePlans.some((p) => p.code === currentCode);
    const statusVal = SUB_STATUSES.includes(subscription?.status) ? subscription.status : 'trial';
    openModal({
      title: `Subscription · ${tenant.name}`,
      subtitle: 'Assign a plan, change billing status or adjust billing dates',
      size: 'lg',
      body: `
        <form id="sub-form" class="space-y-4" novalidate>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="sub-plan">Plan</label>
              <select id="sub-plan" name="planCode" class="select">
                ${!hasCurrent && currentCode ? `<option value="" selected>Keep current plan (${escapeHtml(currentCode)})</option>` : ''}
                ${activePlans
                  .map(
                    (p) =>
                      `<option value="${escapeHtml(p.code)}" ${p.code === currentCode ? 'selected' : ''}>${escapeHtml(p.name)} — ${escapeHtml(money(p.priceMinor, p.currency))}</option>`,
                  )
                  .join('')}
              </select>
              <p class="hint">Only active plans can be assigned. Create or reactivate plans under Plans &amp; billing.</p>
            </div>
            <div>
              <label class="label" for="sub-status">Billing status</label>
              <select id="sub-status" name="status" class="select">
                ${SUB_STATUSES.map((s) => `<option value="${s}" ${s === statusVal ? 'selected' : ''}>${escapeHtml(SUB_STATUS_META[s]?.label || s)}</option>`).join('')}
              </select>
              <p class="hint">Suspending or cancelling billing blocks staff screens while the account itself stays active.</p>
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label class="label" for="sub-trial">Trial ends</label>
              <input id="sub-trial" name="trialEndsAt" type="date" class="input" value="${escapeHtml(isoToDateInput(subscription?.trialEndsAt))}" />
            </div>
            <div>
              <label class="label" for="sub-start">Period start</label>
              <input id="sub-start" name="currentPeriodStart" type="date" class="input" value="${escapeHtml(isoToDateInput(subscription?.currentPeriodStart))}" />
            </div>
            <div>
              <label class="label" for="sub-end">Period end</label>
              <input id="sub-end" name="currentPeriodEnd" type="date" class="input" value="${escapeHtml(isoToDateInput(subscription?.currentPeriodEnd))}" />
            </div>
          </div>
          <p class="hint">Leave a date empty to clear it.</p>
          <div>
            <label class="label" for="sub-notes">Internal notes (optional)</label>
            <textarea id="sub-notes" name="notes" class="textarea" rows="2" maxlength="500" placeholder="Visible only to platform admins">${escapeHtml(subscription?.notes || '')}</textarea>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="sub-form" id="sub-save" class="btn-primary" data-loading-label="Saving…">Save subscription</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#sub-form');
        const saveBtn = el.querySelector('#sub-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          const payload = {
            status: values.status,
            trialEndsAt: dateInputToIso(values.trialEndsAt),
            currentPeriodStart: dateInputToIso(values.currentPeriodStart),
            currentPeriodEnd: dateInputToIso(values.currentPeriodEnd),
            notes: values.notes || '',
          };
          if (values.planCode) payload.planCode = values.planCode;
          setButtonLoading(saveBtn, true);
          try {
            await api.patch(`/admin/tenants/${tenant.id}/subscription`, payload);
            toast('Subscription updated', 'success');
            close();
            await refreshAfterChange(tenant.id);
          } catch (err) {
            if (err?.code === 'PLAN_NOT_FOUND') toast('That plan is no longer active — pick another plan', 'error', { duration: 5000 });
            else toast(errorMessage(err), 'error', { duration: 5000 });
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
      },
    });
  }

  function openCreateTenantModal() {
    const activePlans = state.plans.filter((p) => p.isActive);
    if (!activePlans.length) {
      toast('No active plans exist yet — create a plan under Plans & billing first', 'warning', { duration: 5000 });
      return;
    }
    const defaultPlan = activePlans.find((p) => p.code === 'starter')?.code || activePlans[0].code;
    openModal({
      title: 'New restaurant',
      subtitle: 'Creates the restaurant, its owner manager account and a first branch',
      size: 'xl',
      body: `
        <form id="ct-form" class="space-y-5" novalidate>
          <div>
            <h3 class="text-sm font-semibold text-ink">Restaurant</h3>
            <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-2">
              <div>
                <label class="label" for="ct-name">Restaurant name</label>
                <input id="ct-name" name="name" class="input" maxlength="120" required placeholder="e.g. Bella Vista" autofocus />
              </div>
              <div>
                <label class="label" for="ct-slug">Slug</label>
                <input id="ct-slug" name="slug" class="input font-mono" maxlength="80" required placeholder="bella-vista" />
                <p class="hint">Lowercase letters, numbers and hyphens. Used at sign-in and cannot be changed later.</p>
              </div>
            </div>
          </div>

          <div>
            <h3 class="text-sm font-semibold text-ink">Plan &amp; billing</h3>
            <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label class="label" for="ct-plan">Plan</label>
                <select id="ct-plan" name="planCode" class="select">
                  ${activePlans
                    .map(
                      (p) =>
                        `<option value="${escapeHtml(p.code)}" ${p.code === defaultPlan ? 'selected' : ''}>${escapeHtml(p.name)} — ${escapeHtml(money(p.priceMinor, p.currency))}</option>`,
                    )
                    .join('')}
                </select>
              </div>
              <div>
                <label class="label" for="ct-status">Billing status</label>
                <select id="ct-status" name="status" class="select">
                  <option value="trial" selected>Trial</option>
                  <option value="active">Active (paid)</option>
                </select>
              </div>
              <div id="ct-days-wrap">
                <label class="label" for="ct-days">Trial days</label>
                <input id="ct-days" name="trialDays" type="number" min="1" max="365" step="1" class="input" value="14" />
              </div>
            </div>
          </div>

          <div>
            <h3 class="text-sm font-semibold text-ink">Localisation</h3>
            <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label class="label" for="ct-currency">Currency</label>
                <input id="ct-currency" name="currency" class="input uppercase" maxlength="3" value="USD" />
              </div>
              <div>
                <label class="label" for="ct-tz">Timezone</label>
                <input id="ct-tz" name="timezone" class="input" maxlength="64" value="UTC" />
              </div>
              <div>
                <label class="label" for="ct-tax">Tax rate (%)</label>
                <input id="ct-tax" name="taxPct" class="input" inputmode="decimal" value="0" />
              </div>
            </div>
          </div>

          <div>
            <h3 class="text-sm font-semibold text-ink">Owner account</h3>
            <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label class="label" for="ct-admin-name">Owner name</label>
                <input id="ct-admin-name" name="adminName" class="input" maxlength="120" required autocomplete="off" />
              </div>
              <div>
                <label class="label" for="ct-admin-email">Owner email</label>
                <input id="ct-admin-email" name="adminEmail" type="email" class="input" maxlength="200" required autocomplete="off" />
              </div>
              <div>
                <label class="label" for="ct-admin-password">Temporary password</label>
                <input id="ct-admin-password" name="adminPassword" type="text" class="input font-mono" minlength="8" maxlength="200" required autocomplete="off" />
              </div>
            </div>
            <p class="hint">At least 8 characters. Share these credentials securely — the owner signs in from the normal login page with this email and password.</p>
          </div>

          <div>
            <h3 class="text-sm font-semibold text-ink">First branch</h3>
            <div class="mt-3">
              <label class="label" for="ct-branch">Branch name</label>
              <input id="ct-branch" name="branchName" class="input" maxlength="120" required value="Main Branch" />
            </div>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="ct-form" id="ct-save" class="btn-primary" data-loading-label="Creating…">Create restaurant</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#ct-form');
        const saveBtn = el.querySelector('#ct-save');
        const nameInput = el.querySelector('#ct-name');
        const slugInput = el.querySelector('#ct-slug');
        const statusSelect = el.querySelector('#ct-status');
        const daysWrap = el.querySelector('#ct-days-wrap');
        let slugTouched = false;

        nameInput.addEventListener('input', () => {
          if (!slugTouched) slugInput.value = slugify(nameInput.value);
        });
        slugInput.addEventListener('input', () => {
          slugTouched = true;
        });
        statusSelect.addEventListener('change', () => {
          daysWrap.classList.toggle('hidden', statusSelect.value !== 'trial');
        });

        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Restaurant name is required', 'warning');
            return;
          }
          if (!values.slug || !/^[a-z0-9]+(?:-[a-z0-9]+)*$/.test(values.slug)) {
            toast('Slug must be lowercase letters, numbers and hyphens like bella-vista', 'warning');
            return;
          }
          const currency = String(values.currency || 'USD').toUpperCase();
          if (!/^[A-Z]{3}$/.test(currency)) {
            toast('Currency must be a 3-letter code like USD or RWF', 'warning');
            return;
          }
          if (!values.timezone) {
            toast('Timezone is required', 'warning');
            return;
          }
          const tax = collectTaxBps(values.taxPct);
          if (!tax.ok) {
            toast(tax.message, 'warning');
            return;
          }
          if (!values.adminName) {
            toast('Owner name is required', 'warning');
            return;
          }
          if (!values.adminEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.adminEmail)) {
            toast('Enter a valid owner email address', 'warning');
            return;
          }
          if (!values.adminPassword || values.adminPassword.length < 8) {
            toast('Temporary password must be at least 8 characters', 'warning');
            return;
          }
          if (!values.branchName) {
            toast('First branch name is required', 'warning');
            return;
          }
          let trialDays = 14;
          if (values.status === 'trial') {
            trialDays = Number(values.trialDays);
            if (!Number.isInteger(trialDays) || trialDays < 1 || trialDays > 365) {
              toast('Trial days must be a whole number between 1 and 365', 'warning');
              return;
            }
          }
          const payload = {
            name: values.name,
            slug: values.slug,
            planCode: values.planCode,
            status: values.status,
            currency,
            timezone: values.timezone,
            taxRateBps: tax.value,
            adminName: values.adminName,
            adminEmail: values.adminEmail,
            adminPassword: values.adminPassword,
            branchName: values.branchName,
          };
          if (values.status === 'trial') payload.trialDays = trialDays;
          setButtonLoading(saveBtn, true);
          try {
            const res = await api.post('/admin/tenants', payload);
            toast('Restaurant created', 'success');
            close();
            state.page = 1;
            await load();
            if (res?.tenant?.id) openTenantDrawer(res.tenant.id);
          } catch (err) {
            if (err?.code === 'SLUG_TAKEN') toast('That slug is already used by another restaurant', 'error', { duration: 5000 });
            else if (err?.code === 'PLAN_NOT_FOUND') toast('The selected plan is no longer active', 'error', { duration: 5000 });
            else toast(errorMessage(err), 'error', { duration: 5500 });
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
  loadPlans().then(() => {
    if (state.destroyed) return;
    if (query?.focus && /^[a-f0-9]{24}$/i.test(query.focus)) openTenantDrawer(query.focus);
  });

  return () => {
    state.destroyed = true;
    if (onSearch?.cancel) onSearch.cancel();
    drawerState = null;
  };
}
