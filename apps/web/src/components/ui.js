import { ic } from '../lib/icons.js';
import { escapeHtml } from '../lib/format.js';

/* ---------------- Toasts ---------------- */

function toastRoot() {
  let root = document.getElementById('toast-root');
  if (!root) {
    root = document.createElement('div');
    root.id = 'toast-root';
    root.className = 'pointer-events-none fixed inset-x-0 top-4 z-[120] flex flex-col items-center gap-2 px-4 sm:items-end sm:px-6';
    document.body.appendChild(root);
  }
  return root;
}

const TOAST_STYLES = {
  success: { icon: 'CheckCircle2', ring: 'border-primary/30', iconCls: 'text-primary-strong' },
  error: { icon: 'AlertCircle', ring: 'border-danger/30', iconCls: 'text-danger-strong' },
  warning: { icon: 'AlertTriangle', ring: 'border-warning/30', iconCls: 'text-warning-strong' },
  info: { icon: 'Info', ring: 'border-info/30', iconCls: 'text-info' },
};

export function toast(message, type = 'success', { title = '', duration = 4000 } = {}) {
  const style = TOAST_STYLES[type] || TOAST_STYLES.info;
  const el = document.createElement('div');
  el.className = `pointer-events-auto flex w-full max-w-sm animate-slide-up items-start gap-3 rounded-xl border ${style.ring} bg-surface px-4 py-3 shadow-lift`;
  el.setAttribute('role', type === 'error' ? 'alert' : 'status');
  el.innerHTML = `
    <span class="${style.iconCls} mt-0.5">${ic(style.icon, 'h-5 w-5')}</span>
    <div class="min-w-0 flex-1">
      ${title ? `<p class="text-sm font-semibold text-ink">${escapeHtml(title)}</p>` : ''}
      <p class="text-sm text-muted ${title ? 'mt-0.5' : 'text-ink'} break-words"></p>
    </div>
    <button type="button" class="rounded-md p-1 text-muted transition hover:bg-surface2 hover:text-ink" aria-label="Dismiss notification">${ic('X', 'h-4 w-4')}</button>
  `;
  el.querySelector('p:last-of-type').textContent = message;
  const remove = () => {
    if (!el.isConnected) return;
    el.style.transition = 'opacity 150ms ease, transform 150ms ease';
    el.style.opacity = '0';
    el.style.transform = 'translateY(-6px)';
    setTimeout(() => el.remove(), 160);
  };
  el.querySelector('button').addEventListener('click', remove);
  toastRoot().appendChild(el);
  if (duration > 0) setTimeout(remove, duration);
  return remove;
}

/* ---------------- Overlays ---------------- */

const openOverlays = new Set();

export function closeAllOverlays() {
  for (const entry of [...openOverlays]) entry.close();
}

function portal() {
  return document.getElementById('portal-root') || document.body;
}

function lockScrollIfNeeded() {
  const anyOpen = [...openOverlays].some((o) => o.lockScroll);
  document.documentElement.style.overflow = anyOpen ? 'hidden' : '';
}

function focusables(container) {
  return [...container.querySelectorAll('a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])')].filter(
    (el) => el.offsetParent !== null || el === document.activeElement,
  );
}

function createOverlay({ wrapperClass, panelClass, html, dismissible = true, onClose, onMount, lockScroll = true }) {
  const wrapper = document.createElement('div');
  wrapper.className = wrapperClass;
  wrapper.innerHTML = `<div class="${panelClass}" role="dialog" aria-modal="true" tabindex="-1">${html}</div>`;
  const panel = wrapper.firstElementChild;
  const previousFocus = document.activeElement;
  let closed = false;

  const entry = {
    lockScroll,
    close(result) {
      if (closed) return;
      closed = true;
      openOverlays.delete(entry);
      document.removeEventListener('keydown', onKeydown, true);
      wrapper.style.transition = 'opacity 140ms ease';
      wrapper.style.opacity = '0';
      setTimeout(() => wrapper.remove(), 130);
      lockScrollIfNeeded();
      if (previousFocus && typeof previousFocus.focus === 'function' && previousFocus.isConnected) {
        try {
          previousFocus.focus({ preventScroll: true });
        } catch {
          // ignore
        }
      }
      if (typeof onClose === 'function') onClose(result);
    },
  };

  function onKeydown(event) {
    if (event.key === 'Escape' && dismissible) {
      event.stopPropagation();
      entry.close();
      return;
    }
    if (event.key === 'Tab') {
      const items = focusables(panel);
      if (!items.length) {
        event.preventDefault();
        panel.focus();
        return;
      }
      const first = items[0];
      const last = items[items.length - 1];
      if (event.shiftKey && (document.activeElement === first || document.activeElement === panel)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && document.activeElement === last) {
        event.preventDefault();
        first.focus();
      }
    }
  }

  wrapper.addEventListener('mousedown', (event) => {
    if (event.target === wrapper && dismissible) entry.close();
  });

  openOverlays.add(entry);
  document.addEventListener('keydown', onKeydown, true);
  portal().appendChild(wrapper);
  lockScrollIfNeeded();

  requestAnimationFrame(() => {
    const auto = panel.querySelector('[autofocus], input:not([type="hidden"]):not([disabled]), select, textarea');
    if (auto && !panel.contains(document.activeElement)) {
      try {
        auto.focus({ preventScroll: true });
      } catch {
        // ignore
      }
    }
  });

  if (typeof onMount === 'function') {
    onMount({ el: panel, close: entry.close, wrapper });
  }
  return entry;
}

export function openModal({ title = '', subtitle = '', body = '', footer = '', size = 'md', dismissible = true, onMount, onClose, showClose = true, headerHtml = '' }) {
  const sizes = { sm: 'sm:max-w-sm', md: 'sm:max-w-lg', lg: 'sm:max-w-2xl', xl: 'sm:max-w-4xl' };
  const sizeCls = sizes[size] || sizes.md;
  const html = `
    ${
      title || showClose
        ? `<div class="modal-header">
            <div class="min-w-0">
              ${title ? `<h2 class="text-lg font-semibold text-ink">${escapeHtml(title)}</h2>` : ''}
              ${subtitle ? `<p class="mt-0.5 text-sm text-muted">${escapeHtml(subtitle)}</p>` : ''}
              ${headerHtml}
            </div>
            ${showClose ? `<button type="button" data-overlay-close class="btn-icon btn-ghost -mr-1 -mt-1" aria-label="Close dialog">${ic('X', 'h-5 w-5')}</button>` : ''}
          </div>`
        : ''
    }
    <div class="modal-body" data-modal-body>${body}</div>
    ${footer ? `<div class="modal-footer" data-modal-footer>${footer}</div>` : ''}
  `;
  return createOverlay({
    wrapperClass: 'modal-backdrop',
    panelClass: `modal-panel ${sizeCls}`,
    html,
    dismissible,
    onClose,
    onMount: ({ el, close }) => {
      el.querySelectorAll('[data-overlay-close]').forEach((btn) => btn.addEventListener('click', () => close()));
      if (onMount) onMount({ el, close });
    },
  });
}

export function openDrawer({ title = '', subtitle = '', body = '', footer = '', width = 'max-w-md', dismissible = true, onMount, onClose, headerExtra = '' }) {
  const html = `
    <div class="flex items-center justify-between gap-3 border-b border-line px-5 py-4">
      <div class="min-w-0">
        ${title ? `<h2 class="text-lg font-semibold text-ink">${escapeHtml(title)}</h2>` : ''}
        ${subtitle ? `<p class="mt-0.5 text-sm text-muted">${escapeHtml(subtitle)}</p>` : ''}
        ${headerExtra}
      </div>
      <button type="button" data-overlay-close class="btn-icon btn-ghost -mr-1" aria-label="Close panel">${ic('X', 'h-5 w-5')}</button>
    </div>
    <div class="flex-1 overflow-y-auto px-5 py-4" data-drawer-body>${body}</div>
    ${footer ? `<div class="border-t border-line bg-surface2/50 px-5 py-4 safe-bottom" data-drawer-footer>${footer}</div>` : ''}
  `;
  return createOverlay({
    wrapperClass: 'drawer-backdrop',
    panelClass: `drawer-panel ${width}`,
    html,
    dismissible,
    onClose,
    onMount: ({ el, close }) => {
      el.querySelectorAll('[data-overlay-close]').forEach((btn) => btn.addEventListener('click', () => close()));
      // Clicking the backdrop wrapper itself (not the panel) closes when wrapper has no panel child structure.
      if (onMount) onMount({ el, close, wrapper: el.parentElement });
    },
  });
}

export function confirmDialog({ title = 'Are you sure?', message = '', confirmLabel = 'Confirm', cancelLabel = 'Cancel', tone = 'primary', detailsHtml = '' }) {
  return new Promise((resolve) => {
    const btnCls = tone === 'danger' ? 'btn-danger' : 'btn-primary';
    let resolved = false;
    const finish = (value) => {
      if (resolved) return;
      resolved = true;
      resolve(value);
    };
    openModal({
      title,
      size: 'sm',
      showClose: false,
      body: `<p class="text-sm leading-relaxed text-muted">${escapeHtml(message)}</p>${detailsHtml}`,
      footer: `
        <button type="button" class="btn-secondary" data-cancel>${escapeHtml(cancelLabel)}</button>
        <button type="button" class="${btnCls}" data-confirm>${escapeHtml(confirmLabel)}</button>
      `,
      onMount: ({ el, close }) => {
        el.querySelector('[data-cancel]').addEventListener('click', () => {
          finish(false);
          close();
        });
        el.querySelector('[data-confirm]').addEventListener('click', () => {
          finish(true);
          close();
        });
      },
      onClose: () => finish(false),
    });
  });
}

/* ---------------- Buttons / loading ---------------- */

export function setButtonLoading(button, loading, defaultHtml = null) {
  if (!button) return;
  if (loading) {
    if (button.dataset.defaultHtml === undefined) button.dataset.defaultHtml = defaultHtml ?? button.innerHTML;
    button.disabled = true;
    button.innerHTML = `<span class="animate-ring">${ic('Loader2', 'h-4 w-4')}</span>${button.dataset.loadingLabel || 'Please wait…'}`;
  } else {
    button.disabled = false;
    if (button.dataset.defaultHtml !== undefined) button.innerHTML = button.dataset.defaultHtml;
  }
}

/* ---------------- Small render helpers ---------------- */

export function statusBadge(meta, extra = '') {
  const resolved = typeof meta === 'string' ? { label: extra, cls: 'badge-neutral' } : meta || { label: 'Unknown', cls: 'badge-neutral' };
  return `<span class="${resolved.cls}">${resolved.dot ? `<span class="h-1.5 w-1.5 rounded-full ${resolved.dot}"></span>` : ''}${escapeHtml(resolved.label)}</span>`;
}

export function pageHeader({ title, subtitle = '', actions = '' }) {
  return `
    <div class="mb-6 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
      <div class="min-w-0">
        <h1 class="page-title">${escapeHtml(title)}</h1>
        ${subtitle ? `<p class="page-subtitle">${escapeHtml(subtitle)}</p>` : ''}
      </div>
      ${actions ? `<div class="flex flex-wrap items-center gap-2">${actions}</div>` : ''}
    </div>
  `;
}

export function emptyState({ icon = 'Inbox', title = 'Nothing here yet', text = '', action = '' }) {
  return `
    <div class="empty-state">
      <div class="empty-icon">${ic(icon, 'h-6 w-6')}</div>
      <h3 class="text-sm font-semibold text-ink">${escapeHtml(title)}</h3>
      ${text ? `<p class="mt-1 max-w-sm text-sm text-muted">${escapeHtml(text)}</p>` : ''}
      ${action ? `<div class="mt-4">${action}</div>` : ''}
    </div>
  `;
}

export function loadingBlock(rows = 3, label = 'Loading…') {
  return `
    <div class="space-y-3 p-5" role="status" aria-live="polite">
      <span class="sr-only">${escapeHtml(label)}</span>
      ${Array.from({ length: rows })
        .map(() => `<div class="skeleton h-10 w-full"></div>`)
        .join('')}
    </div>
  `;
}

export function errorBlock(message, retryAttr = 'data-retry') {
  return `
    <div class="empty-state">
      <div class="empty-icon text-danger-strong">${ic('AlertCircle', 'h-6 w-6')}</div>
      <h3 class="text-sm font-semibold text-ink">Could not load this content</h3>
      <p class="mt-1 max-w-sm text-sm text-muted">${escapeHtml(message || 'Something went wrong.')}</p>
      <div class="mt-4"><button type="button" class="btn-secondary btn-sm" ${retryAttr}>${ic('RefreshCw', 'h-3.5 w-3.5')}Try again</button></div>
    </div>
  `;
}

export function pagination({ page, pages, total, onAttr = 'data-page' }) {
  if (!pages || pages <= 1) return '';
  return `
    <div class="flex flex-wrap items-center justify-between gap-3 border-t border-line px-5 py-3 text-sm text-muted">
      <span>Page ${page} of ${pages}${total !== undefined ? ` · ${total} total` : ''}</span>
      <div class="flex items-center gap-2">
        <button type="button" class="btn-secondary btn-sm" ${onAttr}="${page - 1}" ${page <= 1 ? 'disabled' : ''}>${ic('ChevronLeft', 'h-4 w-4')}Prev</button>
        <button type="button" class="btn-secondary btn-sm" ${onAttr}="${page + 1}" ${page >= pages ? 'disabled' : ''}>Next${ic('ChevronRight', 'h-4 w-4')}</button>
      </div>
    </div>
  `;
}

export function toggleSwitch({ id, checked = false, label = '', attrs = '' }) {
  return `
    <button type="button" id="${id}" role="switch" aria-checked="${checked ? 'true' : 'false'}" ${attrs}
      class="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full border border-transparent transition-colors ${checked ? 'bg-primary' : 'bg-linestrong'}"
      aria-label="${escapeHtml(label)}">
      <span class="inline-block h-4 w-4 transform rounded-full bg-white shadow transition-transform ${checked ? 'translate-x-6' : 'translate-x-1'}"></span>
    </button>
  `;
}

export function copyToClipboard(text, successMessage = 'Copied to clipboard') {
  const write = async () => {
    try {
      if (navigator.clipboard?.writeText) {
        await navigator.clipboard.writeText(text);
      } else {
        const ta = document.createElement('textarea');
        ta.value = text;
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
      }
      toast(successMessage, 'success', { duration: 2200 });
      return true;
    } catch {
      toast('Could not copy automatically. Select and copy manually.', 'error');
      return false;
    }
  };
  return write();
}

export function formValues(form) {
  const data = {};
  new FormData(form).forEach((value, key) => {
    data[key] = typeof value === 'string' ? value.trim() : value;
  });
  return data;
}

export function inlineAlert(message, type = 'warning', extra = '') {
  const styles = {
    warning: 'border-warning/30 bg-warning-soft text-warning-strong',
    danger: 'border-danger/25 bg-danger-soft text-danger-strong',
    info: 'border-info/25 bg-info-soft text-info',
    primary: 'border-primary/25 bg-primary-soft text-primary-strong',
  };
  const icons = { warning: 'AlertTriangle', danger: 'AlertCircle', info: 'Info', primary: 'CheckCircle2' };
  return `<div class="flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-sm ${styles[type] || styles.info}">
    <span class="mt-0.5">${ic(icons[type] || 'Info', 'h-4 w-4')}</span>
    <div class="min-w-0 flex-1 leading-relaxed">${message}</div>${extra}
  </div>`;
}
