const TOKEN_KEY = 'rf_token';
const SESSION_KEY = 'rf_session';
const BRANCH_KEY = 'rf_branch_id';
const THEME_KEY = 'rf_theme';

const state = {
  token: '',
  user: null,
  tenant: null,
  branches: [],
  branchId: '',
  subscription: null,
  entitlements: null,
  blocked: false,
  blockedReason: '',
  scope: '',
};

function readJson(key) {
  try {
    const raw = localStorage.getItem(key);
    return raw ? JSON.parse(raw) : null;
  } catch {
    return null;
  }
}

function persistBranch(branchId) {
  try {
    if (branchId) localStorage.setItem(BRANCH_KEY, branchId);
    else localStorage.removeItem(BRANCH_KEY);
  } catch {
    // storage unavailable
  }
}

export const store = {
  init() {
    state.token = localStorage.getItem(TOKEN_KEY) || '';
    const session = readJson(SESSION_KEY);
    if (session) applySession(session);
    return state;
  },

  get token() {
    return state.token;
  },
  get user() {
    return state.user;
  },
  get tenant() {
    return state.tenant;
  },
  get branches() {
    return state.branches;
  },
  get branchId() {
    return state.branchId;
  },
  get subscription() {
    return state.subscription;
  },
  get entitlements() {
    return state.entitlements || { limits: { branches: 1, staff: 1, products: 1 }, features: { printing: false, reports: false, multiBranch: false, auditLogs: false } };
  },
  get blocked() {
    return state.blocked;
  },
  get blockedReason() {
    return state.blockedReason;
  },
  get scope() {
    return state.scope;
  },

  isPlatform() {
    return state.scope === 'platform' && state.user?.role === 'platform_admin';
  },

  isAuthenticated() {
    return Boolean(state.token && state.user);
  },

  branch() {
    return state.branches.find((b) => String(b.id) === String(state.branchId)) || null;
  },

  hasRole(...roles) {
    return Boolean(state.user && roles.includes(state.user.role));
  },

  canFeature(feature) {
    if (!feature) return true;
    return Boolean(this.entitlements?.features?.[feature]);
  },

  setBranch(branchId) {
    const exists = state.branches.some((b) => String(b.id) === String(branchId));
    if (!exists) return;
    state.branchId = String(branchId);
    persistBranch(state.branchId);
    window.dispatchEvent(new CustomEvent('rf:branch-change', { detail: { branchId: state.branchId } }));
  },

  setSession(payload) {
    state.token = payload.token || '';
    if (state.token) localStorage.setItem(TOKEN_KEY, state.token);
    applySession(payload);
    const saved = localStorage.getItem(BRANCH_KEY);
    const savedValid = state.branches.some((b) => String(b.id) === String(saved));
    const activeBranches = state.branches.filter((b) => b.isActive);
    state.branchId = savedValid ? String(saved) : String((activeBranches[0] || state.branches[0])?.id || '');
    persistBranch(state.branchId);
  },

  updateSession(payload) {
    const token = state.token;
    applySession(payload);
    state.token = payload.token || token;
    if (payload.token) localStorage.setItem(TOKEN_KEY, state.token);
  },

  clear() {
    state.token = '';
    state.user = null;
    state.tenant = null;
    state.branches = [];
    state.branchId = '';
    state.subscription = null;
    state.entitlements = null;
    state.blocked = false;
    state.blockedReason = '';
    state.scope = '';
    try {
      localStorage.removeItem(TOKEN_KEY);
      localStorage.removeItem(SESSION_KEY);
      localStorage.removeItem(BRANCH_KEY);
    } catch {
      // ignore
    }
  },
};

function applySession(payload) {
  state.user = payload.user || null;
  state.scope = payload.scope || (payload.user?.role === 'platform_admin' ? 'platform' : 'staff');
  state.tenant = payload.tenant || null;
  state.branches = Array.isArray(payload.branches) ? payload.branches : state.branches || [];
  state.subscription = payload.subscription ?? state.subscription ?? null;
  state.entitlements = payload.entitlements || state.entitlements || null;
  state.blocked = Boolean(payload.blocked);
  state.blockedReason = payload.blockedReason || '';
  if (state.scope === 'staff') {
    const saved = localStorage.getItem(BRANCH_KEY);
    const savedValid = state.branches.some((b) => String(b.id) === String(saved));
    const activeBranches = state.branches.filter((b) => b.isActive);
    if (!savedValid) {
      state.branchId = String((activeBranches[0] || state.branches[0])?.id || '');
      persistBranch(state.branchId);
    } else {
      state.branchId = String(saved);
    }
  } else {
    state.branchId = '';
  }
  try {
    localStorage.setItem(
      SESSION_KEY,
      JSON.stringify({
        user: state.user,
        scope: state.scope,
        tenant: state.tenant,
        branches: state.branches,
        subscription: state.subscription,
        entitlements: state.entitlements,
        blocked: state.blocked,
        blockedReason: state.blockedReason,
      }),
    );
  } catch {
    // ignore
  }
}

export function getTheme() {
  const attr = document.documentElement.getAttribute('data-theme');
  return attr === 'dark' ? 'dark' : 'light';
}

export function applyTheme(theme) {
  const next = theme === 'dark' ? 'dark' : 'light';
  document.documentElement.setAttribute('data-theme', next);
  try {
    localStorage.setItem(THEME_KEY, next);
  } catch {
    // ignore
  }
  window.dispatchEvent(new CustomEvent('rf:theme-change', { detail: { theme: next } }));
  return next;
}

export function toggleTheme() {
  return applyTheme(getTheme() === 'dark' ? 'light' : 'dark');
}
