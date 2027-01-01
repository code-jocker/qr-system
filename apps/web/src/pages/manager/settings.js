import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, dateOnly, pctFromBps, SUB_STATUS_META } from '../../lib/format.js';
import {
  pageHeader,
  toast,
  loadingBlock,
  errorBlock,
  inlineAlert,
  statusBadge,
  setButtonLoading,
  formValues,
  copyToClipboard,
} from '../../components/ui.js';
import { safeImage } from '../../lib/helpers.js';

const TIMEZONES = [
  'UTC',
  'Africa/Kigali',
  'Africa/Nairobi',
  'Africa/Kampala',
  'Africa/Dar_es_Salaam',
  'Africa/Lagos',
  'Africa/Accra',
  'Africa/Johannesburg',
  'Africa/Cairo',
  'Europe/London',
  'Europe/Paris',
  'Europe/Berlin',
  'America/New_York',
  'America/Chicago',
  'America/Los_Angeles',
  'Asia/Dubai',
  'Asia/Kolkata',
  'Asia/Singapore',
  'Asia/Tokyo',
  'Australia/Sydney',
];

const CURRENCIES = ['USD', 'EUR', 'GBP', 'RWF', 'KES', 'UGX', 'TZS', 'NGN', 'GHS', 'ZAR', 'AED', 'INR', 'CAD', 'AUD'];

const FEATURE_LABELS = {
  printing: { label: 'Printing', desc: 'Kitchen tickets, receipts and QR sheets via print agents' },
  reports: { label: 'Reports & dashboard', desc: 'Sales analytics, product and payment breakdowns' },
  multiBranch: { label: 'Multi-branch', desc: 'Operate more than one branch on this account' },
  auditLogs: { label: 'Audit logs', desc: 'Track every sensitive action taken by staff' },
};

const bpsToPctInput = (bps) => {
  const value = (Number(bps) || 0) / 100;
  return Number.isInteger(value) ? String(value) : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '');
};

export default function managerSettingsPage({ root, refresh }) {
  const state = {
    data: null,
    loading: true,
    error: '',
    destroyed: false,
  };
  let offs = [];

  const syncSession = async () => {
    try {
      const me = await api.get('/auth/me');
      store.updateSession(me);
    } catch {
      // keep session; header refreshes on next login
    }
  };

  const render = () => {
    if (state.loading) {
      root.innerHTML = `${pageHeader({ title: 'Settings', subtitle: 'Restaurant profile, ordering rules and plan usage' })}<div class="card">${loadingBlock(7)}</div>`;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Settings', subtitle: 'Restaurant profile, ordering rules and plan usage' })}
        <div class="card">${errorBlock(state.error, 'data-set-retry')}</div>
      `;
      root.querySelector('[data-set-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    const { tenant, plan, subscription, subscriptionState, entitlements, usage } = state.data;
    const cur = tenant.currency || 'USD';
    const taxBps = tenant.taxRateBps || 0;
    const orderSettings = tenant.orderSettings || {};
    const limits = usage?.limits || entitlements?.limits || {};
    const features = entitlements?.features || {};
    const subMeta = subscription ? SUB_STATUS_META[subscriptionState?.effectiveStatus || subscription.status] || { label: subscription.status, cls: 'badge-neutral' } : null;
    const logoSrc = safeImage(tenant.logoUrl);

    const usageRow = (label, used, limit) => {
      const pct = limit ? Math.min(100, Math.round((used / limit) * 100)) : 0;
      const tone = used >= limit ? 'bg-warning' : 'bg-primary';
      return `<div>
        <div class="mb-1 flex items-center justify-between gap-2 text-sm">
          <span class="text-muted">${escapeHtml(label)}</span>
          <span class="font-semibold tabular-nums text-ink">${used} / ${limit ?? '—'}</span>
        </div>
        <div class="h-2 w-full overflow-hidden rounded-full bg-surface3"><div class="h-full rounded-full ${tone}" style="width:${pct}%"></div></div>
      </div>`;
    };

    root.innerHTML = `
      ${pageHeader({
        title: 'Settings',
        subtitle: `${tenant.name} · ${tenant.slug}`,
        actions: `<button type="button" id="set-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}

      ${
        tenant.status !== 'active' || subscriptionState?.blocked
          ? `<div class="mb-5">${inlineAlert(
              `Subscription status: ${escapeHtml(subStateLabel(subscriptionState, subscription))}. Some actions may be limited. Ask your platform administrator to review billing.`,
              'warning',
            )}</div>`
          : ''
      }

      <div class="grid grid-cols-1 gap-5 xl:grid-cols-3">
        <div class="space-y-5 xl:col-span-2">
          <section class="card overflow-hidden">
            <div class="border-b border-line px-5 py-4">
              <h2 class="section-title">Restaurant profile</h2>
              <p class="mt-0.5 text-xs text-muted">Shown to guests on the QR menu, receipts and staff screens</p>
            </div>
            <form id="settings-form" class="space-y-5 p-5" novalidate>
              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label class="label" for="st-name">Restaurant name</label>
                  <input id="st-name" name="name" class="input" maxlength="120" required value="${escapeHtml(tenant.name || '')}" />
                </div>
                <div>
                  <label class="label" for="st-slug">Restaurant slug</label>
                  <input id="st-slug" class="input font-mono" value="${escapeHtml(tenant.slug || '')}" disabled />
                  <p class="hint">Used at sign-in when an email belongs to several restaurants. Contact the platform admin to change it.</p>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
                <div>
                  <label class="label" for="st-color">Brand colour</label>
                  <div class="flex items-center gap-2">
                    <input id="st-color" name="brandColor" type="color" class="h-10 w-14 cursor-pointer rounded-lg border border-line bg-surface p-1" value="${escapeHtml(/^#[0-9a-fA-F]{6}$/.test(tenant.brandColor || '') ? tenant.brandColor : '#10B981')}" />
                    <span id="st-color-label" class="font-mono text-xs text-muted">${escapeHtml(tenant.brandColor || '#10B981')}</span>
                  </div>
                  <p class="hint">Accent colour for guest-facing pages.</p>
                </div>
                <div>
                  <label class="label" for="st-currency">Currency</label>
                  <input id="st-currency" name="currency" class="input uppercase" maxlength="3" list="st-currency-list" required value="${escapeHtml(cur)}" />
                  <datalist id="st-currency-list">${CURRENCIES.map((c) => `<option value="${c}"></option>`).join('')}</datalist>
                  <p class="hint">3-letter ISO code. Prices are stored in minor units.</p>
                </div>
                <div>
                  <label class="label" for="st-tax">Tax rate (%)</label>
                  <input id="st-tax" name="taxPct" class="input" inputmode="decimal" placeholder="0" value="${escapeHtml(bpsToPctInput(taxBps))}" />
                  <p class="hint">Applied to new orders. ${escapeHtml(pctFromBps(taxBps))} now. Max 50%.</p>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label class="label" for="st-tz">Timezone</label>
                  <input id="st-tz" name="timezone" class="input" maxlength="64" list="st-tz-list" required value="${escapeHtml(tenant.timezone || 'UTC')}" />
                  <datalist id="st-tz-list">${TIMEZONES.map((tz) => `<option value="${tz}"></option>`).join('')}</datalist>
                  <p class="hint">IANA timezone used for reports, receipts and day boundaries.</p>
                </div>
                <div>
                  <label class="label" for="st-logo">Logo URL (optional)</label>
                  <input id="st-logo" name="logoUrl" class="input" maxlength="500" placeholder="https://… or /uploads/…" value="${escapeHtml(tenant.logoUrl || '')}" />
                  <p class="hint">Shown on receipts. Leave empty to use the restaurant name only.</p>
                </div>
              </div>

              <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label class="label" for="st-header">Receipt header (optional)</label>
                  <input id="st-header" name="receiptHeader" class="input" maxlength="300" placeholder="e.g. Kigali · KG 11 Ave" value="${escapeHtml(tenant.receiptHeader || '')}" />
                </div>
                <div>
                  <label class="label" for="st-footer">Receipt footer</label>
                  <input id="st-footer" name="receiptFooter" class="input" maxlength="300" placeholder="Thank you for dining with us!" value="${escapeHtml(tenant.receiptFooter || '')}" />
                </div>
              </div>

              <div class="divider"></div>

              <div>
                <h3 class="text-sm font-semibold text-ink">Guest ordering</h3>
                <div class="mt-3 space-y-2.5">
                  <label class="flex items-start gap-3 rounded-xl border border-line bg-surface2/50 px-3.5 py-3">
                    <input type="checkbox" name="requireCustomerName" class="checkbox mt-0.5" ${orderSettings.requireCustomerName ? 'checked' : ''} />
                    <span>
                      <span class="block text-sm font-medium text-ink">Require guest name before ordering</span>
                      <span class="mt-0.5 block text-xs text-muted">Customers must enter a name before placing a QR order. Useful for table service.</span>
                    </span>
                  </label>
                  <label class="flex items-start gap-3 rounded-xl border border-line bg-surface2/50 px-3.5 py-3">
                    <input type="checkbox" name="allowNotes" class="checkbox mt-0.5" ${orderSettings.allowNotes !== false ? 'checked' : ''} />
                    <span>
                      <span class="block text-sm font-medium text-ink">Allow item notes</span>
                      <span class="mt-0.5 block text-xs text-muted">Guests and waiters can add notes like “no onions” that print on kitchen tickets.</span>
                    </span>
                  </label>
                </div>
              </div>

              <div>
                <h3 class="text-sm font-semibold text-ink">Printing</h3>
                <label class="mt-3 flex items-start gap-3 rounded-xl border border-line bg-surface2/50 px-3.5 py-3">
                  <input type="checkbox" name="printingEnabled" class="checkbox mt-0.5" ${tenant.printingEnabled !== false ? 'checked' : ''} />
                  <span>
                    <span class="block text-sm font-medium text-ink">Printing enabled</span>
                    <span class="mt-0.5 block text-xs text-muted">Automatically queue kitchen tickets and payment receipts for connected print agents. ${features.printing ? '' : 'Your plan does not include printing yet — this switch takes effect after an upgrade.'}</span>
                  </span>
                </label>
              </div>

              <div class="flex flex-wrap items-center justify-end gap-2 border-t border-line pt-4">
                <button type="button" class="btn-ghost" id="st-reset">Reset changes</button>
                <button type="submit" id="st-save" class="btn-primary" data-loading-label="Saving…">${ic('Save', 'h-4 w-4')}Save settings</button>
              </div>
            </form>
          </section>
        </div>

        <div class="space-y-5">
          <section class="card p-5">
            <div class="flex items-start justify-between gap-3">
              <div>
                <h2 class="section-title">Current plan</h2>
                <p class="mt-0.5 text-xs text-muted">Managed by your platform administrator</p>
              </div>
              ${subMeta ? statusBadge(subMeta) : '<span class="badge-neutral">No plan</span>'}
            </div>
            <div class="mt-4 rounded-xl border border-line bg-surface2/60 p-4">
              <p class="text-base font-bold text-ink">${escapeHtml(plan?.name || 'No plan assigned')}</p>
              ${plan?.description ? `<p class="mt-1 text-xs text-muted">${escapeHtml(plan.description)}</p>` : ''}
              ${
                subscription
                  ? `<dl class="mt-3 space-y-1.5 text-xs">
                      <div class="flex justify-between gap-3"><dt class="text-muted">Status</dt><dd class="font-medium text-ink">${escapeHtml(subStateLabel(subscriptionState, subscription))}</dd></div>
                      ${
                        subscriptionState?.effectiveStatus === 'trial' && subscription.trialEndsAt
                          ? `<div class="flex justify-between gap-3"><dt class="text-muted">Trial ends</dt><dd class="font-medium text-ink">${escapeHtml(dateOnly(subscription.trialEndsAt))}</dd></div>`
                          : ''
                      }
                      ${
                        subscription.currentPeriodEnd
                          ? `<div class="flex justify-between gap-3"><dt class="text-muted">Current period ends</dt><dd class="font-medium text-ink">${escapeHtml(dateOnly(subscription.currentPeriodEnd))}</dd></div>`
                          : ''
                      }
                    </dl>`
                  : ''
              }
            </div>
            <div class="mt-4 space-y-3">
              ${usageRow('Branches', usage.branches, limits.branches)}
              ${usageRow('Staff seats', usage.staff, limits.staff)}
              ${usageRow('Products', usage.products, limits.products)}
            </div>
          </section>

          <section class="card p-5">
            <h2 class="section-title">Plan features</h2>
            <p class="mt-0.5 text-xs text-muted">What your subscription unlocks today</p>
            <ul class="mt-4 space-y-3">
              ${Object.entries(FEATURE_LABELS)
                .map(([key, meta]) => {
                  const enabled = Boolean(features[key]);
                  return `<li class="flex items-start gap-3">
                    <span class="mt-0.5 flex h-6 w-6 shrink-0 items-center justify-center rounded-lg ${enabled ? 'bg-primary-soft text-primary-strong' : 'bg-surface2 text-subtle'}">${ic(enabled ? 'Check' : 'Lock', 'h-3.5 w-3.5')}</span>
                    <div class="min-w-0">
                      <p class="text-sm font-medium ${enabled ? 'text-ink' : 'text-muted'}">${escapeHtml(meta.label)} ${enabled ? '' : '<span class="ml-1 text-[10px] font-bold uppercase tracking-wide text-subtle">Not included</span>'}</p>
                      <p class="mt-0.5 text-xs text-muted">${escapeHtml(meta.desc)}</p>
                    </div>
                  </li>`;
                })
                .join('')}
            </ul>
            <p class="mt-4 rounded-xl border border-line bg-surface2/60 px-3 py-2.5 text-[11px] leading-relaxed text-muted">Payments are cash-only in this version — card and mobile-money providers are not integrated.</p>
          </section>

          <section class="card p-5">
            <h2 class="section-title">Guest menu link</h2>
            <p class="mt-0.5 text-xs text-muted">Each table has its own QR code under Tables &amp; QR</p>
            <button type="button" class="btn-secondary btn-sm mt-3" id="st-copy-origin">${ic('Link', 'h-4 w-4')}Copy site address</button>
          </section>
        </div>
      </div>
    `;

    const form = root.querySelector('#settings-form');
    const saveBtn = root.querySelector('#st-save');
    const colorInput = root.querySelector('#st-color');
    const colorLabel = root.querySelector('#st-color-label');
    colorInput?.addEventListener('input', () => {
      colorLabel.textContent = colorInput.value;
    });
    root.querySelector('#set-refresh')?.addEventListener('click', () => load(true));
    root.querySelector('#st-reset')?.addEventListener('click', () => {
      render();
      toast('Changes discarded', 'info', { duration: 1600 });
    });
    root.querySelector('#st-copy-origin')?.addEventListener('click', () => copyToClipboard(window.location.origin, 'Site address copied'));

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
      const tz = String(values.timezone || '').trim();
      if (!tz) {
        toast('Timezone is required', 'warning');
        return;
      }
      const rawTax = String(values.taxPct ?? '').trim();
      let taxRateBps = 0;
      if (rawTax !== '') {
        if (!/^\d+([.,]\d{1,2})?$/.test(rawTax)) {
          toast('Tax rate must be a number like 0, 7.5 or 18', 'warning');
          return;
        }
        const pct = Number(rawTax.replace(',', '.'));
        if (pct > 50) {
          toast('Tax rate cannot exceed 50%', 'warning');
          return;
        }
        taxRateBps = Math.round(pct * 100);
      }
      const payload = {
        name: values.name,
        logoUrl: values.logoUrl || '',
        brandColor: colorInput.value,
        currency,
        timezone: tz,
        taxRateBps,
        receiptHeader: values.receiptHeader || '',
        receiptFooter: values.receiptFooter || '',
        printingEnabled: Boolean(values.printingEnabled),
        orderSettings: {
          requireCustomerName: Boolean(values.requireCustomerName),
          allowNotes: Boolean(values.allowNotes),
        },
      };
      setButtonLoading(saveBtn, true);
      try {
        await api.patch('/settings', payload);
        await syncSession();
        toast('Settings saved', 'success');
        refresh();
      } catch (err) {
        if (err?.code === 'INVALID_TIMEZONE') toast('Timezone must be a valid IANA name like Africa/Kigali or UTC', 'error', { duration: 5000 });
        else toast(errorMessage(err), 'error', { duration: 5000 });
        setButtonLoading(saveBtn, false);
      }
    });
  };

  async function load(showSpinner = false) {
    if (showSpinner) {
      state.loading = true;
      state.error = '';
      render();
    }
    try {
      const res = await api.get('/settings');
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

  return () => {
    state.destroyed = true;
    offs.forEach((off) => {
      try {
        off();
      } catch {
        // ignore
      }
    });
  };
}

function subStateLabel(subscriptionState, subscription) {
  if (subscriptionState?.reason) return subscriptionState.reason;
  const effective = subscriptionState?.effectiveStatus || subscription?.status || 'unknown';
  if (effective === 'trial') return 'Trial period';
  if (effective === 'active') return 'Active';
  if (effective === 'past_due') return 'Payment overdue';
  if (effective === 'cancelled') return 'Cancelled';
  if (effective === 'expired') return 'Expired';
  return effective;
}
