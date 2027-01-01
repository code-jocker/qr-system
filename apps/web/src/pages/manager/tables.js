import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml } from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openModal,
  confirmDialog,
  loadingBlock,
  errorBlock,
  emptyState,
  setButtonLoading,
  copyToClipboard,
  formValues,
} from '../../components/ui.js';

export default function managerTablesPage({ root }) {
  const state = {
    tables: [],
    loaded: false,
    error: '',
    destroyed: false,
  };

  const canPrint = () => store.canFeature('printing');

  const render = () => {
    if (!state.loaded && !state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Tables & QR', subtitle: `${store.branch()?.name || 'Branch'} · dining tables and their QR menu codes` })}
        <div class="card">${loadingBlock(5)}</div>
      `;
      return;
    }
    if (state.error) {
      root.innerHTML = `
        ${pageHeader({ title: 'Tables & QR', subtitle: `${store.branch()?.name || 'Branch'} · dining tables and their QR menu codes` })}
        <div class="card">${errorBlock(state.error, 'data-tbl-retry')}</div>
      `;
      root.querySelector('[data-tbl-retry]')?.addEventListener('click', () => load(true));
      return;
    }

    const active = state.tables.filter((t) => t.isActive);
    const inactive = state.tables.filter((t) => !t.isActive);

    root.innerHTML = `
      ${pageHeader({
        title: 'Tables & QR',
        subtitle: `${store.branch()?.name || 'Branch'} · each table gets a unique QR code that opens the guest menu`,
        actions: `
          ${canPrint() ? `<button type="button" id="tbl-print-qr" class="btn-secondary btn-sm" ${active.length ? '' : 'disabled'}>${ic('Printer', 'h-4 w-4')}Print QR sheet</button>` : ''}
          <button type="button" id="tbl-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>
          <button type="button" id="tbl-add" class="btn-primary btn-sm">${ic('Plus', 'h-4 w-4')}Add table</button>
        `,
      })}

      ${
        !state.tables.length
          ? `<div class="card">${emptyState({
              icon: 'Table2',
              title: 'No tables yet',
              text: 'Create your dining tables here. Each one gets a printable QR code — guests scan it to browse the menu and place orders straight to the kitchen.',
              action: `<button type="button" class="btn-primary btn-sm" id="tbl-add-empty">${ic('Plus', 'h-4 w-4')}Add table</button>`,
            })}</div>`
          : `
            <div class="mb-4 flex flex-wrap items-center gap-2 text-xs text-muted">
              <span class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1"><span class="h-1.5 w-1.5 rounded-full bg-primary"></span>${active.length} active</span>
              ${inactive.length ? `<span class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-2.5 py-1"><span class="h-1.5 w-1.5 rounded-full bg-subtle"></span>${inactive.length} inactive</span>` : ''}
              ${canPrint() ? '<span class="ml-auto text-subtle">QR sheets render each code as text art on your receipt printer — best on a monospace thermal printer.</span>' : ''}
            </div>
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-4">
              ${state.tables
                .map((t) => {
                  return `<article class="card flex flex-col ${t.isActive ? '' : 'opacity-70'}">
                    <div class="flex items-start justify-between gap-3 p-4 pb-3">
                      <div class="flex min-w-0 items-center gap-3">
                        <span class="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl ${t.isActive ? 'bg-primary-soft text-primary-strong' : 'bg-surface2 text-subtle'}">${ic('QrCode', 'h-5 w-5')}</span>
                        <div class="min-w-0">
                          <h3 class="truncate text-base font-bold text-ink">${escapeHtml(t.name)}</h3>
                          <p class="mt-0.5 text-xs text-muted">${t.seats} seat${t.seats === 1 ? '' : 's'} · sort ${t.sortOrder ?? 0}</p>
                        </div>
                      </div>
                      ${t.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Inactive</span>'}
                    </div>
                    <div class="mx-4 mb-3 flex items-center gap-2 rounded-lg border border-line bg-surface2/60 px-2.5 py-1.5">
                      <span class="min-w-0 flex-1 truncate font-mono text-[11px] text-muted" title="${escapeHtml(t.qrCode || '')}">${escapeHtml(t.qrCode || '—')}</span>
                      <button type="button" class="btn-ghost btn-icon-sm shrink-0" title="Copy menu link" aria-label="Copy menu link for ${escapeHtml(t.name)}" data-tbl-copy="${escapeHtml(t.qrCode || '')}">${ic('Link', 'h-3.5 w-3.5')}</button>
                    </div>
                    <div class="mt-auto flex items-center justify-between gap-2 border-t border-line bg-surface2/40 px-4 py-2.5">
                      <button type="button" class="btn-primary btn-sm" data-tbl-qr="${escapeHtml(t.id)}">${ic('QrCode', 'h-3.5 w-3.5')}QR code</button>
                      <span class="flex shrink-0 items-center gap-0.5">
                        <button type="button" class="btn-ghost btn-icon-sm" title="Edit table" aria-label="Edit ${escapeHtml(t.name)}" data-tbl-edit="${escapeHtml(t.id)}">${ic('Pencil', 'h-4 w-4')}</button>
                        <button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Delete table" aria-label="Delete ${escapeHtml(t.name)}" data-tbl-del="${escapeHtml(t.id)}">${ic('Trash2', 'h-4 w-4')}</button>
                      </span>
                    </div>
                  </article>`;
                })
                .join('')}
            </div>
          `
      }
    `;

    root.querySelector('#tbl-refresh')?.addEventListener('click', () => load(true));
    root.querySelectorAll('#tbl-add, #tbl-add-empty').forEach((btn) => btn.addEventListener('click', () => openTableModal(null)));
    root.querySelector('#tbl-print-qr')?.addEventListener('click', async () => {
      const btn = root.querySelector('#tbl-print-qr');
      setButtonLoading(btn, true, `${ic('Printer', 'h-4 w-4')}Print QR sheet`);
      try {
        await api.post('/tables/print-qr', { tableIds: [] });
        toast('QR sheet queued for printing', 'success');
      } catch (err) {
        if (err?.code === 'PLAN_FEATURE') toast('Printing requires a plan upgrade', 'warning');
        else if (err?.code === 'PRINTING_DISABLED') toast('Printing is turned off in Settings', 'warning');
        else toast(errorMessage(err), 'error');
      } finally {
        setButtonLoading(btn, false);
      }
    });
    root.querySelectorAll('[data-tbl-copy]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const code = btn.dataset.tblCopy;
        if (!code) return;
        copyToClipboard(`${window.location.origin}/m/${code}`, 'Menu link copied');
      }),
    );
    root.querySelectorAll('[data-tbl-qr]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const table = state.tables.find((t) => String(t.id) === btn.dataset.tblQr);
        if (table) openQrModal(table);
      }),
    );
    root.querySelectorAll('[data-tbl-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const table = state.tables.find((t) => String(t.id) === btn.dataset.tblEdit);
        if (table) openTableModal(table);
      }),
    );
    root.querySelectorAll('[data-tbl-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const table = state.tables.find((t) => String(t.id) === btn.dataset.tblDel);
        if (!table) return;
        const ok = await confirmDialog({
          title: `Delete ${table.name}?`,
          message: 'Guests will no longer be able to scan this table’s QR code. Tables with order history cannot be deleted — deactivate them instead.',
          confirmLabel: 'Delete table',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.del(`/tables/${table.id}`);
          toast('Table deleted', 'success');
          load();
        } catch (err) {
          toast(errorMessage(err), 'error', { duration: 5000 });
        }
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
      const res = await api.get('/tables', { includeInactive: 1 });
      if (state.destroyed) return;
      state.tables = res.tables || [];
      state.error = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loaded = true;
    if (!state.destroyed) render();
  }

  function openTableModal(table) {
    const isEdit = Boolean(table);
    openModal({
      title: isEdit ? `Edit ${table.name}` : 'Add table',
      subtitle: 'Tables are scoped to the selected branch',
      size: 'md',
      body: `
        <form id="table-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="tf-name">Table name or number</label>
            <input id="tf-name" name="name" class="input" maxlength="40" required placeholder="e.g. Table 5 or Terrace A" value="${escapeHtml(table?.name || '')}" />
            <p class="hint">Shown to guests, waiters, the kitchen and on receipts.</p>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="tf-seats">Seats</label>
              <input id="tf-seats" name="seats" type="number" class="input" min="1" max="100" step="1" required value="${escapeHtml(String(table?.seats ?? 4))}" />
            </div>
            <div>
              <label class="label" for="tf-sort">Sort order</label>
              <input id="tf-sort" name="sortOrder" type="number" class="input" min="-1000" max="1000" step="1" value="${escapeHtml(String(table?.sortOrder ?? 0))}" />
            </div>
          </div>
          <label class="flex items-center gap-2.5 text-sm text-ink">
            <input type="checkbox" name="isActive" class="checkbox" ${!isEdit || table?.isActive ? 'checked' : ''} />
            Active (QR code accepts orders)
          </label>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="table-form" id="table-save" class="btn-primary">${isEdit ? 'Save changes' : 'Add table'}</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#table-form');
        const saveBtn = el.querySelector('#table-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          const seats = Number.parseInt(values.seats || '4', 10);
          const sortOrder = Number.parseInt(values.sortOrder || '0', 10);
          if (!values.name) {
            toast('Table name is required', 'warning');
            return;
          }
          if (!Number.isFinite(seats) || seats < 1 || seats > 100) {
            toast('Seats must be between 1 and 100', 'warning');
            return;
          }
          const payload = {
            name: values.name,
            seats,
            sortOrder: Number.isFinite(sortOrder) ? Math.max(-1000, Math.min(1000, sortOrder)) : 0,
            isActive: Boolean(values.isActive),
          };
          setButtonLoading(saveBtn, true);
          try {
            if (isEdit) await api.patch(`/tables/${table.id}`, payload);
            else await api.post('/tables', payload);
            toast(isEdit ? 'Table updated' : 'Table added', 'success');
            close();
            load();
          } catch (err) {
            toast(errorMessage(err), 'error');
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
      },
    });
  }

  function openQrModal(table) {
    openModal({
      title: `QR code — ${table.name}`,
      subtitle: 'Guests scan this code to open the menu for this table',
      size: 'md',
      body: loadingBlock(4),
      footer: `<button type="button" class="btn-secondary" data-overlay-close>Close</button>`,
      onMount: ({ el }) => {
        const body = el.querySelector('.modal-body');
        api
          .get(`/tables/${table.id}/qr`, { format: 'png' })
          .then((res) => {
            if (!el.isConnected) return;
            body.innerHTML = `
              <div class="space-y-4">
                <div class="flex justify-center rounded-2xl border border-line bg-white p-5">
                  <img src="${escapeHtml(res.dataUrl)}" alt="QR code for ${escapeHtml(res.tableName)}" class="h-56 w-56" />
                </div>
                <div>
                  <p class="label">Guest menu link</p>
                  <div class="flex items-stretch gap-2">
                    <code class="code-block min-w-0 flex-1 !py-2.5 !text-[11px]" id="qr-url">${escapeHtml(res.url)}</code>
                    <button type="button" class="btn-primary btn-sm shrink-0" id="qr-copy">${ic('Copy', 'h-4 w-4')}Copy</button>
                  </div>
                  <p class="hint">Short code: <span class="font-mono">${escapeHtml(res.qrCode)}</span> · The link opens the public menu for ${escapeHtml(res.tableName)}.</p>
                </div>
                <div class="flex flex-wrap gap-2">
                  <button type="button" class="btn-secondary btn-sm" id="qr-download">${ic('Download', 'h-4 w-4')}Download PNG</button>
                  <a href="${escapeHtml(res.url)}" target="_blank" rel="noopener" class="btn-secondary btn-sm">${ic('ExternalLink', 'h-4 w-4')}Open menu</a>
                </div>
                <div class="rounded-xl border border-line bg-surface2/60 px-3.5 py-3 text-xs text-muted">
                  Print on paper or a table stand and place it on the table. Replacing the table name does not change the QR code, so reprints stay valid. Deactivating or deleting the table disables the code.
                </div>
              </div>
            `;
            body.querySelector('#qr-copy').addEventListener('click', () => copyToClipboard(res.url, 'Menu link copied'));
            body.querySelector('#qr-download').addEventListener('click', () => {
              const a = document.createElement('a');
              const safeName = String(res.tableName || 'table').replace(/[^a-z0-9]+/gi, '-').replace(/^-|-$/g, '') || 'table';
              a.href = res.dataUrl;
              a.download = `restroflow-qr-${safeName}.png`;
              document.body.appendChild(a);
              a.click();
              a.remove();
            });
          })
          .catch((err) => {
            if (!el.isConnected) return;
            body.innerHTML = errorBlock(errorMessage(err));
            body.querySelector('[data-retry]')?.addEventListener('click', () => openQrModal(table));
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
