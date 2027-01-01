import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { homeForRole, escapeHtml } from '../../lib/format.js';
import { ic, logoSvg } from '../../lib/icons.js';
import { toast, setButtonLoading, inlineAlert } from '../../components/ui.js';

const FEATURES = [
  { icon: 'QrCode', title: 'QR table ordering', text: 'Guests scan, browse your menu and order in seconds — no app needed.' },
  { icon: 'ChefHat', title: 'Kitchen display', text: 'Tickets reach the kitchen instantly with station routing and timers.' },
  { icon: 'Receipt', title: 'Cashier & management', text: 'One cash drawer, live sales, staff roles and branch control.' },
];

export default function loginPage({ root, query, navigate }) {
  let mode = query.mode === 'platform' ? 'platform' : 'staff';

  const render = () => {
    const isPlatform = mode === 'platform';
    root.innerHTML = `
      <div class="flex min-h-screen bg-bg">
        <section class="relative hidden w-[46%] max-w-[640px] flex-col justify-between overflow-hidden bg-[#0B1120] p-10 text-white lg:flex xl:p-14">
          <div class="pointer-events-none absolute -right-24 -top-24 h-96 w-96 rounded-full bg-primary/20 blur-3xl"></div>
          <div class="pointer-events-none absolute -bottom-32 -left-16 h-96 w-96 rounded-full bg-[#F59E0B]/10 blur-3xl"></div>
          <div class="pointer-events-none absolute inset-0 opacity-[0.07]" style="background-image: radial-gradient(#fff 1px, transparent 1px); background-size: 24px 24px;"></div>
          <div class="relative flex items-center gap-3">
            <span class="flex h-10 w-10 items-center justify-center rounded-2xl bg-white/10 ring-1 ring-white/15">${logoSvg(28, false)}</span>
            <span class="text-lg font-extrabold tracking-tight">RESTROFLOW</span>
          </div>
          <div class="relative max-w-md">
            <p class="mb-4 inline-flex items-center gap-2 rounded-full border border-white/15 bg-white/5 px-3 py-1 text-xs font-semibold text-emerald-300">
              ${ic('Sparkles', 'h-3.5 w-3.5')}Restaurant OS · QR ordering · Kitchen · POS
            </p>
            <h1 class="text-balance font-sans text-4xl font-extrabold leading-[1.12] tracking-tight xl:text-[44px]">Run every table, ticket and payment from one calm place.</h1>
            <p class="mt-4 text-[15px] leading-relaxed text-slate-300">RESTROFLOW connects your guests, waiters, kitchen and cashier in real time — so service feels effortless even on the busiest nights.</p>
            <ul class="mt-8 space-y-4">
              ${FEATURES.map(
                (f) => `<li class="flex gap-3.5">
                  <span class="mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/10 text-emerald-300 ring-1 ring-white/10">${ic(f.icon, 'h-[18px] w-[18px]')}</span>
                  <span>
                    <span class="block text-sm font-semibold text-white">${f.title}</span>
                    <span class="mt-0.5 block text-sm leading-relaxed text-slate-400">${f.text}</span>
                  </span>
                </li>`,
              ).join('')}
            </ul>
          </div>
          <p class="relative text-xs text-slate-500">© ${new Date().getFullYear()} RESTROFLOW · Multi-tenant restaurant platform</p>
        </section>

        <section class="flex flex-1 items-center justify-center px-4 py-10 sm:px-8">
          <div class="w-full max-w-[420px] animate-slide-up">
            <div class="mb-8 flex items-center gap-3 lg:hidden">
              ${logoSvg(36)}
              <span class="text-lg font-extrabold tracking-tight text-ink">RESTROFLOW</span>
            </div>

            <div class="mb-6">
              <h2 class="text-[26px] font-bold tracking-tight text-ink">${isPlatform ? 'Platform sign in' : 'Welcome back'}</h2>
              <p class="mt-1.5 text-sm text-muted">${isPlatform ? 'Sign in to manage restaurants, plans and subscriptions.' : 'Sign in to your restaurant workspace to continue service.'}</p>
            </div>

            <div class="segmented mb-6 grid w-full grid-cols-2">
              <button type="button" data-mode="staff" class="segment justify-center ${!isPlatform ? 'active' : ''}">${ic('Store', 'h-3.5 w-3.5')}Restaurant staff</button>
              <button type="button" data-mode="platform" class="segment justify-center ${isPlatform ? 'active' : ''}">${ic('ShieldCheck', 'h-3.5 w-3.5')}Platform admin</button>
            </div>

            <div id="login-alert" class="mb-4 hidden"></div>

            <form id="login-form" novalidate class="space-y-4">
              <div>
                <label class="label" for="login-email">Email address</label>
                <div class="relative">
                  <span class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle">${ic('Mail', 'h-4 w-4')}</span>
                  <input id="login-email" name="email" type="email" autocomplete="username" required class="input pl-10" placeholder="${isPlatform ? 'admin@restroflow.local' : 'you@restaurant.com'}" />
                </div>
              </div>
              <div>
                <label class="label" for="login-password">Password</label>
                <div class="relative">
                  <span class="pointer-events-none absolute left-3.5 top-1/2 -translate-y-1/2 text-subtle">${ic('Lock', 'h-4 w-4')}</span>
                  <input id="login-password" name="password" type="password" autocomplete="current-password" required class="input px-10" placeholder="Enter your password" />
                  <button type="button" id="toggle-password" class="absolute right-2 top-1/2 -translate-y-1/2 rounded-lg p-1.5 text-muted transition hover:bg-surface2 hover:text-ink" aria-label="Show password">${ic('Eye', 'h-4 w-4')}</button>
                </div>
              </div>
              ${
                !isPlatform
                  ? `<div id="slug-wrap" class="${query.tenant ? '' : 'hidden'}">
                      <label class="label" for="login-slug">Restaurant slug <span class="font-normal text-muted">(only if your email is used by several restaurants)</span></label>
                      <input id="login-slug" name="tenantSlug" type="text" autocomplete="organization" class="input" placeholder="e.g. demo-bistro" value="${escapeHtml(query.tenant || '')}" />
                    </div>
                    <div id="slug-toggle-wrap" class="${query.tenant ? 'hidden' : ''}">
                      <button type="button" id="slug-toggle" class="text-xs font-medium text-muted underline-offset-2 hover:text-ink hover:underline">Signing into more than one restaurant? Add restaurant slug</button>
                    </div>`
                  : ''
              }
              <button type="submit" id="login-submit" class="btn-primary btn-lg w-full !mt-6">${isPlatform ? 'Sign in to platform' : 'Sign in'}${ic('ArrowRight', 'h-4 w-4')}</button>
            </form>

            ${
              isPlatform
                ? `<p class="mt-6 text-center text-xs leading-relaxed text-muted">Platform access is for RESTROFLOW administrators only. Restaurant staff should use the <button type="button" id="switch-staff" class="link">staff sign in</button>.</p>`
                : `<div class="mt-6 rounded-xl border border-line bg-surface2/60 px-4 py-3 text-xs leading-relaxed text-muted">
                    <span class="font-semibold text-ink">Dining at a table?</span> Scan the QR code on your table to open the menu and order — no sign in needed.
                  </div>
                  <p class="mt-4 text-center text-xs text-muted">Restaurant staff accounts are created by your manager through an invitation link.</p>`
            }
          </div>
        </section>
      </div>
    `;

    root.querySelectorAll('[data-mode]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = btn.dataset.mode;
        if (next === mode) return;
        mode = next;
        render();
      }),
    );
    root.querySelector('#switch-staff')?.addEventListener('click', () => {
      mode = 'staff';
      render();
    });

    const form = root.querySelector('#login-form');
    const alertBox = root.querySelector('#login-alert');
    const submit = root.querySelector('#login-submit');
    const emailInput = root.querySelector('#login-email');
    const passwordInput = root.querySelector('#login-password');
    const slugWrap = root.querySelector('#slug-wrap');
    const slugInput = root.querySelector('#login-slug');

    root.querySelector('#slug-toggle')?.addEventListener('click', () => {
      slugWrap.classList.remove('hidden');
      root.querySelector('#slug-toggle-wrap')?.classList.add('hidden');
      slugInput?.focus();
    });

    root.querySelector('#toggle-password')?.addEventListener('click', (event) => {
      const showing = passwordInput.type === 'text';
      passwordInput.type = showing ? 'password' : 'text';
      event.currentTarget.innerHTML = ic(showing ? 'Eye' : 'EyeOff', 'h-4 w-4');
      event.currentTarget.setAttribute('aria-label', showing ? 'Show password' : 'Hide password');
    });

    const showAlert = (message, type = 'danger') => {
      alertBox.classList.remove('hidden');
      alertBox.innerHTML = inlineAlert(escapeHtml(message), type);
    };

    form.addEventListener('submit', async (event) => {
      event.preventDefault();
      alertBox.classList.add('hidden');
      const email = emailInput.value.trim();
      const password = passwordInput.value;
      if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
        showAlert('Enter a valid email address.');
        emailInput.focus();
        return;
      }
      if (!password) {
        showAlert('Enter your password.');
        passwordInput.focus();
        return;
      }
      submit.dataset.loadingLabel = 'Signing in…';
      setButtonLoading(submit, true);
      try {
        if (isPlatform) {
          const res = await api.post('/auth/platform/login', { email, password }, { auth: false });
          store.setSession({ token: res.token, user: res.user, scope: 'platform' });
          toast('Signed in to the platform console', 'success');
          navigate('/admin');
        } else {
          const payload = { email, password };
          const slug = slugInput?.value.trim().toLowerCase();
          if (slug) payload.tenantSlug = slug;
          const res = await api.post('/auth/login', payload, { auth: false });
          store.setSession({ ...res, scope: 'staff' });
          toast(`Welcome back, ${res.user.name.split(' ')[0]}`, 'success');
          const next = query.next && query.next.startsWith('/') && !query.next.startsWith('//') ? query.next : homeForRole(res.user.role);
          navigate(next);
        }
      } catch (err) {
        setButtonLoading(submit, false);
        if (err?.code === 'TENANT_REQUIRED') {
          if (slugWrap) slugWrap.classList.remove('hidden');
          root.querySelector('#slug-toggle-wrap')?.classList.add('hidden');
          showAlert(err.message);
          slugInput?.focus();
          return;
        }
        showAlert(errorMessage(err));
        passwordInput.select?.();
      }
    });

    (emailInput.value ? passwordInput : emailInput).focus({ preventScroll: true });
  };

  render();
  return () => {};
}
