const CURRENCY_FALLBACK = 'USD';

export function escapeHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export function money(minor, currency = CURRENCY_FALLBACK) {
  const value = (Number(minor) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency: currency || CURRENCY_FALLBACK, minimumFractionDigits: 2 }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency || CURRENCY_FALLBACK}`;
  }
}

export function moneyShort(minor, currency = CURRENCY_FALLBACK) {
  const value = (Number(minor) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, {
      style: 'currency',
      currency: currency || CURRENCY_FALLBACK,
      notation: Math.abs(value) >= 10000 ? 'compact' : 'standard',
      maximumFractionDigits: Math.abs(value) >= 10000 ? 1 : 2,
    }).format(value);
  } catch {
    return `${value.toFixed(0)} ${currency || CURRENCY_FALLBACK}`;
  }
}

export function minorToInput(minor) {
  return ((Number(minor) || 0) / 100).toFixed(2);
}

export function parseMoneyToMinor(value) {
  const cleaned = String(value ?? '').replace(/[^0-9.-]/g, '');
  const num = Number(cleaned);
  if (!Number.isFinite(num) || num < 0) return 0;
  return Math.round(num * 100);
}

export function pctFromBps(bps) {
  const value = (Number(bps) || 0) / 100;
  return `${Number.isInteger(value) ? value : value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '')}%`;
}

export function dateTime(iso, timezone) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short', ...(timezone ? { timeZone: timezone } : {}) }).format(date);
  } catch {
    return date.toLocaleString();
  }
}

export function timeOnly(iso, timezone) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, { timeStyle: 'short', ...(timezone ? { timeZone: timezone } : {}) }).format(date);
  } catch {
    return date.toLocaleTimeString();
  }
}

export function dateOnly(iso, timezone) {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  try {
    return new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', ...(timezone ? { timeZone: timezone } : {}) }).format(date);
  } catch {
    return date.toLocaleDateString();
  }
}

export function shortDayLabel(key) {
  const [, m, d] = String(key).slice(0, 10).split('-').map(Number);
  const date = new Date(Date.UTC(Number(String(key).slice(0, 4)), (m || 1) - 1, d || 1));
  try {
    return new Intl.DateTimeFormat(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' }).format(date);
  } catch {
    return key;
  }
}

export function relativeTime(iso) {
  if (!iso) return '—';
  const date = new Date(iso);
  const diff = Date.now() - date.getTime();
  if (Number.isNaN(diff)) return '—';
  const sec = Math.round(diff / 1000);
  if (sec < 10) return 'just now';
  if (sec < 60) return `${sec}s ago`;
  const min = Math.round(sec / 60);
  if (min < 60) return `${min} min ago`;
  const hr = Math.round(min / 60);
  if (hr < 24) return `${hr} hr ago`;
  const days = Math.round(hr / 24);
  if (days < 7) return `${days}d ago`;
  return dateOnly(iso);
}

export function minutesSince(iso) {
  return Math.max(0, Math.floor((Date.now() - new Date(iso).getTime()) / 60000));
}

export function durationLabel(mins) {
  if (mins < 1) return '<1m';
  if (mins < 60) return `${mins}m`;
  const h = Math.floor(mins / 60);
  const m = mins % 60;
  return m ? `${h}h ${m}m` : `${h}h`;
}

export function initials(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2);
  if (!parts.length) return '?';
  return parts.map((p) => p[0].toUpperCase()).join('');
}

export function debounce(fn, wait = 250) {
  let timer = null;
  const wrapped = (...args) => {
    clearTimeout(timer);
    timer = setTimeout(() => fn(...args), wait);
  };
  wrapped.cancel = () => clearTimeout(timer);
  return wrapped;
}

export function toDateInput(date) {
  const d = date instanceof Date ? date : new Date(date);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function humanize(value = '') {
  return String(value)
    .replace(/[_-]+/g, ' ')
    .replace(/\b\w/g, (c) => c.toUpperCase());
}

export const ORDER_STATUS_META = {
  pending: { label: 'Pending', cls: 'badge-neutral', dot: 'bg-subtle' },
  preparing: { label: 'Preparing', cls: 'badge-warning', dot: 'bg-warning' },
  ready: { label: 'Ready', cls: 'badge-primary', dot: 'bg-primary' },
  served: { label: 'Served', cls: 'badge-info', dot: 'bg-info' },
  cancelled: { label: 'Cancelled', cls: 'badge-danger', dot: 'bg-danger' },
};

export const ITEM_STATUS_META = {
  pending: { label: 'Pending', cls: 'badge-neutral' },
  preparing: { label: 'Preparing', cls: 'badge-warning' },
  ready: { label: 'Ready', cls: 'badge-primary' },
  cancelled: { label: 'Cancelled', cls: 'badge-danger' },
};

export const PAYMENT_STATUS_META = {
  unpaid: { label: 'Unpaid', cls: 'badge-danger' },
  partial: { label: 'Partial', cls: 'badge-warning' },
  paid: { label: 'Paid', cls: 'badge-primary' },
};

export const TABLE_STATUS_META = {
  available: { label: 'Available', cls: 'badge-neutral', ring: 'border-line', dot: 'bg-subtle' },
  ordering: { label: 'Ordering', cls: 'badge-info', ring: 'border-info/40', dot: 'bg-info' },
  occupied: { label: 'Occupied', cls: 'badge-warning', ring: 'border-warning/40', dot: 'bg-warning' },
  needs_attention: { label: 'Food ready', cls: 'badge-primary', ring: 'border-primary/50', dot: 'bg-primary' },
  bill_requested: { label: 'Bill requested', cls: 'badge-danger', ring: 'border-danger/50', dot: 'bg-danger' },
};

export const STATION_META = {
  kitchen: { label: 'Kitchen' },
  bar: { label: 'Bar' },
  dessert: { label: 'Dessert' },
  other: { label: 'Other' },
};

export const PRINT_JOB_STATUS_META = {
  queued: { label: 'Queued', cls: 'badge-neutral' },
  printing: { label: 'Printing', cls: 'badge-warning' },
  printed: { label: 'Printed', cls: 'badge-primary' },
  failed: { label: 'Failed', cls: 'badge-danger' },
  cancelled: { label: 'Cancelled', cls: 'badge-neutral' },
};

export const PRINT_JOB_TYPE_META = {
  kitchen_ticket: { label: 'Kitchen ticket' },
  receipt: { label: 'Receipt' },
  payment_receipt: { label: 'Payment receipt' },
  qr_codes: { label: 'QR sheet' },
};

export const ROLE_META = {
  manager: { label: 'Manager', cls: 'badge-primary' },
  waiter: { label: 'Waiter', cls: 'badge-info' },
  kitchen: { label: 'Kitchen', cls: 'badge-warning' },
  cashier: { label: 'Cashier', cls: 'badge-neutral' },
  platform_admin: { label: 'Platform admin', cls: 'badge-danger' },
};

export const SUB_STATUS_META = {
  trial: { label: 'Trial', cls: 'badge-info' },
  active: { label: 'Active', cls: 'badge-primary' },
  past_due: { label: 'Past due', cls: 'badge-warning' },
  suspended: { label: 'Suspended', cls: 'badge-danger' },
  cancelled: { label: 'Cancelled', cls: 'badge-neutral' },
};

export const HOME_BY_ROLE = {
  platform_admin: '/admin',
  manager: '/manager',
  waiter: '/waiter',
  kitchen: '/kitchen',
  cashier: '/cashier',
};

export function homeForRole(role) {
  return HOME_BY_ROLE[role] || '/login';
}
