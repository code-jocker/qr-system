import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, relativeTime, ROLE_META } from '../../lib/format.js';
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
  copyToClipboard,
  formValues,
} from '../../components/ui.js';
import { branchName } from '../../lib/helpers.js';

const ROLES = [
  { key: 'manager', label: 'Manager', desc: 'Full access: menu, tables, staff, reports, settings and live boards.' },
  { key: 'waiter', label: 'Waiter', desc: 'Floor view, take orders at tables, serve and request bills.' },
  { key: 'kitchen', label: 'Kitchen', desc: 'Kitchen display: start, finish and cancel items.' },
  { key: 'cashier', label: 'Cashier', desc: 'POS: take cash payments and manage the cash drawer session.' },
];

const roleMeta = (role) => ROLE_META[role] || { label: role, cls: 'badge-neutral' };

export default function managerStaffPage({ root }) {
  const state = {
    staff: [],
    invitations: [],
    loaded: false,
    error: '',
    destroyed: false,
  };

  const render = () => {
    if (!state.loaded && !state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Staff', subtitle: 'Team accounts and pending invitations' })}
        <div class="card">${loadingBlock(5)}</div>
      `;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Staff', subtitle: 'Team accounts and pending invitations' })}
        <div class="card">${errorBlock(state.error, 'data-staff-retry')}</div>
      `;
      root.querySelector('[data-staff-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    const selfId = String(store.user?.id || '');
    const pending = state.invitations.filter((inv) => inv.effectiveStatus !== 'expired');
    const expired = state.invitations.filter((inv) => inv.effectiveStatus === 'expired');

    const branchList = (ids) => {
      if (!ids?.length) return '<span class="text-xs text-subtle">All branches</span>';
      return `<span class="flex flex-wrap gap-1">${ids.map((id) => `<span class="badge-neutral !px-2 !py-0 !text-[11px]">${escapeHtml(branchName(id))}</span>`).join('')}</span>`;
    };

    root.innerHTML = `
      ${pageHeader({
        title: 'Staff',
        subtitle: `${store.tenant?.name || 'Restaurant'} · ${state.staff.filter((s) => s.isActive).length} active account${state.staff.filter((s) => s.isActive).length === 1 ? '' : 's'}`,
        actions: `
          <button type="button" id="staff-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
          <button type="button" id="staff-invite" class="btn-primary btn-sm">${ic('UserPlus', 'h-4 w-4')}Invite staff</button>
        `,
      })}

      ${
        state.invitations.length
          ? `<section class="card mb-5 overflow-hidden">
              <div class="border-b border-line px-5 py-4">
                <h2 class="section-title">Pending invitations</h2>
                <p class="mt-0.5 text-xs text-muted">Invitations expire 24 hours after they are created. Share the invite link from the moment you create it.</p>
              </div>
              <ul class="divide-y divide-line">
                ${[...pending, ...expired]
                  .map((inv) => {
                    const meta = roleMeta(inv.role);
                    const isExpired = inv.effectiveStatus === 'expired';
                    return `<li class="flex flex-col gap-2.5 px-5 py-3.5 sm:flex-row sm:items-center sm:justify-between">
                      <div class="min-w-0">
                        <div class="flex flex-wrap items-center gap-2">
                          <p class="text-sm font-semibold text-ink">${escapeHtml(inv.name)}</p>
                          <span class="text-xs text-muted">${escapeHtml(inv.email)}</span>
                          <span class="${meta.cls} !px-2 !py-0 !text-[10px]">${escapeHtml(meta.label)}</span>
                          ${isExpired ? '<span class="badge-neutral !px-2 !py-0 !text-[10px]">Expired</span>' : ''}
                        </div>
                        <p class="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs text-muted">
                          ${branchList(inv.branches)}
                          <span>${isExpired ? `Expired ${escapeHtml(relativeTime(inv.expiresAt))}` : `Expires ${escapeHtml(relativeTime(inv.expiresAt))}`}</span>
                        </p>
                      </div>
                      ${
                        isExpired
                          ? `<button type="button" class="btn-ghost btn-sm self-start text-danger-strong sm:self-auto" data-invite-revoke="${escapeHtml(inv.id)}" data-invite-email="${escapeHtml(inv.email)}">${ic('Trash2', 'h-4 w-4')}Remove</button>`
                          : `<button type="button" class="btn-secondary btn-sm self-start sm:self-auto" data-invite-revoke="${escapeHtml(inv.id)}" data-invite-email="${escapeHtml(inv.email)}">${ic('Ban', 'h-4 w-4')}Revoke</button>`
                      }
                    </li>`;
                  })
                  .join('')}
              </ul>
            </section>`
          : ''
      }

      <section class="card overflow-hidden">
        <div class="flex flex-wrap items-center justify-between gap-3 border-b border-line px-5 py-4">
          <div>
            <h2 class="section-title">Team members</h2>
            <p class="mt-0.5 text-xs text-muted">Roles decide which screens and actions each person can use</p>
          </div>
        </div>
        ${
          !state.staff.length
            ? emptyState({
                icon: 'Users',
                title: 'No staff accounts yet',
                text: 'Invite your waiters, kitchen team and cashiers by email. They set their own password when accepting the invitation.',
                action: `<button type="button" class="btn-primary btn-sm" id="staff-invite-empty">${ic('UserPlus', 'h-4 w-4')}Invite staff</button>`,
              })
            : `<div class="overflow-x-auto">
                <table class="data-table">
                  <thead><tr><th>Member</th><th>Role</th><th>Branches</th><th>Status</th><th>Last login</th><th class="text-right"></th></tr></thead>
                  <tbody>
                    ${state.staff
                      .map((u) => {
                        const meta = roleMeta(u.role);
                        const isSelf = String(u.id) === selfId;
                        return `<tr>
                          <td>
                            <div class="flex items-center gap-3">
                              <span class="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface2 text-xs font-bold text-muted">${escapeHtml((u.name || u.email || '?').slice(0, 2).toUpperCase())}</span>
                              <div class="min-w-0">
                                <p class="truncate text-sm font-semibold text-ink">${escapeHtml(u.name || '—')} ${isSelf ? '<span class="ml-1 rounded bg-primary-soft px-1.5 py-0.5 text-[10px] font-semibold text-primary-strong">You</span>' : ''}</p>
                                <p class="truncate text-xs text-muted">${escapeHtml(u.email)}</p>
                              </div>
                            </div>
                          </td>
                          <td><span class="${meta.cls}">${escapeHtml(meta.label)}</span></td>
                          <td>${branchList(u.branches)}</td>
                          <td>${u.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Disabled</span>'}</td>
                          <td class="whitespace-nowrap text-xs text-muted">${u.lastLoginAt ? escapeHtml(relativeTime(u.lastLoginAt)) : 'Never'}</td>
                          <td class="text-right"><button type="button" class="btn-secondary btn-sm" data-staff-edit="${escapeHtml(u.id)}">${ic('Pencil', 'h-3.5 w-3.5')}Edit</button></td>
                        </tr>`;
                      })
                      .join('')}
                  </tbody>
                </table>
              </div>`
        }
      </section>
    `;

    root.querySelector('#staff-refresh')?.addEventListener('click', () => load(true));
    root.querySelectorAll('#staff-invite, #staff-invite-empty').forEach((btn) => btn.addEventListener('click', openInviteModal));
    root.querySelectorAll('[data-invite-revoke]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Revoke this invitation?',
          message: `The invite link sent to ${btn.dataset.inviteEmail} will stop working immediately.`,
          confirmLabel: 'Revoke invitation',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.post(`/staff/invitations/${btn.dataset.inviteRevoke}/revoke`);
          toast('Invitation revoked', 'success');
          load();
        } catch (err) {
          if (err?.code === 'INVITATION_NOT_FOUND') {
            toast('That invitation is no longer pending', 'warning');
            load();
            return;
          }
          toast(errorMessage(err), 'error');
        }
      }),
    );
    root.querySelectorAll('[data-staff-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const member = state.staff.find((u) => String(u.id) === btn.dataset.staffEdit);
        if (member) openStaffModal(member);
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
      const res = await api.get('/staff');
      if (state.destroyed) return;
      state.staff = res.staff || [];
      state.invitations = res.invitations || [];
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loaded = true;
    if (!state.destroyed) render();
  }

  const branchesField = (selected = []) => {
    const branches = store.branches || [];
    if (!branches.length) return '<p class="text-xs text-muted">No branches available.</p>';
    return `
      <div class="grid grid-cols-1 gap-2 sm:grid-cols-2">
        ${branches
          .map(
            (b) => `<label class="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2 text-sm text-ink">
              <input type="checkbox" name="branches" value="${escapeHtml(b.id)}" class="checkbox" ${selected.includes(String(b.id)) ? 'checked' : ''} />
              <span class="truncate">${escapeHtml(b.name)}</span>
            </label>`,
          )
          .join('')}
      </div>
    `;
  };

  const roleField = (current = 'waiter') => `
    <select id="sf-role" name="role" class="select">
      ${ROLES.map((r) => `<option value="${r.key}" ${current === r.key ? 'selected' : ''}>${escapeHtml(r.label)}</option>`).join('')}
    </select>
    <p class="hint" id="sf-role-hint">${escapeHtml(ROLES.find((r) => r.key === current)?.desc || '')}</p>
  `;

  const bindRoleHint = (el) => {
    const select = el.querySelector('#sf-role');
    const hint = el.querySelector('#sf-role-hint');
    if (!select || !hint) return;
    select.addEventListener('change', () => {
      hint.textContent = ROLES.find((r) => r.key === select.value)?.desc || '';
    });
  };

  const collectBranches = (el) => [...el.querySelectorAll('input[name="branches"]:checked')].map((input) => input.value);

  function openInviteModal() {
    openModal({
      title: 'Invite staff member',
      subtitle: 'They receive a one-time link to set their name and password (valid 24 hours)',
      size: 'lg',
      body: `
        <form id="invite-form" class="space-y-4" novalidate>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="if-name">Full name</label>
              <input id="if-name" name="name" class="input" maxlength="120" required placeholder="e.g. Alice Uwase" autofocus />
            </div>
            <div>
              <label class="label" for="if-email">Email</label>
              <input id="if-email" name="email" type="email" class="input" maxlength="200" required placeholder="name@restaurant.com" autocomplete="off" />
            </div>
          </div>
          <div>
            <label class="label" for="sf-role">Role</label>
            ${roleField('waiter')}
          </div>
          <div>
            <span class="label">Branches</span>
            ${branchesField([])}
            <p class="hint">Managers can access every active branch. Waiters, kitchen and cashier accounts need at least one branch.</p>
          </div>
        </form>
        <div id="invite-result" class="hidden space-y-4"></div>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close id="invite-cancel">Cancel</button>
        <button type="submit" form="invite-form" id="invite-send" class="btn-primary" data-loading-label="Sending invite…">Send invitation</button>
      `,
      onMount: ({ el }) => {
        bindRoleHint(el);
        const form = el.querySelector('#invite-form');
        const sendBtn = el.querySelector('#invite-send');
        const cancelBtn = el.querySelector('#invite-cancel');
        const result = el.querySelector('#invite-result');

        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Enter the staff member’s name', 'warning');
            return;
          }
          if (!values.email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(values.email)) {
            toast('Enter a valid email address', 'warning');
            return;
          }
          const branches = collectBranches(el);
          if (values.role !== 'manager' && branches.length === 0) {
            toast('Select at least one branch for this role', 'warning');
            return;
          }
          setButtonLoading(sendBtn, true);
          try {
            const res = await api.post('/staff/invitations', { name: values.name, email: values.email, role: values.role, branches });
            toast('Invitation created', 'success');
            load();
            form.classList.add('hidden');
            sendBtn.classList.add('hidden');
            cancelBtn.textContent = 'Done';
            result.classList.remove('hidden');
            result.innerHTML = `
              ${inlineAlert(`Invitation for <strong>${escapeHtml(res.invitation?.email || values.email)}</strong> created. Share this link — it expires in 24 hours and is shown only once.`, 'primary')}
              <div>
                <p class="label">Invite link</p>
                <div class="flex items-stretch gap-2">
                  <code class="code-block min-w-0 flex-1 !py-2.5 !text-[11px]" id="invite-url">${escapeHtml(res.inviteUrl)}</code>
                  <button type="button" class="btn-primary btn-sm shrink-0" id="invite-copy">${ic('Copy', 'h-4 w-4')}Copy</button>
                </div>
              </div>
              <p class="text-xs text-muted">The link is not emailed automatically — send it to them via WhatsApp, SMS or email. Opening it lets them set their name and password and sign in with the role you assigned.</p>
            `;
            result.querySelector('#invite-copy').addEventListener('click', () => copyToClipboard(res.inviteUrl, 'Invite link copied'));
          } catch (err) {
            toast(errorMessage(err), 'error', { duration: 5500 });
          } finally {
            setButtonLoading(sendBtn, false);
          }
        });
      },
    });
  }

  function openStaffModal(member) {
    const isSelf = String(member.id) === String(store.user?.id || '');
    openModal({
      title: `Edit ${member.name || member.email}`,
      subtitle: isSelf ? 'You are editing your own account' : member.email,
      size: 'lg',
      body: `
        <form id="staff-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="sf-name">Full name</label>
            <input id="sf-name" name="name" class="input" maxlength="120" required value="${escapeHtml(member.name || '')}" />
          </div>
          <div>
            <label class="label" for="sf-role">Role</label>
            ${roleField(member.role)}
            ${isSelf ? '<p class="hint text-warning-strong">You cannot change the role of your own account.</p>' : ''}
          </div>
          <div>
            <span class="label">Branches</span>
            ${branchesField((member.branches || []).map(String))}
            <p class="hint">Managers can access every active branch. Other roles need at least one branch.</p>
          </div>
          <label class="flex items-center gap-2.5 text-sm text-ink">
            <input type="checkbox" name="isActive" class="checkbox" ${member.isActive ? 'checked' : ''} ${isSelf ? 'disabled' : ''} />
            Account active (can sign in)
          </label>
          ${isSelf ? '<p class="hint text-warning-strong">You cannot disable your own account.</p>' : ''}
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="staff-form" id="staff-save" class="btn-primary" data-loading-label="Saving…">Save changes</button>
      `,
      onMount: ({ el, close }) => {
        bindRoleHint(el);
        if (isSelf) {
          const roleSelect = el.querySelector('#sf-role');
          if (roleSelect) roleSelect.disabled = true;
        }
        const form = el.querySelector('#staff-form');
        const saveBtn = el.querySelector('#staff-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          if (!values.name) {
            toast('Name is required', 'warning');
            return;
          }
          const branches = collectBranches(el);
          const payload = { name: values.name, branches };
          if (!isSelf) {
            payload.role = values.role;
            payload.isActive = Boolean(values.isActive);
          }
          if ((isSelf ? member.role : values.role) !== 'manager' && branches.length === 0) {
            toast('Select at least one branch for this role', 'warning');
            return;
          }
          setButtonLoading(saveBtn, true);
          try {
            await api.patch(`/staff/${member.id}`, payload);
            toast('Staff member updated', 'success');
            close();
            load();
          } catch (err) {
            toast(errorMessage(err), 'error', { duration: 5000 });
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
