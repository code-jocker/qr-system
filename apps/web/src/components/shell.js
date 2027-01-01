import { ic, logoSvg } from '../lib/icons.js';
import { store, getTheme, toggleTheme } from '../lib/store.js';
import { escapeHtml, initials, ROLE_META, SUB_STATUS_META, homeForRole } from '../lib/format.js';
import { disconnectSocket, onConnectionState } from '../lib/socket.js';
import { toast } from './ui.js';

function navFor(kind, role) {
  if (kind === 'platform') {
    return [
      {
        label: 'Platform',
        items: [
          { label: 'Overview', href: '/admin', icon: 'LayoutDashboard', exact: true, section: 'overview' },
          { label: 'Restaurants', href: '/admin/tenants', icon: 'Store', section: 'tenants' },
          { label: 'Branches', href: '/admin/branches', icon: 'Building2', section: 'branches' },
          { label: 'Users', href: '/admin/users', icon: 'Users', section: 'users' },
          { label: 'Plans & billing', href: '/admin/plans', icon: 'CreditCard', section: 'plans' },
          { label: 'Audit logs', href: '/admin/audit', icon: 'ScrollText', section: 'audit' },
        ],
      },
    ];
  }
  if (role === 'manager') {
    return [
      {
        label: 'Operations',
        items: [
          { label: 'Overview', href: '/manager', icon: 'LayoutDashboard', exact: true, section: 'overview' },
          { label: 'Orders', href: '/manager/orders', icon: 'ClipboardList', section: 'orders' },
          { label: 'Payments & cash', href: '/manager/payments', icon: 'Wallet', section: 'payments' },
          { label: 'Reports', href: '/manager/reports', icon: 'BarChart3', section: 'reports', feature: 'reports' },
          { label: 'Printing', href: '/manager/printing', icon: 'Printer', section: 'printing', feature: 'printing' },
        ],
      },
      {
        label: 'Restaurant',
        items: [
          { label: 'Menu', href: '/manager/menu', icon: 'UtensilsCrossed', section: 'menu' },
          { label: 'Tables & QR', href: '/manager/tables', icon: 'QrCode', section: 'tables' },
          { label: 'Staff', href: '/manager/staff', icon: 'Users', section: 'staff' },
          { label: 'Branches', href: '/manager/branches', icon: 'Building2', section: 'branches', feature: 'multiBranch' },
          { label: 'Settings', href: '/manager/settings', icon: 'Settings', section: 'settings' },
          { label: 'Audit logs', href: '/manager/audit', icon: 'ScrollText', section: 'audit', feature: 'auditLogs' },
        ],
      },
      {
        label: 'Live views',
        items: [
          { label: 'Waiter floor', href: '/waiter', icon: 'LayoutGrid', section: '__waiter' },
          { label: 'Kitchen display', href: '/kitchen', icon: 'ChefHat', section: '__kitchen' },
          { label: 'Cashier POS', href: '/cashier', icon: 'CreditCard', section: '__cashier' },
        ],
      },
    ];
  }
  if (role === 'waiter') {
    return [{ label: 'Service', items: [{ label: 'Floor & orders', href: '/waiter', icon: 'LayoutGrid', exact: true, section: 'waiter' }] }];
  }
  if (role === 'kitchen') {
    return [{ label: 'Kitchen', items: [{ label: 'Kitchen display', href: '/kitchen', icon: 'ChefHat', exact: true, section: 'kitchen' }] }];
  }
  if (role === 'cashier') {
    return [{ label: 'Cashier', items: [{ label: 'POS & cash', href: '/cashier', icon: 'CreditCard', exact: true, section: 'cashier' }] }];
  }
  return [];
}

function isActive(item, path) {
  if (item.exact) return path === item.href;
  return path === item.href || path.startsWith(`${item.href}/`);
}

function blockScreenHtml() {
  const user = store.user;
  const reason = store.blockedReason || 'Your restaurant subscription is not active.';
  return `<div class="flex min-h-screen items-center justify-center bg-bg bg-grid px-4 py-10">
    <div class="w-full max-w-md animate-slide-up">
      <div class="mb-6 flex items-center justify-center gap-2.5">${logoSvg(36)}<span class="text-lg font-extrabold tracking-tight text-ink">RESTROFLOW</span></div>
      <div class="card card-pad text-center">
        <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-warning-soft text-warning-strong">${ic('Shield', 'h-7 w-7')}</div>
        <h1 class="text-lg font-bold text-ink">Restaurant access is paused</h1>
        <p class="mt-2 text-sm leading-relaxed text-muted">${escapeHtml(reason)}. Ask your platform administrator to reactivate the subscription, or sign in with another account.</p>
        ${store.tenant ? `<div class="mt-4 rounded-xl border border-line bg-surface2 px-4 py-3 text-left text-sm">
          <p class="font-semibold text-ink">${escapeHtml(store.tenant.name)}</p>
          <p class="mt-0.5 text-xs text-muted">${escapeHtml(user?.email || '')}</p>
        </div>` : ''}
        <button type="button" id="blocked-signout" class="btn-secondary mt-5 w-full">${ic('LogOut', 'h-4 w-4')}Sign out</button>
      </div>
    </div>
  </div>`;
}

export function mountShell(appRoot, { kind, path, navigate, refresh }) {
  const role = store.user?.role || '';
  const isPlatform = kind === 'platform';
  const collapsed = localStorage.getItem('rf_sidebar') === '1';
  const sections = navFor(kind, role);
  const user = store.user || {};
  const roleMeta = ROLE_META[role] || { label: role, cls: 'badge-neutral' };
  const branch = store.branch();
  const activeBranchId = branch?.id || '';

  if (!isPlatform && store.blocked) {
    appRoot.innerHTML = blockScreenHtml();
    const btn = appRoot.querySelector('#blocked-signout');
    const signout = () => {
      store.clear();
      disconnectSocket();
      navigate('/login');
    };
    btn?.addEventListener('click', signout);
    return { contentEl: document.createElement('div'), cleanup: () => {}, blocked: true };
  }

  const navHtml = sections
    .map(
      (section) => `
      <div class="px-3 ${collapsed ? 'lg:px-2' : ''}">
        <p class="sidebar-section mb-1.5 mt-5 px-3 text-[10px] font-bold uppercase tracking-[0.12em] text-subtle ${collapsed ? 'lg:hidden' : ''}">${escapeHtml(section.label)}</p>
        <div class="space-y-1">
          ${section.items
            .map((item) => {
              const active = isActive(item, path);
              const locked = item.feature && !store.canFeature(item.feature);
              return `<a href="${item.href}" title="${escapeHtml(item.label)}" class="nav-item ${active ? 'active' : ''} ${collapsed ? 'lg:justify-center lg:px-2' : ''}" ${active ? 'aria-current="page"' : ''}>
                ${ic(item.icon, 'h-[18px] w-[18px]')}
                <span class="sidebar-label truncate ${collapsed ? 'lg:hidden' : ''}">${escapeHtml(item.label)}</span>
                ${locked ? `<span class="sidebar-label ml-auto rounded-md bg-surface2 px-1.5 py-0.5 text-[10px] font-semibold text-muted ${collapsed ? 'lg:hidden' : ''}">PRO</span>` : ''}
              </a>`;
            })
            .join('')}
        </div>
      </div>
    `,
    )
    .join('');

  const sub = store.subscription;
  const subMeta = sub ? SUB_STATUS_META[sub.effectiveStatus || sub.status] || { label: sub.status, cls: 'badge-neutral' } : null;
  const planName = sub?.plan?.name || (isPlatform ? 'Platform Console' : 'No plan');

  const branchSelector = isPlatform
    ? `<div class="hidden items-center gap-2 rounded-xl border border-line bg-surface2 px-3 py-1.5 text-xs font-medium text-muted sm:flex">${ic('ShieldCheck', 'h-4 w-4 text-primary-strong')}Platform administration</div>`
    : store.branches.length
      ? `<label class="relative flex items-center">
          <span class="pointer-events-none absolute left-2.5 text-muted">${ic('Building2', 'h-4 w-4')}</span>
          <select id="shell-branch" class="select input-sm max-w-[190px] pl-8 pr-8 font-medium" aria-label="Active branch">
            ${store.branches
              .map((b) => `<option value="${escapeHtml(b.id)}" ${String(b.id) === String(activeBranchId) ? 'selected' : ''} ${!b.isActive ? 'disabled' : ''}>${escapeHtml(b.name)}${!b.isActive ? ' (disabled)' : ''}</option>`)
              .join('')}
          </select>
        </label>`
      : '';

  appRoot.innerHTML = `
    <div class="min-h-screen bg-bg">
      <div id="shell-backdrop" class="fixed inset-0 z-30 hidden bg-slate-950/50 backdrop-blur-[1px] lg:hidden"></div>
      <aside id="shell-sidebar" class="fixed inset-y-0 left-0 z-40 flex w-[264px] -translate-x-full flex-col border-r border-line bg-surface transition-all duration-200 lg:translate-x-0 ${collapsed ? 'lg:w-[76px]' : 'lg:w-[264px]'}" aria-label="Sidebar">
        <div class="flex h-16 shrink-0 items-center gap-2.5 border-b border-line px-4 ${collapsed ? 'lg:justify-center lg:px-2' : ''}">
          <a href="${isPlatform ? '/admin' : homeForRole(role)}" class="flex min-w-0 items-center gap-2.5" aria-label="RESTROFLOW home">
            ${logoSvg(32)}
            <span class="sidebar-label min-w-0 ${collapsed ? 'lg:hidden' : ''}">
              <span class="block text-[15px] font-extrabold leading-tight tracking-tight text-ink">RESTROFLOW</span>
              <span class="block truncate text-[11px] font-medium text-muted">${escapeHtml(isPlatform ? 'Platform Console' : store.tenant?.name || 'Restaurant')}</span>
            </span>
          </a>
          <button type="button" id="shell-mobile-close" class="btn-icon-sm btn-ghost ml-auto lg:hidden" aria-label="Close menu">${ic('X', 'h-5 w-5')}</button>
        </div>
        <nav class="flex-1 overflow-y-auto pb-4">${navHtml}</nav>
        <div class="border-t border-line p-3 ${collapsed ? 'lg:px-2' : ''}">
          ${
            isPlatform
              ? `<div class="hidden items-center gap-2 rounded-xl bg-surface2 px-3 py-2.5 text-xs text-muted ${collapsed ? 'lg:hidden' : ''}">${ic('Server', 'h-3.5 w-3.5')}<span>RESTROFLOW Cloud · SaaS control plane</span></div>`
              : `<div class="rounded-xl border border-line bg-surface2/70 px-3 py-2.5 ${collapsed ? 'lg:hidden' : ''}">
                  <div class="flex items-center justify-between gap-2">
                    <span class="truncate text-xs font-semibold text-ink">${escapeHtml(planName)}</span>
                    ${subMeta ? `<span class="${subMeta.cls} !px-2 !py-0 !text-[10px]">${escapeHtml(subMeta.label)}</span>` : ''}
                  </div>
                  <p class="mt-1 truncate text-[11px] text-muted">${sub?.currentPeriodEnd && sub.effectiveStatus === 'active' ? `Renews ${new Date(sub.currentPeriodEnd).toLocaleDateString()}` : sub?.effectiveStatus === 'trial' ? 'Trial period' : 'Subscription status'}</p>
                </div>`
          }
          <button type="button" id="shell-collapse" class="btn-ghost btn-sm mt-2 hidden w-full justify-center lg:flex" title="${collapsed ? 'Expand sidebar' : 'Collapse sidebar'}" aria-label="${collapsed ? 'Expand sidebar' : 'Collapse sidebar'}">
            ${ic(collapsed ? 'PanelLeftOpen' : 'PanelLeftClose', 'h-4 w-4')}
          </button>
        </div>
      </aside>

      <div id="shell-main" class="flex min-h-screen min-w-0 flex-col transition-all duration-200 ${collapsed ? 'lg:pl-[76px]' : 'lg:pl-[264px]'}">
        <header class="sticky top-0 z-20 flex h-16 shrink-0 items-center gap-2 border-b border-line bg-surface/85 px-3 backdrop-blur-md sm:gap-3 sm:px-5 lg:px-7">
          <button type="button" id="shell-mobile-open" class="btn-icon btn-ghost -ml-1 lg:hidden" aria-label="Open menu">${ic('Menu', 'h-5 w-5')}</button>
          ${branchSelector}
          <div class="ml-auto flex items-center gap-1 sm:gap-1.5">
            <span id="shell-conn" class="mr-1 hidden items-center gap-1.5 rounded-full border border-line bg-surface2 px-2.5 py-1 text-[11px] font-medium text-muted sm:inline-flex" title="Realtime connection">
              <span id="shell-conn-dot" class="h-1.5 w-1.5 rounded-full bg-subtle"></span><span id="shell-conn-label">Connecting…</span>
            </span>
            <button type="button" id="shell-theme" class="btn-icon btn-ghost" aria-label="Toggle dark mode" title="Toggle theme">
              ${ic(getTheme() === 'dark' ? 'Sun' : 'Moon', 'h-[18px] w-[18px]')}
            </button>
            <div class="relative">
              <button type="button" id="shell-user-btn" class="flex items-center gap-2 rounded-xl px-1.5 py-1 transition hover:bg-surface2" aria-haspopup="menu" aria-expanded="false">
                <span class="avatar h-8 w-8 text-xs">${escapeHtml(initials(user.name))}</span>
                <span class="hidden min-w-0 text-left sm:block">
                  <span class="block max-w-[130px] truncate text-sm font-semibold leading-tight text-ink">${escapeHtml(user.name || 'Account')}</span>
                  <span class="block text-[11px] font-medium leading-tight text-muted">${escapeHtml(roleMeta.label)}</span>
                </span>
                ${ic('ChevronDown', 'hidden h-4 w-4 text-muted sm:block')}
              </button>
              <div id="shell-user-menu" class="absolute right-0 top-[calc(100%+8px)] z-30 hidden w-64 origin-top-right animate-scale-in rounded-xl border border-line bg-surface p-1.5 shadow-lift" role="menu">
                <div class="px-3 py-2.5">
                  <p class="truncate text-sm font-semibold text-ink">${escapeHtml(user.name || '')}</p>
                  <p class="truncate text-xs text-muted">${escapeHtml(user.email || '')}</p>
                  <div class="mt-2 flex items-center gap-1.5">
                    <span class="${roleMeta.cls}">${escapeHtml(roleMeta.label)}</span>
                    ${!isPlatform && store.tenant ? `<span class="badge-neutral max-w-[130px] truncate">${escapeHtml(store.tenant.name)}</span>` : ''}
                  </div>
                </div>
                <div class="my-1 h-px bg-line"></div>
                ${
                  role === 'manager' || isPlatform
                    ? `<a href="${isPlatform ? '/admin' : '/manager/settings'}" class="menu-item-row" role="menuitem">${ic('Settings', 'h-4 w-4 text-muted')}Settings</a>`
                    : ''
                }
                <button type="button" id="shell-logout" class="menu-item-row w-full text-danger-strong" role="menuitem">${ic('LogOut', 'h-4 w-4')}Sign out</button>
              </div>
            </div>
          </div>
        </header>
        <main id="page-content" class="mx-auto w-full max-w-[1600px] flex-1 px-4 py-5 sm:px-6 sm:py-7 lg:px-8"></main>
      </div>
    </div>
  `;

  const sidebar = appRoot.querySelector('#shell-sidebar');
  const backdrop = appRoot.querySelector('#shell-backdrop');
  const main = appRoot.querySelector('#shell-main');
  const userBtn = appRoot.querySelector('#shell-user-btn');
  const userMenu = appRoot.querySelector('#shell-user-menu');
  const pageContent = appRoot.querySelector('#page-content');
  const cleanups = [];

  const openMobile = () => {
    sidebar.classList.remove('-translate-x-full');
    backdrop.classList.remove('hidden');
    document.documentElement.style.overflow = 'hidden';
  };
  const closeMobile = () => {
    sidebar.classList.add('-translate-x-full');
    backdrop.classList.add('hidden');
    document.documentElement.style.overflow = '';
  };
  appRoot.querySelector('#shell-mobile-open')?.addEventListener('click', openMobile);
  appRoot.querySelector('#shell-mobile-close')?.addEventListener('click', closeMobile);
  backdrop.addEventListener('click', closeMobile);

  sidebar.querySelectorAll('a.nav-item').forEach((link) => link.addEventListener('click', () => closeMobile()));

  appRoot.querySelector('#shell-collapse')?.addEventListener('click', () => {
    const next = localStorage.getItem('rf_sidebar') !== '1';
    localStorage.setItem('rf_sidebar', next ? '1' : '0');
    refresh();
  });

  appRoot.querySelector('#shell-branch')?.addEventListener('change', (event) => {
    store.setBranch(event.target.value);
    toast(`Switched to ${store.branch()?.name || 'branch'}`, 'info', { duration: 1800 });
    refresh();
  });

  appRoot.querySelector('#shell-theme')?.addEventListener('click', (event) => {
    const theme = toggleTheme();
    const btn = event.currentTarget;
    btn.innerHTML = ic(theme === 'dark' ? 'Sun' : 'Moon', 'h-[18px] w-[18px]');
  });

  const closeUserMenu = () => {
    userMenu.classList.add('hidden');
    userBtn.setAttribute('aria-expanded', 'false');
  };
  userBtn?.addEventListener('click', (event) => {
    event.stopPropagation();
    const open = userMenu.classList.toggle('hidden');
    userBtn.setAttribute('aria-expanded', String(!open));
  });
  const onDocClick = (event) => {
    if (!userMenu.contains(event.target) && event.target !== userBtn) closeUserMenu();
  };
  document.addEventListener('click', onDocClick);
  cleanups.push(() => document.removeEventListener('click', onDocClick));

  const signOut = () => {
    store.clear();
    disconnectSocket();
    navigate('/login');
  };
  appRoot.querySelector('#shell-logout')?.addEventListener('click', signOut);

  const offConn = onConnectionState((connected) => {
    const dot = appRoot.querySelector('#shell-conn-dot');
    const label = appRoot.querySelector('#shell-conn-label');
    const wrap = appRoot.querySelector('#shell-conn');
    if (!dot || !label || !wrap) return;
    dot.className = `h-1.5 w-1.5 rounded-full ${connected ? 'bg-primary' : 'animate-pulse bg-warning'}`;
    label.textContent = connected ? 'Live' : 'Reconnecting';
    wrap.title = connected ? 'Realtime connection active' : 'Realtime connection lost — retrying';
  });
  cleanups.push(offConn);

  const cleanup = () => {
    cleanups.forEach((fn) => {
      try {
        fn();
      } catch {
        // ignore
      }
    });
    document.documentElement.style.overflow = '';
  };

  return {
    contentEl: pageContent,
    cleanup,
    blocked: false,
  };
}
