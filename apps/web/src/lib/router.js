import { store } from './store.js';
import { homeForRole, escapeHtml } from './format.js';
import { ic } from './icons.js';
import { closeAllOverlays } from '../components/ui.js';
import { mountShell } from '../components/shell.js';

let routes = [];
let currentCleanup = null;
let currentShellCleanup = null;
let renderSeq = 0;
let started = false;

export function defineRoutes(list) {
  routes = list.map((route) => {
    const keys = [];
    const pattern = route.path
      .split('/')
      .map((segment) => {
        if (segment.startsWith(':')) {
          keys.push(segment.slice(1));
          return '([^/]+)';
        }
        return segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      })
      .join('/');
    return { ...route, regex: new RegExp(`^${pattern}/?$`), keys };
  });
}

export function matchRoute(pathname) {
  const clean = pathname.replace(/\/+$/, '') || '/';
  for (const route of routes) {
    const match = clean.match(route.regex);
    if (!match) continue;
    const params = {};
    route.keys.forEach((key, index) => {
      params[key] = decodeURIComponent(match[index + 1]);
    });
    return { route, params };
  }
  return null;
}

function parseQuery(search) {
  const query = {};
  new URLSearchParams(search).forEach((value, key) => {
    query[key] = value;
  });
  return query;
}

function renderError(root, message) {
  root.innerHTML = `<div class="card card-pad">
    <div class="empty-state !py-10">
      <div class="empty-icon text-danger-strong">${ic('AlertCircle', 'h-6 w-6')}</div>
      <h3 class="text-sm font-semibold text-ink">Something went wrong</h3>
      <p class="mt-1 max-w-md text-sm text-muted">${escapeHtml(message)}</p>
      <button type="button" class="btn-secondary btn-sm mt-4" id="route-retry">${ic('RefreshCw', 'h-3.5 w-3.5')}Reload page</button>
    </div>
  </div>`;
  root.querySelector('#route-retry')?.addEventListener('click', () => window.location.reload());
}

export async function navigate(to, { replace = false } = {}) {
  const url = new URL(to, window.location.origin);
  const target = `${url.pathname}${url.search}${url.hash}`;
  if (replace) history.replaceState({}, '', target);
  else history.pushState({}, '', target);
  await render({ scroll: true });
}

export async function refresh() {
  await render({ scroll: false });
}

export async function render({ scroll = true } = {}) {
  const seq = ++renderSeq;
  const path = window.location.pathname;
  const query = parseQuery(window.location.search);
  const matched = matchRoute(path);

  if (!matched) {
    const fallback = store.isAuthenticated() ? homeForRole(store.user.role) : '/login';
    history.replaceState({}, '', fallback);
    return render({ scroll });
  }

  let { route, params } = matched;

  if (route.redirect) {
    const target = route.redirect();
    if (target && target !== `${path}${window.location.search}`) {
      history.replaceState({}, '', target);
      return render({ scroll });
    }
  }

  const user = store.user;
  const authed = store.isAuthenticated();

  if (route.guestOnly && authed) {
    history.replaceState({}, '', homeForRole(user.role));
    return render({ scroll });
  }

  if (route.auth !== false && !authed) {
    const next = encodeURIComponent(`${path}${window.location.search}`);
    history.replaceState({}, '', `/login?next=${next}`);
    return render({ scroll });
  }

  if (route.roles && (!user || !route.roles.includes(user.role))) {
    const target = authed ? homeForRole(user.role) : '/login';
    if (target !== path) {
      history.replaceState({}, '', target);
      return render({ scroll });
    }
  }

  if (route.layout === 'platform' && !store.isPlatform()) {
    history.replaceState({}, '', '/login');
    return render({ scroll });
  }

  if (route.layout === 'app' && store.isPlatform()) {
    history.replaceState({}, '', '/admin');
    return render({ scroll });
  }

  // Tear down previous page
  try {
    if (typeof currentCleanup === 'function') currentCleanup();
  } catch (err) {
    console.error('[router] cleanup failed', err);
  }
  currentCleanup = null;
  try {
    if (typeof currentShellCleanup === 'function') currentShellCleanup();
  } catch (err) {
    console.error('[router] shell cleanup failed', err);
  }
  currentShellCleanup = null;
  closeAllOverlays();

  const appRoot = document.getElementById('app');
  document.title = route.title ? `${route.title} · RESTROFLOW` : 'RESTROFLOW';
  if (scroll) window.scrollTo({ top: 0, left: 0, behavior: 'instant' in window ? 'instant' : 'auto' });

  const ctx = {
    root: appRoot,
    params: { ...params },
    query,
    path,
    navigate,
    refresh,
    route,
  };

  let shell = null;
  if (route.layout === 'app' || route.layout === 'platform') {
    shell = mountShell(appRoot, { kind: route.layout, path, navigate, refresh });
    currentShellCleanup = shell.cleanup;
    if (shell.blocked) return;
    ctx.root = shell.contentEl;
  } else {
    appRoot.innerHTML = '';
    appRoot.className = '';
    ctx.root = appRoot;
  }

  try {
    const cleanup = await route.page(ctx);
    if (seq !== renderSeq) {
      if (typeof cleanup === 'function') cleanup();
      return;
    }
    currentCleanup = typeof cleanup === 'function' ? cleanup : null;
  } catch (err) {
    if (seq !== renderSeq) return;
    console.error('[router] page failed', err);
    if (ctx.root) renderError(ctx.root, err?.message || 'Could not render this page.');
  }
}

export function startRouter() {
  if (started) return;
  started = true;

  window.addEventListener('popstate', () => render({ scroll: true }));

  document.addEventListener('click', (event) => {
    if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    const anchor = event.target.closest?.('a[href]');
    if (!anchor) return;
    if (anchor.target && anchor.target !== '_self') return;
    if (anchor.hasAttribute('download') || anchor.dataset.external !== undefined) return;
    const href = anchor.getAttribute('href');
    if (!href || href.startsWith('#') || /^(mailto:|tel:|https?:)/i.test(href)) return;
    const url = new URL(anchor.href, window.location.origin);
    if (url.origin !== window.location.origin) return;
    if (url.pathname.startsWith('/api/') || url.pathname.startsWith('/uploads/')) return;
    event.preventDefault();
    const target = `${url.pathname}${url.search}${url.hash}`;
    if (url.pathname === window.location.pathname && url.search === window.location.search) {
      render({ scroll: false });
    } else {
      navigate(target);
    }
  });

  window.addEventListener('rf:unauthorized', () => {
    if (window.location.pathname.startsWith('/login')) return;
    navigate('/login', { replace: true });
  });

  render({ scroll: true });
}
