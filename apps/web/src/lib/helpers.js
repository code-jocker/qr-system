import { store } from './store.js';
import { onSocket } from './socket.js';
import { debounce } from './format.js';

export function currency() {
  return store.tenant?.currency || 'USD';
}

export function safeImage(url) {
  const value = String(url || '');
  if (/^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value)) return value;
  return '';
}

export function branchName(id, branches = store.branches) {
  return branches.find((b) => String(b.id) === String(id))?.name || '—';
}

export function overlayOpen() {
  return Boolean(document.querySelector('.modal-backdrop, .drawer-backdrop'));
}

export function reloadOn(events, handler, wait = 350) {
  const run = debounce(() => {
    try {
      handler();
    } catch (err) {
      console.error('[live] handler failed', err);
    }
  }, wait);
  const offs = events.map((event) => onSocket(event, () => run()));
  return () => {
    run.cancel();
    offs.forEach((off) => {
      try {
        off();
      } catch {
        // ignore
      }
    });
  };
}

export function poll(fn, ms = 20000) {
  const timer = setInterval(() => {
    try {
      fn();
    } catch (err) {
      console.error('[poll] failed', err);
    }
  }, ms);
  return () => clearInterval(timer);
}

export function todayInput(offsetDays = 0) {
  const d = new Date();
  d.setDate(d.getDate() + offsetDays);
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
