import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import { escapeHtml, dateTime, relativeTime, PRINT_JOB_STATUS_META, PRINT_JOB_TYPE_META } from '../../lib/format.js';
import {
  pageHeader,
  toast,
  openModal,
  confirmDialog,
  loadingBlock,
  errorBlock,
  emptyState,
  pagination,
  inlineAlert,
  statusBadge,
  setButtonLoading,
  copyToClipboard,
  formValues,
} from '../../components/ui.js';
import { reloadOn } from '../../lib/helpers.js';

const TABS = [
  { key: 'printers', label: 'Printers', icon: 'Printer' },
  { key: 'jobs', label: 'Print queue', icon: 'ScrollText' },
  { key: 'agents', label: 'Print agents', icon: 'Cpu' },
];

const PRINT_STATIONS = [
  { key: 'kitchen', label: 'Kitchen' },
  { key: 'bar', label: 'Bar' },
  { key: 'dessert', label: 'Dessert' },
  { key: 'other', label: 'Other' },
  { key: 'receipt', label: 'Receipt / cashier' },
];

const STATION_LABELS = { kitchen: 'Kitchen', bar: 'Bar', dessert: 'Dessert', other: 'Other', receipt: 'Receipt', qr: 'QR sheet' };

const JOB_STATUSES = ['queued', 'printing', 'printed', 'failed', 'cancelled'];
const JOB_TYPES = ['kitchen_ticket', 'receipt', 'payment_receipt', 'qr_codes'];

export default function managerPrintingPage({ root }) {
  const state = {
    tab: 'printers',
    featureBlocked: false,
    destroyed: false,
    printers: { items: [], loaded: false, error: '' },
    jobs: { items: [], total: 0, page: 1, pages: 1, loaded: false, error: '', status: '', type: '' },
    agents: { items: [], loaded: false, error: '' },
  };

  const renderFeatureBlocked = () => {
    root.innerHTML = `
      ${pageHeader({ title: 'Printing', subtitle: 'Printers, ticket queue and local print agents' })}
      <div class="card">${emptyState({
        icon: 'Printer',
        title: 'Printing is not included in your plan',
        text: 'Upgrade to a plan with printing enabled to send kitchen tickets and receipts to your printers. You can still reprint receipts as text from the cashier POS.',
      })}</div>
    `;
  };

  const renderShell = () => {
    root.innerHTML = `
      ${pageHeader({
        title: 'Printing',
        subtitle: `${store.branch()?.name || 'Branch'} · printers, queue and local print agents`,
        actions: `<button type="button" id="pr-refresh" class="btn-secondary btn-sm">${ic('RefreshCw', 'h-4 w-4')}Refresh</button>`,
      })}
      ${
        store.tenant && store.tenant.printingEnabled === false
          ? `<div class="mb-5">${inlineAlert('Printing is currently turned off for your restaurant. Enable “Printing enabled” in Settings before printers will receive tickets.', 'warning')}</div>`
          : ''
      }
      <div class="mb-4 flex flex-wrap items-center justify-between gap-3">
        <div class="segmented no-scrollbar max-w-full overflow-x-auto" id="pr-tabs">
          ${TABS.map((t) => `<button type="button" class="segment ${state.tab === t.key ? 'active' : ''}" data-tab="${t.key}">${ic(t.icon, 'h-3.5 w-3.5')}${escapeHtml(t.label)}</button>`).join('')}
        </div>
      </div>
      <div id="pr-panel"></div>
    `;
    root.querySelector('#pr-refresh').addEventListener('click', () => loadTab(true));
    root.querySelector('#pr-tabs').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tab]');
      if (!btn || btn.dataset.tab === state.tab) return;
      state.tab = btn.dataset.tab;
      root.querySelectorAll('#pr-tabs [data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      renderPanel();
      loadTab();
    });
  };

  const handleFeatureError = (err) => {
    if (err?.code === 'PLAN_FEATURE') {
      state.featureBlocked = true;
      renderFeatureBlocked();
      return true;
    }
    return false;
  };

  // ---------------- Printers ----------------

  const renderPrinters = () => {
    const panel = root.querySelector('#pr-panel');
    if (!panel || state.tab !== 'printers') return;
    const box = state.printers;
    if (!box.loaded && !box.error) {
      panel.innerHTML = `<div class="card">${loadingBlock(4)}</div>`;
      return;
    }
    panel.innerHTML = `
      <div class="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p class="text-sm text-muted">A printer entry binds a station to a system printer name on the computer running the print agent. One default printer per station.</p>
        <button type="button" id="printer-add" class="btn-primary btn-sm shrink-0">${ic('Plus', 'h-4 w-4')}Add printer</button>
      </div>
      <section class="card overflow-hidden">
        ${
          box.error
            ? errorBlock(box.error, 'data-prn-retry')
            : !box.items.length
              ? emptyState({ icon: 'Printer', title: 'No printers configured', text: 'Add a printer for the kitchen or cashier station, then connect a print agent to start receiving tickets.', action: `<button type="button" class="btn-primary btn-sm" id="printer-add-empty">${ic('Plus', 'h-4 w-4')}Add printer</button>` })
              : `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Name</th><th>Station</th><th>System printer name</th><th>Default</th><th>Status</th><th class="text-right"></th></tr></thead>
                    <tbody>
                      ${box.items
                        .map(
                          (p) => `<tr>
                            <td class="text-sm font-semibold text-ink">${escapeHtml(p.name)}</td>
                            <td><span class="badge-neutral">${escapeHtml(STATION_LABELS[p.station] || p.station)}</span></td>
                            <td class="font-mono text-xs text-muted">${escapeHtml(p.systemName || '—')}</td>
                            <td>${p.isDefault ? '<span class="badge-primary">Default</span>' : '<span class="text-xs text-subtle">—</span>'}</td>
                            <td>${p.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Inactive</span>'}</td>
                            <td class="whitespace-nowrap text-right">
                              <button type="button" class="btn-ghost btn-icon-sm" title="Edit printer" aria-label="Edit printer" data-printer-edit="${escapeHtml(p.id)}">${ic('Pencil', 'h-4 w-4')}</button>
                              <button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Delete printer" aria-label="Delete printer" data-printer-del="${escapeHtml(p.id)}">${ic('Trash2', 'h-4 w-4')}</button>
                            </td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
        }
      </section>
    `;
    panel.querySelector('[data-prn-retry]')?.addEventListener('click', () => loadPrinters(true));
    panel.querySelectorAll('#printer-add, #printer-add-empty').forEach((btn) => btn.addEventListener('click', () => openPrinterModal(null)));
    panel.querySelectorAll('[data-printer-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const printer = box.items.find((p) => String(p.id) === btn.dataset.printerEdit);
        if (printer) openPrinterModal(printer);
      }),
    );
    panel.querySelectorAll('[data-printer-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const printer = box.items.find((p) => String(p.id) === btn.dataset.printerDel);
        if (!printer) return;
        const ok = await confirmDialog({
          title: `Delete ${printer.name}?`,
          message: 'Jobs for this station will fall back to another default printer or stay queued until a printer is available.',
          confirmLabel: 'Delete printer',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.del(`/printers/${printer.id}`);
          toast('Printer deleted', 'success');
          loadPrinters();
        } catch (err) {
          if (handleFeatureError(err)) return;
          toast(errorMessage(err), 'error');
        }
      }),
    );
  };

  function openPrinterModal(printer) {
    const isEdit = Boolean(printer);
    openModal({
      title: isEdit ? 'Edit printer' : 'Add printer',
      subtitle: 'Map a station to a printer on the print agent computer',
      size: 'md',
      body: `
        <form id="printer-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="pf-name">Printer name</label>
            <input id="pf-name" name="name" class="input" maxlength="120" required placeholder="e.g. Hot kitchen printer" value="${escapeHtml(printer?.name || '')}" />
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="pf-station">Station</label>
              <select id="pf-station" name="station" class="select">
                ${PRINT_STATIONS.map((s) => `<option value="${s.key}" ${printer?.station === s.key ? 'selected' : ''}>${escapeHtml(s.label)}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="label" for="pf-system">System printer name (optional)</label>
              <input id="pf-system" name="systemName" class="input" maxlength="200" placeholder="e.g. EPSON TM-T20III" value="${escapeHtml(printer?.systemName || '')}" />
              <p class="hint">Must match the printer name installed on the print agent computer.</p>
            </div>
          </div>
          <div class="flex flex-col gap-2.5 rounded-xl border border-line bg-surface2/50 px-3.5 py-3">
            <label class="flex items-center gap-2.5 text-sm text-ink">
              <input type="checkbox" name="isDefault" class="checkbox" ${!isEdit || printer?.isDefault ? 'checked' : ''} />
              Default printer for this station
            </label>
            <label class="flex items-center gap-2.5 text-sm text-ink">
              <input type="checkbox" name="isActive" class="checkbox" ${!isEdit || printer?.isActive ? 'checked' : ''} />
              Active (receives new jobs)
            </label>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="printer-form" id="printer-save" class="btn-primary">${isEdit ? 'Save changes' : 'Add printer'}</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#printer-form');
        const saveBtn = el.querySelector('#printer-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          const payload = {
            name: values.name,
            station: values.station,
            systemName: values.systemName || '',
            isDefault: Boolean(values.isDefault),
            isActive: Boolean(values.isActive),
          };
          setButtonLoading(saveBtn, true);
          try {
            if (isEdit) await api.patch(`/printers/${printer.id}`, payload);
            else await api.post('/printers', payload);
            toast(isEdit ? 'Printer updated' : 'Printer added', 'success');
            close();
            loadPrinters();
          } catch (err) {
            if (handleFeatureError(err)) {
              close();
              return;
            }
            toast(errorMessage(err), 'error');
          } finally {
            setButtonLoading(saveBtn, false);
          }
        });
      },
    });
  }

  async function loadPrinters(showSpinner = false) {
    if (showSpinner) {
      state.printers.loaded = false;
      state.printers.error = '';
      renderPrinters();
    }
    try {
      const res = await api.get('/printers');
      if (state.destroyed) return;
      state.printers.items = res.printers || [];
      state.printers.error = '';
    } catch (err) {
      if (state.destroyed) return;
      if (handleFeatureError(err)) return;
      state.printers.error = errorMessage(err);
    }
    state.printers.loaded = true;
    if (!state.destroyed) renderPrinters();
  }

  // ---------------- Print jobs ----------------

  const renderJobs = () => {
    const panel = root.querySelector('#pr-panel');
    if (!panel || state.tab !== 'jobs') return;
    const box = state.jobs;
    if (!box.loaded && !box.error) {
      panel.innerHTML = `<div class="card">${loadingBlock(5)}</div>`;
      return;
    }
    panel.innerHTML = `
      <section class="card mb-4 p-4 sm:p-5">
        <div class="flex flex-wrap items-end gap-3">
          <div>
            <label class="label" for="pj-status">Status</label>
            <select id="pj-status" class="select">
              <option value="">All statuses</option>
              ${JOB_STATUSES.map((s) => `<option value="${s}" ${box.status === s ? 'selected' : ''}>${escapeHtml(PRINT_JOB_STATUS_META[s]?.label || s)}</option>`).join('')}
            </select>
          </div>
          <div>
            <label class="label" for="pj-type">Type</label>
            <select id="pj-type" class="select">
              <option value="">All types</option>
              ${JOB_TYPES.map((t) => `<option value="${t}" ${box.type === t ? 'selected' : ''}>${escapeHtml(PRINT_JOB_TYPE_META[t]?.label || t)}</option>`).join('')}
            </select>
          </div>
          ${box.status || box.type ? `<button type="button" id="pj-clear" class="btn-ghost btn-sm">Clear filters</button>` : ''}
        </div>
      </section>
      <section class="card overflow-hidden">
        ${
          box.error
            ? errorBlock(box.error, 'data-job-retry')
            : !box.items.length
              ? emptyState({
                  icon: 'ScrollText',
                  title: 'No print jobs',
                  text: box.status || box.type ? 'No jobs match these filters. Try clearing them.' : 'Kitchen tickets and receipts queued for printing will appear here.',
                })
              : `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Created</th><th>Type</th><th>Station</th><th>Order</th><th>Printer</th><th>Status</th><th>Attempts</th><th class="text-right"></th></tr></thead>
                    <tbody>
                      ${box.items
                        .map((job) => {
                          const meta = PRINT_JOB_STATUS_META[job.status] || PRINT_JOB_STATUS_META.queued;
                          return `<tr>
                            <td class="whitespace-nowrap text-xs">
                              <span class="block font-medium text-ink">${escapeHtml(dateTime(job.createdAt, store.tenant?.timezone))}</span>
                              <span class="text-muted">${escapeHtml(relativeTime(job.createdAt))}</span>
                            </td>
                            <td class="text-sm font-medium text-ink">${escapeHtml(PRINT_JOB_TYPE_META[job.type]?.label || job.type)}</td>
                            <td><span class="badge-neutral">${escapeHtml(STATION_LABELS[job.station] || job.station)}</span></td>
                            <td class="font-mono text-xs text-ink">${escapeHtml(job.orderNumber || '—')}</td>
                            <td class="text-xs text-muted">${escapeHtml(job.printer || '—')}</td>
                            <td>
                              ${statusBadge(meta)}
                              ${job.status === 'failed' && job.lastError ? `<p class="mt-1 max-w-[220px] truncate text-[11px] text-danger-strong" title="${escapeHtml(job.lastError)}">${escapeHtml(job.lastError)}</p>` : ''}
                            </td>
                            <td class="text-xs tabular-nums text-muted">${job.attempts}/${job.maxAttempts}</td>
                            <td class="whitespace-nowrap text-right">
                              <button type="button" class="btn-ghost btn-icon-sm" title="View payload" aria-label="View payload" data-job-view="${escapeHtml(job.id)}">${ic('Eye', 'h-4 w-4')}</button>
                              ${job.status === 'failed' ? `<button type="button" class="btn-secondary btn-sm" data-job-retry-id="${escapeHtml(job.id)}">${ic('RotateCcw', 'h-3.5 w-3.5')}Retry</button>` : ''}
                              ${job.status === 'queued' ? `<button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Cancel job" aria-label="Cancel job" data-job-cancel="${escapeHtml(job.id)}">${ic('X', 'h-4 w-4')}</button>` : ''}
                            </td>
                          </tr>`;
                        })
                        .join('')}
                    </tbody>
                  </table>
                </div>
                ${pagination({ page: box.page, pages: box.pages, total: box.total, onAttr: 'data-job-page' })}`
        }
      </section>
    `;
    panel.querySelector('#pj-status')?.addEventListener('change', (event) => {
      box.status = event.target.value;
      box.page = 1;
      loadJobs(true);
    });
    panel.querySelector('#pj-type')?.addEventListener('change', (event) => {
      box.type = event.target.value;
      box.page = 1;
      loadJobs(true);
    });
    panel.querySelector('#pj-clear')?.addEventListener('click', () => {
      box.status = '';
      box.type = '';
      box.page = 1;
      loadJobs(true);
    });
    panel.querySelector('[data-job-retry]')?.addEventListener('click', () => loadJobs(true));
    panel.querySelectorAll('[data-job-page]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const next = Number(btn.dataset.jobPage);
        if (next >= 1 && next <= box.pages && next !== box.page) {
          box.page = next;
          loadJobs(true);
        }
      }),
    );
    panel.querySelectorAll('[data-job-view]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const job = box.items.find((j) => String(j.id) === btn.dataset.jobView);
        if (job) openJobModal(job);
      }),
    );
    panel.querySelectorAll('[data-job-retry-id]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        btn.disabled = true;
        try {
          await api.post(`/print-jobs/${btn.dataset.jobRetryId}/retry`);
          toast('Print job re-queued', 'success');
          loadJobs();
        } catch (err) {
          if (handleFeatureError(err)) return;
          toast(errorMessage(err), 'error');
          btn.disabled = false;
        }
      }),
    );
    panel.querySelectorAll('[data-job-cancel]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: 'Cancel queued job?',
          message: 'The print job will be removed from the queue and will not be printed.',
          confirmLabel: 'Cancel job',
          cancelLabel: 'Keep queued',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.post(`/print-jobs/${btn.dataset.jobCancel}/cancel`);
          toast('Print job cancelled', 'success');
          loadJobs();
        } catch (err) {
          if (handleFeatureError(err)) return;
          toast(errorMessage(err), 'error');
        }
      }),
    );
  };

  function openJobModal(job) {
    const meta = PRINT_JOB_STATUS_META[job.status] || PRINT_JOB_STATUS_META.queued;
    openModal({
      title: `${PRINT_JOB_TYPE_META[job.type]?.label || 'Print job'}`,
      subtitle: `${job.orderNumber ? `Order ${job.orderNumber} · ` : ''}${STATION_LABELS[job.station] || job.station} · ${dateTime(job.createdAt, store.tenant?.timezone)}`,
      size: 'lg',
      body: `
        <div class="space-y-4">
          <div class="flex flex-wrap items-center gap-2">
            ${statusBadge(meta)}
            <span class="badge-neutral">Attempts ${job.attempts}/${job.maxAttempts}</span>
            ${job.printer ? `<span class="badge-neutral">${ic('Printer', 'mr-1 inline h-3 w-3')}${escapeHtml(job.printer)}</span>` : ''}
            ${job.printedAt ? `<span class="badge-primary">Printed ${escapeHtml(relativeTime(job.printedAt))}</span>` : ''}
          </div>
          ${job.lastError ? inlineAlert(escapeHtml(job.lastError), 'danger') : ''}
          <div>
            <p class="label">Ticket payload (plain text sent to the printer)</p>
            <pre class="max-h-[420px] overflow-auto rounded-xl border border-line bg-white p-4 font-mono text-[11px] leading-relaxed text-slate-800">${escapeHtml(job.payload || '')}</pre>
          </div>
        </div>
      `,
      footer: `<button type="button" class="btn-secondary" data-overlay-close>Close</button>`,
    });
  }

  async function loadJobs(showSpinner = false) {
    const box = state.jobs;
    if (showSpinner) {
      box.loaded = false;
      box.error = '';
      renderJobs();
    }
    try {
      const query = { page: box.page, limit: 20 };
      if (box.status) query.status = box.status;
      if (box.type) query.type = box.type;
      const res = await api.get('/print-jobs', query);
      if (state.destroyed) return;
      box.items = res.jobs || [];
      box.total = res.total || 0;
      box.page = res.page || 1;
      box.pages = res.pages || 1;
      box.error = '';
    } catch (err) {
      if (state.destroyed) return;
      if (handleFeatureError(err)) return;
      box.error = errorMessage(err);
    }
    box.loaded = true;
    if (!state.destroyed) renderJobs();
  }

  // ---------------- Print agents ----------------

  const renderAgents = () => {
    const panel = root.querySelector('#pr-panel');
    if (!panel || state.tab !== 'agents') return;
    const box = state.agents;
    if (!box.loaded && !box.error) {
      panel.innerHTML = `<div class="card">${loadingBlock(3)}</div>`;
      return;
    }
    panel.innerHTML = `
      <div class="mb-4 flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
        <p class="text-sm text-muted">The print agent is a small Node process that runs on the computer connected to your printers, polls this queue and prints tickets. Each agent needs its own token.</p>
        <button type="button" id="agent-add" class="btn-primary btn-sm shrink-0">${ic('Plus', 'h-4 w-4')}New agent token</button>
      </div>
      <section class="card overflow-hidden">
        ${
          box.error
            ? errorBlock(box.error, 'data-ag-retry')
            : !box.items.length
              ? emptyState({
                  icon: 'Cpu',
                  title: 'No print agents connected',
                  text: 'Create a token for the computer that will run the RESTROFLOW print agent, then start it with PRINT_TOKEN set to that token.',
                  action: `<button type="button" class="btn-primary btn-sm" id="agent-add-empty">${ic('Plus', 'h-4 w-4')}New agent token</button>`,
                })
              : `<div class="overflow-x-auto">
                  <table class="data-table">
                    <thead><tr><th>Agent</th><th>Token prefix</th><th>Status</th><th>Last seen</th><th>Created</th><th class="text-right"></th></tr></thead>
                    <tbody>
                      ${box.items
                        .map(
                          (a) => `<tr>
                            <td class="text-sm font-semibold text-ink">${escapeHtml(a.name)}</td>
                            <td class="font-mono text-xs text-muted">${escapeHtml(a.tokenPrefix)}…</td>
                            <td><span class="badge-primary">Active</span></td>
                            <td class="text-xs text-muted">${a.lastSeenAt ? escapeHtml(relativeTime(a.lastSeenAt)) : 'Never connected'}</td>
                            <td class="text-xs text-muted">${escapeHtml(dateTime(a.createdAt, store.tenant?.timezone))}</td>
                            <td class="text-right"><button type="button" class="btn-danger-soft btn-sm" data-agent-revoke="${escapeHtml(a.id)}" data-agent-name="${escapeHtml(a.name)}">${ic('Ban', 'h-3.5 w-3.5')}Revoke</button></td>
                          </tr>`,
                        )
                        .join('')}
                    </tbody>
                  </table>
                </div>`
        }
      </section>
      <div class="mt-4 grid grid-cols-1 gap-4 lg:grid-cols-2">
        <section class="card p-5">
          <h2 class="section-title">How the print agent works</h2>
          <ol class="mt-3 space-y-2 text-sm text-muted">
            <li><span class="font-semibold text-ink">1.</span> Install the printers on the computer (Windows or Linux) and note their system names.</li>
            <li><span class="font-semibold text-ink">2.</span> Add printer entries in the <button type="button" class="link font-semibold" data-goto-tab="printers">Printers</button> tab for each station.</li>
            <li><span class="font-semibold text-ink">3.</span> Create an agent token here and paste it into <code class="kbd">PRINT_TOKEN</code> in <code class="kbd">apps/print-agent/.env</code> (or the root <code class="kbd">.env</code>).</li>
            <li><span class="font-semibold text-ink">4.</span> Start it with <code class="kbd">npm run print-agent</code>. Keep the window open while service is running.</li>
            <li><span class="font-semibold text-ink">5.</span> For testing without a printer, set <code class="kbd">PRINT_COMMAND=simulate</code> — tickets are logged instead of printed.</li>
          </ol>
        </section>
        <section class="card p-5">
          <h2 class="section-title">Example agent environment</h2>
          <pre class="code-block mt-3 !text-[11px]">PRINT_API_URL=${escapeHtml(apiBaseForSnippet())}
PRINT_TOKEN=rfpa_…paste token…
PRINT_AGENT_ID=agent-main-pc
PRINT_STATIONS=kitchen,bar,dessert,other,receipt,qr
# Local testing (no printer): logs tickets to the console
PRINT_COMMAND=simulate
PRINT_ARGS_JSON=["{file}"]
PRINT_SHELL=false</pre>
          <p class="mt-3 text-xs text-muted">Station choices for <code class="kbd">PRINT_STATIONS</code>: kitchen, bar, dessert, other, receipt, qr. Real Windows example: <code class="kbd">PRINT_COMMAND=powershell</code> with <code class="kbd">PRINT_SHELL=true</code> and <code class="kbd">PRINT_ARGS_JSON=["-NoProfile","-Command","Get-Content -Raw -Encoding UTF8 '{file}' | Out-Printer -Name 'Kitchen Printer'"]</code>.</p>
        </section>
      </div>
    `;
    panel.querySelector('[data-ag-retry]')?.addEventListener('click', () => loadAgents(true));
    panel.querySelectorAll('#agent-add, #agent-add-empty').forEach((btn) => btn.addEventListener('click', openAgentModal));
    panel.querySelectorAll('[data-goto-tab]').forEach((btn) =>
      btn.addEventListener('click', () => {
        state.tab = 'printers';
        renderShell();
        renderPanel();
        loadTab();
      }),
    );
    panel.querySelectorAll('[data-agent-revoke]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const ok = await confirmDialog({
          title: `Revoke agent “${btn.dataset.agentName}”?`,
          message: 'The agent will stop printing immediately and any jobs it claims will fail back to the queue. This cannot be undone — create a new token to reconnect.',
          confirmLabel: 'Revoke agent',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.post(`/print-agents/${btn.dataset.agentRevoke}/revoke`);
          toast('Print agent revoked', 'success');
          loadAgents();
        } catch (err) {
          if (handleFeatureError(err)) return;
          toast(errorMessage(err), 'error');
        }
      }),
    );
  };

  const apiBaseForSnippet = () => {
    try {
      return `${window.location.protocol}//${window.location.hostname}:4000`;
    } catch {
      return 'http://localhost:4000';
    }
  };

  function openAgentModal() {
    let createdToken = '';
    let createdName = '';
    openModal({
      title: 'New print agent',
      subtitle: 'Name this agent after the computer it runs on',
      size: 'md',
      body: `
        <form id="agent-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="af-name">Agent name</label>
            <input id="af-name" name="name" class="input" maxlength="120" required placeholder="e.g. Front desk PC" autofocus />
            <p class="hint">Shown in this list so you can recognise which machine is connected.</p>
          </div>
        </form>
        <div id="agent-token-box" class="hidden space-y-4"></div>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close id="agent-cancel">Cancel</button>
        <button type="submit" form="agent-form" id="agent-create" class="btn-primary">Create token</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#agent-form');
        const createBtn = el.querySelector('#agent-create');
        const cancelBtn = el.querySelector('#agent-cancel');
        const tokenBox = el.querySelector('#agent-token-box');
        const nameInput = el.querySelector('#af-name');

        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const name = nameInput.value.trim();
          if (!name) {
            toast('Enter an agent name', 'warning');
            nameInput.focus();
            return;
          }
          setButtonLoading(createBtn, true);
          try {
            const res = await api.post('/print-agents', { name });
            createdToken = res.token;
            createdName = res.agent?.name || name;
            form.classList.add('hidden');
            createBtn.classList.add('hidden');
            cancelBtn.textContent = 'Done';
            tokenBox.classList.remove('hidden');
            tokenBox.innerHTML = `
              ${inlineAlert('Copy this token now — it is shown only once and cannot be recovered later.', 'warning')}
              <div>
                <p class="label">Agent token for ${escapeHtml(createdName)}</p>
                <div class="flex items-stretch gap-2">
                  <code class="code-block flex-1 !py-2.5 !text-xs" id="agent-token-value">${escapeHtml(createdToken)}</code>
                  <button type="button" class="btn-primary btn-sm shrink-0" id="agent-token-copy">${ic('Copy', 'h-4 w-4')}Copy</button>
                </div>
              </div>
              <div>
                <p class="label">Add to <code class="kbd">apps/print-agent/.env</code></p>
                <pre class="code-block !text-[11px]">PRINT_API_URL=${escapeHtml(apiBaseForSnippet())}
PRINT_TOKEN=${escapeHtml(createdToken)}
PRINT_AGENT_ID=agent-${escapeHtml(createdName.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'main')}
PRINT_STATIONS=kitchen,bar,dessert,other,receipt,qr
PRINT_COMMAND=simulate
PRINT_ARGS_JSON=["{file}"]</pre>
                <p class="mt-2 text-xs text-muted">Start the agent with <code class="kbd">npm run print-agent</code>. Replace <code class="kbd">simulate</code> with your real printer command when ready — see the example on the page.</p>
              </div>
              <button type="button" class="btn-secondary btn-sm" id="agent-token-copy-env">${ic('Copy', 'h-4 w-4')}Copy env block</button>
            `;
            tokenBox.querySelector('#agent-token-copy').addEventListener('click', () => copyToClipboard(createdToken, 'Token copied to clipboard'));
            tokenBox.querySelector('#agent-token-copy-env').addEventListener('click', () => {
              const block = tokenBox.querySelector('pre').textContent;
              copyToClipboard(block, 'Environment block copied');
            });
            loadAgents();
          } catch (err) {
            if (handleFeatureError(err)) {
              close();
              return;
            }
            toast(errorMessage(err), 'error');
          } finally {
            setButtonLoading(createBtn, false);
          }
        });
      },
    });
  }

  async function loadAgents(showSpinner = false) {
    if (showSpinner) {
      state.agents.loaded = false;
      state.agents.error = '';
      renderAgents();
    }
    try {
      const res = await api.get('/print-agents');
      if (state.destroyed) return;
      state.agents.items = res.agents || [];
      state.agents.error = '';
    } catch (err) {
      if (state.destroyed) return;
      if (handleFeatureError(err)) return;
      state.agents.error = errorMessage(err);
    }
    state.agents.loaded = true;
    if (!state.destroyed) renderAgents();
  }

  // ---------------- Tabs ----------------

  const renderPanel = () => {
    if (state.tab === 'printers') renderPrinters();
    else if (state.tab === 'jobs') renderJobs();
    else renderAgents();
  };

  const loadTab = (showSpinner = false) => {
    if (state.tab === 'printers') return loadPrinters(showSpinner);
    if (state.tab === 'jobs') return loadJobs(showSpinner);
    return loadAgents(showSpinner);
  };

  renderShell();
  renderPanel();
  loadTab();

  const offLive = reloadOn(['print:job'], () => {
    if (state.featureBlocked) return;
    if (state.tab === 'jobs') loadJobs();
    else if (state.tab === 'printers') loadPrinters();
    else loadAgents();
  }, 800);

  return () => {
    state.destroyed = true;
    offLive();
  };
}
