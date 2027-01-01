import { api, errorMessage } from '../../lib/api.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, money, minorToInput, parseMoneyToMinor } from '../../lib/format.js';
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
} from '../../components/ui.js';

const FEATURES = [
  { key: 'printing', label: 'Printing', desc: 'Kitchen tickets, receipts and QR sheets via print agents' },
  { key: 'reports', label: 'Reports & dashboard', desc: 'Sales analytics, product and payment breakdowns' },
  { key: 'multiBranch', label: 'Multi-branch', desc: 'Operate more than one branch' },
  { key: 'auditLogs', label: 'Audit logs', desc: 'History of sensitive staff actions' },
];

const parseWhole = (raw) => {
  const text = String(raw ?? '').trim();
  if (!/^\d+$/.test(text)) return null;
  const n = Number(text);
  return Number.isSafeInteger(n) ? n : null;
};

export default function adminPlansPage({ root }) {
  const state = { plans: [], loaded: false, error: '', destroyed: false };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loaded = false;
      state.error = '';
      render();
    }
    try {
      const res = await api.get('/admin/plans');
      if (state.destroyed) return;
      state.plans = res.plans || [];
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loaded = true;
    if (!state.destroyed) render();
  }

  const planCard = (plan) => {
    const price = plan.priceMinor > 0 ? money(plan.priceMinor, plan.currency) : 'Free';
    const priceSub = plan.priceMinor > 0 ? 'per month' : 'no monthly fee';
    return `
      <article class="card flex flex-col p-5 ${plan.isActive ? '' : 'opacity-80'}">
        <div class="flex items-start justify-between gap-3">
          <div class="min-w-0">
            <div class="flex flex-wrap items-center gap-2">
              <h2 class="text-base font-bold text-ink">${escapeHtml(plan.name)}</h2>
              ${plan.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Archived</span>'}
            </div>
            <p class="mt-0.5 font-mono text-[11px] text-muted">${escapeHtml(plan.code)}</p>
          </div>
          <div class="shrink-0 text-right">
            <p class="text-lg font-bold tabular-nums text-ink">${escapeHtml(price)}</p>
            <p class="text-[11px] text-muted">${priceSub}</p>
          </div>
        </div>
        ${plan.description ? `<p class="mt-2 text-sm text-muted">${escapeHtml(plan.description)}</p>` : ''}
        <dl class="mt-4 grid grid-cols-3 gap-2 rounded-xl border border-line bg-surface2/60 p-3 text-center">
          <div>
            <dt class="text-[10px] font-semibold uppercase tracking-wide text-subtle">Branches</dt>
            <dd class="mt-0.5 text-sm font-bold tabular-nums text-ink">${plan.limits?.branches ?? '—'}</dd>
          </div>
          <div>
            <dt class="text-[10px] font-semibold uppercase tracking-wide text-subtle">Staff</dt>
            <dd class="mt-0.5 text-sm font-bold tabular-nums text-ink">${plan.limits?.staff ?? '—'}</dd>
          </div>
          <div>
            <dt class="text-[10px] font-semibold uppercase tracking-wide text-subtle">Products</dt>
            <dd class="mt-0.5 text-sm font-bold tabular-nums text-ink">${plan.limits?.products ?? '—'}</dd>
          </div>
        </dl>
        <ul class="mt-4 space-y-1.5">
          ${FEATURES.map((f) => {
            const on = Boolean(plan.features?.[f.key]);
            return `<li class="flex items-center gap-2 text-xs">
              <span class="flex h-5 w-5 shrink-0 items-center justify-center rounded-md ${on ? 'bg-primary-soft text-primary-strong' : 'bg-surface2 text-subtle'}">${ic(on ? 'Check' : 'X', 'h-3 w-3')}</span>
              <span class="${on ? 'text-ink' : 'text-muted line-through decoration-line'}">${escapeHtml(f.label)}</span>
            </li>`;
          }).join('')}
        </ul>
        <div class="mt-auto pt-4">
          <p class="text-xs text-muted">${plan.tenants} restaurant${plan.tenants === 1 ? '' : 's'} on this plan</p>
          <div class="mt-3 flex items-center gap-2 border-t border-line pt-3">
            <button type="button" class="btn-secondary btn-sm flex-1 justify-center" data-plan-edit="${escapeHtml(plan.id)}">${ic('Pencil', 'h-3.5 w-3.5')}Edit plan</button>
            <button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Delete plan" aria-label="Delete ${escapeHtml(plan.name)}" data-plan-del="${escapeHtml(plan.id)}">${ic('Trash2', 'h-4 w-4')}</button>
          </div>
        </div>
      </article>
    `;
  };

  const render = () => {
    if (!state.loaded && !state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Plans & billing', subtitle: 'Plans, limits and features available to restaurants' })}
        <div class="card">${loadingBlock(5)}</div>
      `;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Plans & billing', subtitle: 'Plans, limits and features available to restaurants' })}
        <div class="card">${errorBlock(state.error, 'data-pl-retry')}</div>
      `;
      root.querySelector('[data-pl-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    root.innerHTML = `
      ${pageHeader({
        title: 'Plans & billing',
        subtitle: 'Plans decide each restaurant’s limits and unlocked features. Billing is handled offline — no payment provider is connected.',
        actions: `
          <button type="button" id="pl-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
          <button type="button" id="pl-new" class="btn-primary btn-sm">${ic('Plus', 'h-4 w-4')}New plan</button>
        `,
      })}
      ${
        state.plans.length
          ? `<div class="grid grid-cols-1 gap-4 md:grid-cols-2 xl:grid-cols-3">${state.plans.map(planCard).join('')}</div>
             <p class="mt-4 text-xs text-muted">Restaurants on a plan keep their limits until you move them to another plan from the restaurant’s Manage subscription dialog. Plans assigned to restaurants cannot be deleted — archive them instead.</p>`
          : `<div class="card">${emptyState({
              icon: 'CreditCard',
              title: 'No plans yet',
              text: 'Create at least one active plan before adding restaurants — every restaurant subscription needs a plan.',
              action: `<button type="button" class="btn-primary btn-sm" id="pl-new-empty">${ic('Plus', 'h-4 w-4')}New plan</button>`,
            })}</div>`
      }
    `;

    root.querySelector('#pl-refresh')?.addEventListener('click', () => load(true));
    root.querySelectorAll('#pl-new, #pl-new-empty').forEach((btn) => btn.addEventListener('click', () => openPlanModal(null)));
    root.querySelectorAll('[data-plan-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const plan = state.plans.find((p) => String(p.id) === btn.dataset.planEdit);
        if (plan) openPlanModal(plan);
      }),
    );
    root.querySelectorAll('[data-plan-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const plan = state.plans.find((p) => String(p.id) === btn.dataset.planDel);
        if (!plan) return;
        const ok = await confirmDialog({
          title: `Delete ${plan.name}?`,
          message: plan.tenants > 0
            ? `${plan.tenants} restaurant${plan.tenants === 1 ? ' is' : 's are'} on this plan. Move them to another plan before deleting — otherwise archive the plan instead.`
            : 'The plan will be removed permanently. This cannot be undone.',
          confirmLabel: 'Delete plan',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.del(`/admin/plans/${plan.id}`);
          toast('Plan deleted', 'success');
          await load();
        } catch (err) {
          if (err?.code === 'PLAN_IN_USE') toast('This plan is assigned to at least one restaurant — move those restaurants first', 'error', { duration: 5500 });
          else toast(errorMessage(err), 'error', { duration: 5000 });
        }
      }),
    );
  };

  function openPlanModal(plan) {
    const isEdit = Boolean(plan);
    const limits = plan?.limits || { branches: 1, staff: 5, products: 50 };
    const features = plan?.features || { printing: false, reports: true, multiBranch: false, auditLogs: false };
    openModal({
      title: isEdit ? `Edit ${plan.name}` : 'New plan',
      subtitle: isEdit ? `Code: ${plan.code}` : 'Define price, limits and unlocked features',
      size: 'lg',
      body: `
        <form id="pal-form" class="space-y-5" novalidate>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="pl-name">Plan name</label>
              <input id="pl-name" name="name" class="input" maxlength="80" required placeholder="e.g. Growth" value="${escapeHtml(plan?.name || '')}" autofocus />
            </div>
            <div>
              <label class="label" for="pl-code">Plan code</label>
              <input id="pl-code" name="code" class="input font-mono" maxlength="40" required placeholder="e.g. growth" value="${escapeHtml(plan?.code || '')}" />
              <p class="hint">Lowercase letters, numbers and hyphens. Used when assigning the plan.</p>
            </div>
          </div>

          <div>
            <label class="label" for="pl-desc">Description (optional)</label>
            <textarea id="pl-desc" name="description" class="textarea" rows="2" maxlength="300" placeholder="Shown to restaurants on their settings page">${escapeHtml(plan?.description || '')}</textarea>
          </div>

          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label class="label" for="pl-price">Monthly price</label>
              <input id="pl-price" name="price" class="input" inputmode="decimal" placeholder="0.00" value="${escapeHtml(isEdit ? minorToInput(plan.priceMinor) : '0.00')}" />
            </div>
            <div>
              <label class="label" for="pl-currency">Currency</label>
              <input id="pl-currency" name="currency" class="input uppercase" maxlength="3" required value="${escapeHtml(plan?.currency || 'USD')}" />
            </div>
            <div>
              <label class="label" for="pl-sort">Sort order</label>
              <input id="pl-sort" name="sortOrder" type="number" step="1" min="-1000" max="1000" class="input" value="${escapeHtml(plan?.sortOrder ?? 0)}" />
              <p class="hint">Lower numbers appear first.</p>
            </div>
          </div>

          <div>
            <h3 class="text-sm font-semibold text-ink">Plan limits</h3>
            <div class="mt-3 grid grid-cols-1 gap-4 sm:grid-cols-3">
              <div>
                <label class="label" for="pl-branches">Branches</label>
                <input id="pl-branches" name="branches" type="number" min="1" max="100000" step="1" class="input" required value="${escapeHtml(limits.branches)}" />
              </div>
              <div>
                <label class="label" for="pl-staff">Staff seats</label>
                <input id="pl-staff" name="staff" type="number" min="1" max="100000" step="1" class="input" required value="${escapeHtml(limits.staff)}" />
              </div>
              <div>
                <label class="label" for="pl-products">Products</label>
                <input id="pl-products" name="products" type="number" min="1" max="1000000" step="1" class="input" required value="${escapeHtml(limits.products)}" />
              </div>
            </div>
          </div>

          <div>
            <h3 class="text-sm font-semibold text-ink">Included features</h3>
            <div class="mt-3 grid grid-cols-1 gap-2 sm:grid-cols-2">
              ${FEATURES.map(
                (f) => `<label class="flex items-start gap-3 rounded-xl border border-line bg-surface2/50 px-3.5 py-3">
                  <input type="checkbox" name="feat_${f.key}" class="checkbox mt-0.5" ${features[f.key] ? 'checked' : ''} />
                  <span>
                    <span class="block text-sm font-medium text-ink">${escapeHtml(f.label)}</span>
                    <span class="mt-0.5 block text-xs text-muted">${escapeHtml(f.desc)}</span>
                  </span>
                </label>`,
              ).join('')}
            </div>
          </div>

          <label class="flex items-center gap-2.5 text-sm text-ink">
            <input type="checkbox" name="isActive" class="checkbox" ${!isEdit || plan.isActive ? 'checked' : ''} />
            Active — can be assigned to restaurants
          </label>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="pal-form" id="pal-save" class="btn-primary" data-loading-label="Saving…">${isEdit ? 'Save changes' : 'Create plan'}</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#pal-form');
        const saveBtn = el.querySelector('#pal-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Plan name is required', 'warning');
            return;
          }
          const code = String(values.code || '').toLowerCase();
          if (!/^[a-z0-9-]+$/.test(code)) {
            toast('Plan code uses lowercase letters, numbers and hyphens', 'warning');
            return;
          }
          const rawPrice = String(values.price ?? '').trim();
          if (rawPrice !== '' && !/^\d+([.,]\d{1,2})?$/.test(rawPrice)) {
            toast('Price must be a number like 0, 29 or 29.99', 'warning');
            return;
          }
          const priceMinor = rawPrice === '' ? 0 : parseMoneyToMinor(rawPrice.replace(',', '.'));
          if (priceMinor > 100000000) {
            toast('Price is too large', 'warning');
            return;
          }
          const currency = String(values.currency || '').toUpperCase();
          if (!/^[A-Z]{3}$/.test(currency)) {
            toast('Currency must be a 3-letter code like USD or RWF', 'warning');
            return;
          }
          const branches = parseWhole(values.branches);
          const staff = parseWhole(values.staff);
          const products = parseWhole(values.products);
          if (branches === null || branches < 1 || branches > 100000) {
            toast('Branches limit must be a whole number from 1 to 100000', 'warning');
            return;
          }
          if (staff === null || staff < 1 || staff > 100000) {
            toast('Staff limit must be a whole number from 1 to 100000', 'warning');
            return;
          }
          if (products === null || products < 1 || products > 1000000) {
            toast('Products limit must be a whole number from 1 to 1000000', 'warning');
            return;
          }
          let sortOrder = 0;
          if (String(values.sortOrder ?? '').trim() !== '') {
            sortOrder = Number(values.sortOrder);
            if (!Number.isInteger(sortOrder) || sortOrder < -1000 || sortOrder > 1000) {
              toast('Sort order must be a whole number from -1000 to 1000', 'warning');
              return;
            }
          }
          const payload = {
            name: values.name,
            code,
            description: values.description || '',
            priceMinor,
            currency,
            limits: { branches, staff, products },
            features: {
              printing: Boolean(values.feat_printing),
              reports: Boolean(values.feat_reports),
              multiBranch: Boolean(values.feat_multiBranch),
              auditLogs: Boolean(values.feat_auditLogs),
            },
            isActive: Boolean(values.isActive),
            sortOrder,
          };
          setButtonLoading(saveBtn, true);
          try {
            if (isEdit) await api.patch(`/admin/plans/${plan.id}`, payload);
            else await api.post('/admin/plans', payload);
            toast(isEdit ? 'Plan updated' : 'Plan created', 'success');
            close();
            await load();
          } catch (err) {
            if (err?.code === 'PLAN_EXISTS') toast('A plan with this code already exists', 'error', { duration: 5000 });
            else toast(errorMessage(err), 'error', { duration: 5500 });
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
