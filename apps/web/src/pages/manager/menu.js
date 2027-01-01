import { api, errorMessage } from '../../lib/api.js';
import { store } from '../../lib/store.js';
import { ic } from '../../lib/icons.js';
import {
  escapeHtml,
  money,
  minorToInput,
  parseMoneyToMinor,
  STATION_META,
} from '../../lib/format.js';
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
  formValues,
} from '../../components/ui.js';
import { currency, safeImage, branchName } from '../../lib/helpers.js';

const TABS = [
  { key: 'products', label: 'Products', icon: 'UtensilsCrossed' },
  { key: 'categories', label: 'Categories', icon: 'Tags' },
];

const STATIONS = ['kitchen', 'bar', 'dessert', 'other'];

export default function managerMenuPage({ root }) {
  const state = {
    tab: 'products',
    products: [],
    categories: [],
    loaded: false,
    error: '',
    search: '',
    categoryFilter: '',
    statusFilter: '',
    destroyed: false,
  };

  const filteredProducts = () => {
    const term = state.search.trim().toLowerCase();
    return state.products.filter((p) => {
      if (state.categoryFilter && String(p.category) !== state.categoryFilter) return false;
      if (state.statusFilter === 'active' && !p.isActive) return false;
      if (state.statusFilter === 'inactive' && p.isActive) return false;
      if (term && !`${p.name} ${p.description || ''} ${p.categoryName || ''}`.toLowerCase().includes(term)) return false;
      return true;
    });
  };

  const renderShell = () => {
    root.innerHTML = `
      ${pageHeader({
        title: 'Menu',
        subtitle: `${store.tenant?.name || 'Restaurant'} · categories, products, prices and availability`,
        actions: `
          <button type="button" id="menu-add-category" class="btn-secondary btn-sm">${ic('Plus', 'h-4 w-4')}Category</button>
          <button type="button" id="menu-add-product" class="btn-primary btn-sm">${ic('Plus', 'h-4 w-4')}Product</button>
        `,
      })}
      <div class="mb-4 flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
        <div class="segmented no-scrollbar max-w-full overflow-x-auto" id="menu-tabs">
          ${TABS.map((t) => `<button type="button" class="segment ${state.tab === t.key ? 'active' : ''}" data-tab="${t.key}">${ic(t.icon, 'h-3.5 w-3.5')}${escapeHtml(t.label)}</button>`).join('')}
        </div>
        <div id="menu-toolbar" class="flex flex-wrap items-center gap-2"></div>
      </div>
      <div id="menu-body"></div>
    `;
    root.querySelector('#menu-add-product').addEventListener('click', () => openProductModal(null));
    root.querySelector('#menu-add-category').addEventListener('click', () => openCategoryModal(null));
    root.querySelector('#menu-tabs').addEventListener('click', (event) => {
      const btn = event.target.closest('[data-tab]');
      if (!btn || btn.dataset.tab === state.tab) return;
      state.tab = btn.dataset.tab;
      root.querySelectorAll('#menu-tabs [data-tab]').forEach((b) => b.classList.toggle('active', b === btn));
      renderToolbar();
      renderBody();
    });
  };

  const renderToolbar = () => {
    const bar = root.querySelector('#menu-toolbar');
    if (!bar) return;
    if (state.tab !== 'products') {
      bar.innerHTML = '';
      return;
    }
    bar.innerHTML = `
      <div class="relative">
        <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">${ic('Search', 'h-4 w-4')}</span>
        <input id="menu-search" type="search" class="input pl-9 sm:w-56" placeholder="Search products…" value="${escapeHtml(state.search)}" aria-label="Search products" />
      </div>
      <select id="menu-cat-filter" class="select sm:w-44" aria-label="Filter by category">
        <option value="">All categories</option>
        ${state.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${state.categoryFilter === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}${c.isActive ? '' : ' (off)'}</option>`).join('')}
      </select>
      <select id="menu-status-filter" class="select sm:w-36" aria-label="Filter by status">
        <option value="" ${state.statusFilter === '' ? 'selected' : ''}>All statuses</option>
        <option value="active" ${state.statusFilter === 'active' ? 'selected' : ''}>Active</option>
        <option value="inactive" ${state.statusFilter === 'inactive' ? 'selected' : ''}>Inactive</option>
      </select>
    `;
    bar.querySelector('#menu-search').addEventListener('input', (event) => {
      state.search = event.target.value;
      renderBody();
    });
    bar.querySelector('#menu-cat-filter').addEventListener('change', (event) => {
      state.categoryFilter = event.target.value;
      renderBody();
    });
    bar.querySelector('#menu-status-filter').addEventListener('change', (event) => {
      state.statusFilter = event.target.value;
      renderBody();
    });
  };

  const thumb = (product, size = 'h-16 w-16') => {
    const src = safeImage(product.imageUrl);
    if (src) return `<img src="${escapeHtml(src)}" alt="" class="${size} shrink-0 rounded-xl border border-line object-cover" loading="lazy" />`;
    return `<span class="${size} flex shrink-0 items-center justify-center rounded-xl border border-line bg-surface2 text-subtle">${ic('UtensilsCrossed', 'h-6 w-6')}</span>`;
  };

  const branchSummary = (product) => {
    if (!product.branches?.length) return 'All branches';
    return product.branches.map((id) => branchName(id)).join(', ');
  };

  const renderProductsBody = () => {
    const cur = currency();
    const list = filteredProducts();
    if (!state.products.length) {
      return `<div class="card">${emptyState({
        icon: 'UtensilsCrossed',
        title: 'Your menu is empty',
        text: state.categories.length ? 'Add your first product so guests can order from the QR menu.' : 'Start by creating a category, then add products with prices and stations.',
        action: state.categories.length
          ? `<button type="button" class="btn-primary btn-sm" id="menu-empty-add-product">${ic('Plus', 'h-4 w-4')}Add product</button>`
          : `<button type="button" class="btn-primary btn-sm" id="menu-empty-add-category">${ic('Plus', 'h-4 w-4')}Add category</button>`,
      })}</div>`;
    }
    if (!list.length) {
      return `<div class="card">${emptyState({
        icon: 'Search',
        title: 'No products match these filters',
        text: 'Try a different search term or clear the category and status filters.',
        action: `<button type="button" class="btn-secondary btn-sm" id="menu-clear-filters">Clear filters</button>`,
      })}</div>`;
    }
    return `
      <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 2xl:grid-cols-3">
        ${list
          .map((p) => {
            const station = STATION_META[p.station] || STATION_META.other;
            const available = p.isActive && (p.branches?.length ? p.branches.includes(store.branchId) : true);
            return `<article class="card flex flex-col">
              <div class="flex gap-3.5 p-4">
                ${thumb(p)}
                <div class="min-w-0 flex-1">
                  <div class="flex items-start justify-between gap-2">
                    <h3 class="truncate text-sm font-semibold text-ink">${escapeHtml(p.name)}</h3>
                    <span class="shrink-0 font-semibold tabular-nums text-ink">${escapeHtml(money(p.priceMinor, cur))}</span>
                  </div>
                  <p class="mt-0.5 text-xs text-muted">${escapeHtml(p.categoryName || 'Uncategorised')}</p>
                  ${p.description ? `<p class="mt-1.5 line-clamp-2 text-xs text-muted">${escapeHtml(p.description)}</p>` : ''}
                  <div class="mt-2.5 flex flex-wrap items-center gap-1.5">
                    <span class="badge-neutral">${escapeHtml(station.label)}</span>
                    ${p.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Inactive</span>'}
                    ${!available && p.isActive ? '<span class="badge-warning">Not at this branch</span>' : ''}
                  </div>
                </div>
              </div>
              <div class="mt-auto flex items-center justify-between gap-2 border-t border-line bg-surface2/40 px-4 py-2.5">
                <span class="min-w-0 truncate text-[11px] text-muted" title="${escapeHtml(branchSummary(p))}">${ic('Building2', 'mr-1 inline h-3 w-3 align-[-2px]')}${escapeHtml(branchSummary(p))}</span>
                <span class="flex shrink-0 items-center gap-1">
                  <button type="button" class="btn-ghost btn-icon-sm" title="Edit product" aria-label="Edit ${escapeHtml(p.name)}" data-product-edit="${escapeHtml(p.id)}">${ic('Pencil', 'h-4 w-4')}</button>
                  <button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Delete product" aria-label="Delete ${escapeHtml(p.name)}" data-product-del="${escapeHtml(p.id)}">${ic('Trash2', 'h-4 w-4')}</button>
                </span>
              </div>
            </article>`;
          })
          .join('')}
      </div>
    `;
  };

  const renderCategoriesBody = () => {
    if (!state.categories.length) {
      return `<div class="card">${emptyState({
        icon: 'Tags',
        title: 'No categories yet',
        text: 'Categories group your menu on the customer QR page, like Starters, Mains or Drinks.',
        action: `<button type="button" class="btn-primary btn-sm" id="menu-empty-add-category">${ic('Plus', 'h-4 w-4')}Add category</button>`,
      })}</div>`;
    }
    const counts = new Map();
    for (const p of state.products) {
      const key = String(p.category);
      counts.set(key, (counts.get(key) || 0) + 1);
    }
    return `
      <section class="card overflow-hidden">
        <div class="overflow-x-auto">
          <table class="data-table">
            <thead><tr><th>Category</th><th class="text-right">Products</th><th class="text-right">Sort</th><th>Status</th><th class="text-right"></th></tr></thead>
            <tbody>
              ${state.categories
                .map(
                  (c) => `<tr>
                    <td>
                      <p class="text-sm font-semibold text-ink">${escapeHtml(c.name)}</p>
                      ${c.description ? `<p class="mt-0.5 max-w-md truncate text-xs text-muted">${escapeHtml(c.description)}</p>` : ''}
                    </td>
                    <td class="text-right tabular-nums text-muted">${counts.get(String(c.id)) || 0}</td>
                    <td class="text-right tabular-nums text-muted">${c.sortOrder ?? 0}</td>
                    <td>${c.isActive ? '<span class="badge-primary">Active</span>' : '<span class="badge-neutral">Hidden</span>'}</td>
                    <td class="whitespace-nowrap text-right">
                      <button type="button" class="btn-ghost btn-icon-sm" title="Edit category" aria-label="Edit ${escapeHtml(c.name)}" data-category-edit="${escapeHtml(c.id)}">${ic('Pencil', 'h-4 w-4')}</button>
                      <button type="button" class="btn-ghost btn-icon-sm text-danger-strong" title="Delete category" aria-label="Delete ${escapeHtml(c.name)}" data-category-del="${escapeHtml(c.id)}">${ic('Trash2', 'h-4 w-4')}</button>
                    </td>
                  </tr>`,
                )
                .join('')}
            </tbody>
          </table>
        </div>
      </section>
    `;
  };

  const renderBody = () => {
    const body = root.querySelector('#menu-body');
    if (!body) return;
    if (!state.loaded && !state.error) {
      body.innerHTML = `<div class="card">${loadingBlock(5)}</div>`;
      return;
    }
    if (state.error) {
      body.innerHTML = `<div class="card">${errorBlock(state.error, 'data-menu-retry')}</div>`;
      body.querySelector('[data-menu-retry]')?.addEventListener('click', () => load(true));
      return;
    }
    body.innerHTML = state.tab === 'products' ? renderProductsBody() : renderCategoriesBody();

    body.querySelectorAll('#menu-empty-add-product').forEach((btn) => btn.addEventListener('click', () => openProductModal(null)));
    body.querySelectorAll('#menu-empty-add-category').forEach((btn) => btn.addEventListener('click', () => openCategoryModal(null)));
    body.querySelector('#menu-clear-filters')?.addEventListener('click', () => {
      state.search = '';
      state.categoryFilter = '';
      state.statusFilter = '';
      renderToolbar();
      renderBody();
    });
    body.querySelectorAll('[data-product-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const product = state.products.find((p) => String(p.id) === btn.dataset.productEdit);
        if (product) openProductModal(product);
      }),
    );
    body.querySelectorAll('[data-product-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const product = state.products.find((p) => String(p.id) === btn.dataset.productDel);
        if (!product) return;
        const ok = await confirmDialog({
          title: `Delete “${product.name}”?`,
          message: 'This removes the product from your menu. Products that appear in past orders cannot be deleted — disable them instead.',
          confirmLabel: 'Delete product',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.del(`/products/${product.id}`);
          toast('Product deleted', 'success');
          load();
        } catch (err) {
          toast(errorMessage(err), 'error', { duration: 5000 });
        }
      }),
    );
    body.querySelectorAll('[data-category-edit]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const category = state.categories.find((c) => String(c.id) === btn.dataset.categoryEdit);
        if (category) openCategoryModal(category);
      }),
    );
    body.querySelectorAll('[data-category-del]').forEach((btn) =>
      btn.addEventListener('click', async () => {
        const category = state.categories.find((c) => String(c.id) === btn.dataset.categoryDel);
        if (!category) return;
        const ok = await confirmDialog({
          title: `Delete “${category.name}”?`,
          message: 'Categories that still contain products cannot be deleted. Move or delete those products first.',
          confirmLabel: 'Delete category',
          tone: 'danger',
        });
        if (!ok) return;
        try {
          await api.del(`/categories/${category.id}`);
          toast('Category deleted', 'success');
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
      renderBody();
    }
    try {
      const res = await api.get('/products', { includeInactive: 1 });
      if (state.destroyed) return;
      state.products = res.products || [];
      state.categories = res.categories || [];
      state.error = '';
      if (state.categoryFilter && !state.categories.some((c) => String(c.id) === state.categoryFilter)) state.categoryFilter = '';
    } catch (err) {
      if (state.destroyed) return;
      state.error = errorMessage(err);
    }
    state.loaded = true;
    if (state.destroyed) return;
    renderToolbar();
    renderBody();
  }

  function openCategoryModal(category) {
    const isEdit = Boolean(category);
    openModal({
      title: isEdit ? 'Edit category' : 'Add category',
      subtitle: 'Categories order the sections guests see on the QR menu',
      size: 'md',
      body: `
        <form id="category-form" class="space-y-4" novalidate>
          <div>
            <label class="label" for="cf-name">Name</label>
            <input id="cf-name" name="name" class="input" maxlength="80" required placeholder="e.g. Drinks" value="${escapeHtml(category?.name || '')}" />
          </div>
          <div>
            <label class="label" for="cf-desc">Description (optional)</label>
            <input id="cf-desc" name="description" class="input" maxlength="300" placeholder="Short line shown under the section title" value="${escapeHtml(category?.description || '')}" />
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label class="label" for="cf-sort">Sort order</label>
              <input id="cf-sort" name="sortOrder" type="number" class="input" min="-1000" max="1000" step="1" value="${escapeHtml(String(category?.sortOrder ?? 0))}" />
              <p class="hint">Lower numbers appear first.</p>
            </div>
            <div class="flex items-end pb-1">
              <label class="flex items-center gap-2.5 text-sm text-ink">
                <input type="checkbox" name="isActive" class="checkbox" ${!isEdit || category?.isActive ? 'checked' : ''} />
                Visible on the menu
              </label>
            </div>
          </div>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="category-form" id="category-save" class="btn-primary">${isEdit ? 'Save changes' : 'Add category'}</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#category-form');
        const saveBtn = el.querySelector('#category-save');
        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          const values = formValues(form);
          const sortOrder = Number.parseInt(values.sortOrder || '0', 10);
          if (!values.name) {
            toast('Category name is required', 'warning');
            return;
          }
          const payload = {
            name: values.name,
            description: values.description || '',
            sortOrder: Number.isFinite(sortOrder) ? Math.max(-1000, Math.min(1000, sortOrder)) : 0,
            isActive: Boolean(values.isActive),
          };
          setButtonLoading(saveBtn, true);
          try {
            if (isEdit) await api.patch(`/categories/${category.id}`, payload);
            else await api.post('/categories', payload);
            toast(isEdit ? 'Category updated' : 'Category added', 'success');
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

  function openProductModal(product) {
    const isEdit = Boolean(product);
    const cur = currency();
    if (!state.categories.length) {
      toast('Create a category first, then add products to it', 'warning');
      openCategoryModal(null);
      return;
    }
    const branches = store.branches || [];
    let imageUrl = product?.imageUrl || '';
    let uploading = false;

    const previewHtml = (url) => {
      const src = safeImage(url);
      return src
        ? `<img src="${escapeHtml(src)}" alt="Product image preview" class="h-20 w-20 rounded-xl border border-line object-cover" />`
        : `<span class="flex h-20 w-20 items-center justify-center rounded-xl border border-dashed border-linestrong bg-surface2 text-subtle">${ic('Image', 'h-6 w-6')}</span>`;
    };

    openModal({
      title: isEdit ? 'Edit product' : 'Add product',
      subtitle: 'Prices are stored in minor units — enter the menu price shown to guests',
      size: 'lg',
      body: `
        <form id="product-form" class="space-y-4" novalidate>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div class="sm:col-span-2">
              <label class="label" for="pf-name">Name</label>
              <input id="pf-name" name="name" class="input" maxlength="120" required placeholder="e.g. Grilled tilapia" value="${escapeHtml(product?.name || '')}" />
            </div>
            <div>
              <label class="label" for="pf-price">Price (${escapeHtml(cur)})</label>
              <input id="pf-price" name="price" class="input" inputmode="decimal" required placeholder="0.00" value="${isEdit ? escapeHtml(minorToInput(product.priceMinor)) : ''}" />
            </div>
          </div>
          <div class="grid grid-cols-1 gap-4 sm:grid-cols-3">
            <div>
              <label class="label" for="pf-category">Category</label>
              <select id="pf-category" name="categoryId" class="select">
                ${state.categories.map((c) => `<option value="${escapeHtml(c.id)}" ${String(product?.category) === String(c.id) ? 'selected' : ''}>${escapeHtml(c.name)}${c.isActive ? '' : ' (hidden)'}</option>`).join('')}
              </select>
            </div>
            <div>
              <label class="label" for="pf-station">Prep station</label>
              <select id="pf-station" name="station" class="select">
                ${STATIONS.map((s) => `<option value="${s}" ${(product?.station || 'kitchen') === s ? 'selected' : ''}>${escapeHtml(STATION_META[s]?.label || s)}</option>`).join('')}
              </select>
              <p class="hint">Routes kitchen tickets to the right station screen.</p>
            </div>
            <div>
              <label class="label" for="pf-sort">Sort order</label>
              <input id="pf-sort" name="sortOrder" type="number" class="input" min="-1000" max="1000" step="1" value="${escapeHtml(String(product?.sortOrder ?? 0))}" />
            </div>
          </div>
          <div>
            <label class="label" for="pf-desc">Description (optional)</label>
            <textarea id="pf-desc" name="description" class="textarea" rows="2" maxlength="500" placeholder="Ingredients or short description for guests">${escapeHtml(product?.description || '')}</textarea>
          </div>
          <div>
            <span class="label">Product image (optional)</span>
            <div class="flex items-center gap-4">
              <div id="pf-preview">${previewHtml(imageUrl)}</div>
              <div class="min-w-0 flex-1">
                <div class="flex flex-wrap items-center gap-2">
                  <label class="btn-secondary btn-sm cursor-pointer" for="pf-file">
                    ${ic('Upload', 'h-4 w-4')}<span id="pf-file-label">${imageUrl ? 'Replace image' : 'Upload image'}</span>
                    <input id="pf-file" type="file" accept="image/png,image/jpeg,image/webp,image/gif" class="sr-only" />
                  </label>
                  <button type="button" id="pf-remove-image" class="btn-ghost btn-sm ${imageUrl ? '' : 'hidden'}">${ic('Trash2', 'h-4 w-4')}Remove</button>
                </div>
                <p class="hint">PNG, JPEG, WEBP or GIF, up to 2 MB. Stored on your API server under /uploads.</p>
              </div>
            </div>
          </div>
          <div class="rounded-xl border border-line bg-surface2/50 px-3.5 py-3">
            <p class="text-sm font-medium text-ink">Available at branches</p>
            <p class="mt-0.5 text-xs text-muted">Leave every box unchecked to offer this product at all branches, including new ones.</p>
            <div class="mt-2.5 grid grid-cols-1 gap-2 sm:grid-cols-2">
              ${branches
                .map((b) => {
                  const checked = product?.branches?.includes(String(b.id));
                  return `<label class="flex items-center gap-2.5 text-sm text-ink">
                    <input type="checkbox" name="branches" value="${escapeHtml(b.id)}" class="checkbox" ${checked ? 'checked' : ''} />
                    <span class="truncate">${escapeHtml(b.name)}</span>
                  </label>`;
                })
                .join('')}
            </div>
          </div>
          <label class="flex items-center gap-2.5 text-sm text-ink">
            <input type="checkbox" name="isActive" class="checkbox" ${!isEdit || product?.isActive ? 'checked' : ''} />
            Active (visible and orderable)
          </label>
        </form>
      `,
      footer: `
        <button type="button" class="btn-secondary" data-overlay-close>Cancel</button>
        <button type="submit" form="product-form" id="product-save" class="btn-primary">${isEdit ? 'Save changes' : 'Add product'}</button>
      `,
      onMount: ({ el, close }) => {
        const form = el.querySelector('#product-form');
        const saveBtn = el.querySelector('#product-save');
        const fileInput = el.querySelector('#pf-file');
        const fileLabel = el.querySelector('#pf-file-label');
        const preview = el.querySelector('#pf-preview');
        const removeBtn = el.querySelector('#pf-remove-image');
        const nameInput = el.querySelector('#pf-name');

        const syncImageUi = () => {
          preview.innerHTML = previewHtml(imageUrl);
          fileLabel.textContent = imageUrl ? 'Replace image' : 'Upload image';
          removeBtn.classList.toggle('hidden', !imageUrl);
        };

        fileInput.addEventListener('change', async () => {
          const file = fileInput.files?.[0];
          if (!file) return;
          if (file.size > 2 * 1024 * 1024) {
            toast('Image must be 2 MB or smaller', 'warning');
            fileInput.value = '';
            return;
          }
          const fd = new FormData();
          fd.append('image', file);
          uploading = true;
          fileLabel.textContent = 'Uploading…';
          try {
            const res = await api.upload('/products/upload-image', fd);
            imageUrl = res.url || '';
            syncImageUi();
            toast('Image uploaded', 'success', { duration: 1800 });
          } catch (err) {
            toast(errorMessage(err), 'error');
            fileLabel.textContent = imageUrl ? 'Replace image' : 'Upload image';
          } finally {
            uploading = false;
            fileInput.value = '';
          }
        });

        removeBtn.addEventListener('click', () => {
          imageUrl = '';
          syncImageUi();
        });

        form.addEventListener('submit', async (event) => {
          event.preventDefault();
          if (uploading) {
            toast('Wait for the image upload to finish', 'warning');
            return;
          }
          const values = formValues(form);
          if (!values.name) {
            toast('Product name is required', 'warning');
            nameInput.focus();
            return;
          }
          const rawPrice = String(values.price ?? '').trim();
          if (!/^\d+([.,]\d{1,2})?$/.test(rawPrice)) {
            toast('Enter a valid price like 4.50', 'warning');
            el.querySelector('#pf-price').focus();
            return;
          }
          const priceMinor = parseMoneyToMinor(rawPrice.replace(',', '.'));
          if (priceMinor > 100000000) {
            toast('Price is too large', 'warning');
            return;
          }
          const sortOrder = Number.parseInt(values.sortOrder || '0', 10);
          const branchIds = [...form.querySelectorAll('input[name="branches"]:checked')].map((input) => input.value);
          const payload = {
            name: values.name,
            categoryId: values.categoryId,
            priceMinor,
            station: values.station || 'kitchen',
            description: values.description || '',
            imageUrl,
            sortOrder: Number.isFinite(sortOrder) ? Math.max(-1000, Math.min(1000, sortOrder)) : 0,
            isActive: Boolean(values.isActive),
            branches: branchIds,
          };
          setButtonLoading(saveBtn, true);
          try {
            if (isEdit) await api.patch(`/products/${product.id}`, payload);
            else await api.post('/products', payload);
            toast(isEdit ? 'Product updated' : 'Product added', 'success');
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

  renderShell();
  renderToolbar();
  renderBody();
  load();

  return () => {
    state.destroyed = true;
  };
}
