import { api, errorMessage } from '../../lib/api.js';
import { getTheme, toggleTheme } from '../../lib/store.js';
import { ic, logoSvg } from '../../lib/icons.js';
import { money, escapeHtml, pctFromBps } from '../../lib/format.js';
import { toast, openModal, openDrawer, setButtonLoading, inlineAlert } from '../../components/ui.js';

function safeImage(url) {
  const value = String(url || '');
  if (/^\/(?!\/)/.test(value) || /^https?:\/\//i.test(value)) return value;
  return '';
}

function storageKey(qrCode) {
  return `rf_cart_${qrCode}`;
}

function loadStoredCart(qrCode, productIds) {
  try {
    const raw = localStorage.getItem(storageKey(qrCode));
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter((entry) => entry && productIds.has(String(entry.productId)) && Number(entry.quantity) > 0);
  } catch {
    return [];
  }
}

export default function menuPage({ root, params, navigate }) {
  const qrCode = params.qrCode || '';
  const cleanupFns = [];
  let data = null;
  let currency = 'USD';
  let activeCategory = 'all';
  let search = '';
  let cart = new Map();
  let cartDrawer = null;

  root.innerHTML = `
    <div class="min-h-screen bg-bg">
      <div class="mx-auto max-w-5xl px-4 py-10 sm:px-6">
        <div class="card card-pad mx-auto max-w-md space-y-4">
          <div class="skeleton h-12 w-12 rounded-2xl"></div>
          <div class="skeleton h-5 w-2/3"></div>
          <div class="skeleton h-4 w-1/2"></div>
          <div class="grid grid-cols-2 gap-3 pt-2">
            <div class="skeleton h-32"></div>
            <div class="skeleton h-32"></div>
            <div class="skeleton h-32"></div>
            <div class="skeleton h-32"></div>
          </div>
        </div>
      </div>
    </div>
  `;

  const renderFatal = (title, message, icon = 'QrCode') => {
    root.innerHTML = `
      <div class="flex min-h-screen items-center justify-center bg-bg bg-grid px-4 py-10">
        <div class="w-full max-w-sm animate-slide-up text-center">
          <div class="mx-auto mb-5 w-fit">${logoSvg(40)}</div>
          <div class="card card-pad">
            <div class="mx-auto mb-4 flex h-14 w-14 items-center justify-center rounded-2xl bg-surface2 text-muted">${ic(icon, 'h-7 w-7')}</div>
            <h1 class="text-lg font-bold text-ink">${escapeHtml(title)}</h1>
            <p class="mt-2 text-sm leading-relaxed text-muted">${escapeHtml(message)}</p>
            <button type="button" id="menu-retry" class="btn-secondary mt-5 w-full">${ic('RefreshCw', 'h-4 w-4')}Try again</button>
          </div>
        </div>
      </div>
    `;
    root.querySelector('#menu-retry')?.addEventListener('click', () => load());
  };

  const productById = () => new Map((data?.products || []).map((p) => [String(p.id), p]));

  const persistCart = () => {
    try {
      localStorage.setItem(storageKey(qrCode), JSON.stringify([...cart.values()]));
    } catch {
      // ignore storage errors
    }
  };

  const cartLines = () => [...cart.values()];
  const cartCount = () => cartLines().reduce((sum, line) => sum + line.quantity, 0);
  const cartSubtotal = () => cartLines().reduce((sum, line) => sum + line.priceMinor * line.quantity, 0);
  const totals = () => {
    const subtotalMinor = cartSubtotal();
    const taxRateBps = data?.tenant?.taxRateBps || 0;
    const taxMinor = Math.round((subtotalMinor * taxRateBps) / 10000);
    return { subtotalMinor, taxRateBps, taxMinor, totalMinor: subtotalMinor + taxMinor };
  };

  const cartBadgeFor = (id) => {
    const line = cart.get(String(id));
    if (!line) return '';
    return `<span class="absolute right-2 top-2 flex h-6 min-w-6 items-center justify-center rounded-full bg-primary px-1.5 text-xs font-bold text-white shadow">${line.quantity}</span>`;
  };

  const productCard = (product) => {
    const img = safeImage(product.imageUrl);
    const accent = data?.tenant?.brandColor || '#10B981';
    return `<article class="group card flex cursor-pointer flex-col overflow-hidden text-left transition duration-200 hover:-translate-y-0.5 hover:shadow-lift" data-product="${escapeHtml(product.id)}" role="button" tabindex="0" aria-label="${escapeHtml(product.name)}, ${escapeHtml(money(product.priceMinor, currency))}">
      <div class="relative aspect-[16/10] overflow-hidden bg-surface2">
        ${
          img
            ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(product.name)}" loading="lazy" class="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]" onerror="this.style.display='none'; this.nextElementSibling.style.display='flex';" />
               <div style="display:none;background:linear-gradient(135deg, ${escapeHtml(accent)}22, ${escapeHtml(accent)}55)" class="absolute inset-0 items-center justify-center text-primary-strong">${ic('UtensilsCrossed', 'h-9 w-9')}</div>`
            : `<div class="flex h-full w-full items-center justify-center" style="background:linear-gradient(135deg, ${escapeHtml(accent)}22, ${escapeHtml(accent)}55)"><span class="text-primary-strong">${ic('UtensilsCrossed', 'h-9 w-9')}</span></div>`
        }
        <div data-badge="${escapeHtml(product.id)}">${cartBadgeFor(product.id)}</div>
      </div>
      <div class="flex flex-1 flex-col p-3.5">
        <div class="flex items-start justify-between gap-2">
          <h3 class="text-sm font-semibold leading-snug text-ink">${escapeHtml(product.name)}</h3>
          <span class="mt-0.5 flex h-7 w-7 shrink-0 items-center justify-center rounded-lg bg-primary-soft text-primary-strong transition group-hover:bg-primary group-hover:text-white">${ic('Plus', 'h-4 w-4')}</span>
        </div>
        ${product.description ? `<p class="mt-1.5 line-clamp-2 text-xs leading-relaxed text-muted">${escapeHtml(product.description)}</p>` : ''}
        <p class="mt-3 text-sm font-bold tabular-nums text-ink">${escapeHtml(money(product.priceMinor, currency))}</p>
      </div>
    </article>`;
  };

  const renderProducts = () => {
    const container = root.querySelector('#menu-products');
    const countEl = root.querySelector('#menu-count');
    if (!container) return;
    const products = data.products;
    const q = search.trim().toLowerCase();
    let visible = products.filter((p) => {
      if (activeCategory !== 'all' && String(p.categoryId) !== String(activeCategory)) return false;
      if (!q) return true;
      return p.name.toLowerCase().includes(q) || (p.description || '').toLowerCase().includes(q);
    });
    if (countEl) countEl.textContent = `${visible.length} ${visible.length === 1 ? 'dish' : 'dishes'}`;
    if (!visible.length) {
      container.innerHTML = `<div class="card col-span-full">
        <div class="empty-state">
          <div class="empty-icon">${ic('Search', 'h-6 w-6')}</div>
          <h3 class="text-sm font-semibold text-ink">No dishes match your search</h3>
          <p class="mt-1 text-sm text-muted">Try a different keyword or pick another category.</p>
          <button type="button" id="clear-filters" class="btn-secondary btn-sm mt-4">Clear filters</button>
        </div>
      </div>`;
      container.querySelector('#clear-filters')?.addEventListener('click', () => {
        search = '';
        activeCategory = 'all';
        const input = root.querySelector('#menu-search');
        if (input) input.value = '';
        renderCategoryTabs();
        renderProducts();
      });
      return;
    }
    if (activeCategory === 'all' && !q) {
      container.innerHTML = data.categories
        .map((category) => {
          const items = visible.filter((p) => String(p.categoryId) === String(category.id));
          if (!items.length) return '';
          return `<section class="col-span-full">
            <div class="mb-3 flex items-end justify-between gap-3">
              <div>
                <h2 class="text-base font-bold tracking-tight text-ink">${escapeHtml(category.name)}</h2>
                ${category.description ? `<p class="mt-0.5 text-xs text-muted">${escapeHtml(category.description)}</p>` : ''}
              </div>
              <span class="text-xs font-medium text-subtle">${items.length} ${items.length === 1 ? 'item' : 'items'}</span>
            </div>
            <div class="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">${items.map(productCard).join('')}</div>
          </section>`;
        })
        .join('');
      return;
    }
    container.innerHTML = `<div class="col-span-full grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">${visible.map(productCard).join('')}</div>`;
  };

  const renderCategoryTabs = () => {
    const wrap = root.querySelector('#menu-categories');
    if (!wrap) return;
    const tabs = [{ id: 'all', name: 'All' }, ...data.categories];
    wrap.innerHTML = tabs
      .map(
        (cat) => `<button type="button" data-category="${escapeHtml(cat.id)}" class="shrink-0 rounded-full border px-3.5 py-1.5 text-sm font-medium transition ${
          String(activeCategory) === String(cat.id) ? 'border-primary bg-primary text-white shadow-soft' : 'border-line bg-surface text-muted hover:border-linestrong hover:text-ink'
        }">${escapeHtml(cat.name)}</button>`,
      )
      .join('');
  };

  const updateCartIndicators = () => {
    const count = cartCount();
    const bar = root.querySelector('#cart-bar');
    if (bar) {
      if (!count) {
        bar.classList.add('hidden');
      } else {
        bar.classList.remove('hidden');
        const t = totals();
        const countEl = bar.querySelector('[data-cart-count]');
        if (countEl) countEl.textContent = `${count} ${count === 1 ? 'item' : 'items'} · ${money(t.totalMinor, currency)}`;
      }
    }
    if (data) {
      data.products.forEach((p) => {
        const slot = root.querySelector(`[data-badge="${CSS.escape(String(p.id))}"]`);
        if (slot) slot.innerHTML = cartBadgeFor(p.id);
      });
    }
  };

  const updateLineBadgeInProducts = (productId) => {
    const slot = root.querySelector(`[data-badge="${CSS.escape(String(productId))}"]`);
    if (slot) slot.innerHTML = cartBadgeFor(productId);
    updateCartIndicators();
  };

  /* ---------- Product sheet ---------- */

  const openProductSheet = (productId) => {
    const product = productById().get(String(productId));
    if (!product) return;
    const existing = cart.get(String(product.id));
    let qty = existing?.quantity || 1;
    let notes = existing?.notes || '';
    const allowNotes = data.tenant.orderSettings?.allowNotes !== false;
    const img = safeImage(product.imageUrl);
    const accent = data.tenant.brandColor || '#10B981';

    const body = `
      <div class="space-y-4">
        <div class="relative aspect-[16/9] overflow-hidden rounded-2xl bg-surface2">
          ${
            img
              ? `<img src="${escapeHtml(img)}" alt="${escapeHtml(product.name)}" class="h-full w-full object-cover" />`
              : `<div class="flex h-full w-full items-center justify-center" style="background:linear-gradient(135deg, ${escapeHtml(accent)}22, ${escapeHtml(accent)}55)"><span class="text-primary-strong">${ic('UtensilsCrossed', 'h-12 w-12')}</span></div>`
          }
        </div>
        <div>
          <div class="flex items-start justify-between gap-3">
            <h2 class="text-lg font-bold tracking-tight text-ink">${escapeHtml(product.name)}</h2>
            <span class="whitespace-nowrap text-base font-bold tabular-nums text-ink">${escapeHtml(money(product.priceMinor, currency))}</span>
          </div>
          ${product.description ? `<p class="mt-2 text-sm leading-relaxed text-muted">${escapeHtml(product.description)}</p>` : ''}
        </div>
        <div class="flex items-center justify-between rounded-xl border border-line bg-surface2/60 px-3.5 py-3">
          <span class="text-sm font-medium text-ink">Quantity</span>
          <div class="flex items-center gap-1">
            <button type="button" data-step="-1" class="btn-secondary btn-icon-sm" aria-label="Decrease quantity">${ic('Minus', 'h-4 w-4')}</button>
            <span data-qty class="w-10 text-center text-base font-bold tabular-nums text-ink">${qty}</span>
            <button type="button" data-step="1" class="btn-secondary btn-icon-sm" aria-label="Increase quantity">${ic('Plus', 'h-4 w-4')}</button>
          </div>
        </div>
        ${
          allowNotes
            ? `<div>
                <label class="label" for="sheet-notes">Special request <span class="font-normal text-muted">(optional)</span></label>
                <textarea id="sheet-notes" class="textarea" maxlength="300" rows="2" placeholder="e.g. No onions, extra spicy…">${escapeHtml(notes)}</textarea>
              </div>`
            : ''
        }
      </div>
    `;

    const footer = `
      <button type="button" id="sheet-add" class="btn-primary btn-lg w-full">
        ${ic('ShoppingBag', 'h-4 w-4')}<span id="sheet-add-label"></span>
      </button>
    `;

    openModal({
      title: '',
      showClose: true,
      size: 'md',
      body,
      footer,
      headerHtml: '',
      onMount: ({ el, close }) => {
        const qtyEl = el.querySelector('[data-qty]');
        const addBtn = el.querySelector('#sheet-add');
        const notesEl = el.querySelector('#sheet-notes');
        const refreshLabel = () => {
          qtyEl.textContent = String(qty);
          el.querySelector('#sheet-add-label').textContent = `${existing ? 'Update order' : 'Add to order'} · ${money(product.priceMinor * qty, currency)}`;
        };
        refreshLabel();
        el.querySelectorAll('[data-step]').forEach((btn) =>
          btn.addEventListener('click', () => {
            qty = Math.min(99, Math.max(1, qty + Number(btn.dataset.step)));
            refreshLabel();
          }),
        );
        addBtn.addEventListener('click', () => {
          notes = (notesEl?.value || '').trim().slice(0, 300);
          cart.set(String(product.id), {
            productId: product.id,
            name: product.name,
            priceMinor: product.priceMinor,
            imageUrl: product.imageUrl || '',
            quantity: qty,
            notes,
          });
          persistCart();
          updateLineBadgeInProducts(product.id);
          if (cartDrawer) refreshCartDrawer();
          close();
          toast(`${product.name} × ${qty} added to your order`, 'success', { duration: 2200 });
        });
        // Header close button needs styling since title is empty
        const header = el.querySelector('.modal-header');
        if (header) header.classList.add('!border-b-0', '!pb-0', '!pt-4');
      },
    });
  };

  /* ---------- Cart drawer ---------- */

  const refreshCartDrawer = () => {
    if (!cartDrawer) return;
    const el = cartDrawer.el;
    const bodyEl = el.querySelector('[data-drawer-body]');
    const footerEl = el.querySelector('[data-drawer-footer]');
    const lines = cartLines();
    if (!lines.length) {
      bodyEl.innerHTML = `
        <div class="empty-state">
          <div class="empty-icon">${ic('ShoppingCart', 'h-6 w-6')}</div>
          <h3 class="text-sm font-semibold text-ink">Your order is empty</h3>
          <p class="mt-1 text-sm text-muted">Add a few dishes from the menu to get started.</p>
          <button type="button" class="btn-secondary btn-sm mt-4" data-close-drawer>Browse menu</button>
        </div>
      `;
      footerEl.innerHTML = '';
      footerEl.classList.add('hidden');
      bodyEl.querySelector('[data-close-drawer]')?.addEventListener('click', () => cartDrawer?.close());
      return;
    }
    footerEl.classList.remove('hidden');
    const t = totals();
    const allowNotes = data.tenant.orderSettings?.allowNotes !== false;
    bodyEl.innerHTML = `
      <ul class="space-y-3">
        ${lines
          .map(
            (line) => `<li class="flex gap-3 rounded-xl border border-line bg-surface p-3">
              <div class="h-16 w-16 shrink-0 overflow-hidden rounded-lg bg-surface2">
                ${
                  safeImage(line.imageUrl)
                    ? `<img src="${escapeHtml(safeImage(line.imageUrl))}" alt="" class="h-full w-full object-cover" />`
                    : `<div class="flex h-full w-full items-center justify-center text-subtle">${ic('UtensilsCrossed', 'h-5 w-5')}</div>`
                }
              </div>
              <div class="min-w-0 flex-1">
                <div class="flex items-start justify-between gap-2">
                  <p class="text-sm font-semibold leading-snug text-ink">${escapeHtml(line.name)}</p>
                  <button type="button" class="rounded-lg p-1 text-muted transition hover:bg-danger-soft hover:text-danger-strong" data-remove="${escapeHtml(line.productId)}" aria-label="Remove ${escapeHtml(line.name)} from order">${ic('Trash2', 'h-4 w-4')}</button>
                </div>
                <p class="mt-0.5 text-xs text-muted">${escapeHtml(money(line.priceMinor, currency))} each</p>
                ${line.notes ? `<p class="mt-1.5 rounded-lg bg-surface2 px-2 py-1 text-xs italic text-muted">${ic('FileText', 'mr-1 inline h-3 w-3 align-[-2px]')}${escapeHtml(line.notes)}</p>` : ''}
                <div class="mt-2 flex items-center justify-between">
                  <div class="flex items-center gap-1">
                    <button type="button" class="btn-secondary btn-icon-sm" data-dec="${escapeHtml(line.productId)}" aria-label="Decrease quantity">${ic('Minus', 'h-3.5 w-3.5')}</button>
                    <span class="w-8 text-center text-sm font-bold tabular-nums text-ink">${line.quantity}</span>
                    <button type="button" class="btn-secondary btn-icon-sm" data-inc="${escapeHtml(line.productId)}" aria-label="Increase quantity">${ic('Plus', 'h-3.5 w-3.5')}</button>
                  </div>
                  <span class="text-sm font-bold tabular-nums text-ink">${escapeHtml(money(line.priceMinor * line.quantity, currency))}</span>
                </div>
              </div>
            </li>`,
          )
          .join('')}
      </ul>
      <div class="mt-4">
        <label class="label" for="cart-name">Your name ${data.tenant.orderSettings?.requireCustomerName ? '<span class="text-danger-strong">*</span>' : '<span class="font-normal text-muted">(optional)</span>'}</label>
        <input id="cart-name" type="text" maxlength="120" class="input" placeholder="So the waiter knows who ordered" value="${escapeHtml(savedName())}" autocomplete="given-name" />
      </div>
      <div class="mt-4 rounded-xl border border-line bg-surface2/60 p-4 text-sm">
        <div class="flex justify-between py-1 text-muted"><span>Subtotal</span><span class="tabular-nums text-ink">${escapeHtml(money(t.subtotalMinor, currency))}</span></div>
        <div class="flex justify-between py-1 text-muted"><span>Tax (${escapeHtml(pctFromBps(t.taxRateBps))})</span><span class="tabular-nums text-ink">${escapeHtml(money(t.taxMinor, currency))}</span></div>
        <div class="mt-2 flex justify-between border-t border-line pt-2.5 text-base font-bold text-ink"><span>Total</span><span class="tabular-nums">${escapeHtml(money(t.totalMinor, currency))}</span></div>
      </div>
      <p class="mt-3 text-xs leading-relaxed text-muted">Your order goes straight to the kitchen. Payment is made with your waiter — cash is accepted at the table.</p>
      ${allowNotes ? '' : '<p class="mt-1 text-xs text-subtle">Special requests are disabled by the restaurant.</p>'}
    `;
    footerEl.innerHTML = `
      <div class="mb-3 flex items-center justify-between text-sm">
        <span class="text-muted">${cartCount()} ${cartCount() === 1 ? 'item' : 'items'}</span>
        <span class="text-base font-bold tabular-nums text-ink">${escapeHtml(money(t.totalMinor, currency))}</span>
      </div>
      <button type="button" id="place-order" class="btn-primary btn-lg w-full">${ic('Send', 'h-4 w-4')}Place order</button>
    `;

    const nameInput = bodyEl.querySelector('#cart-name');
    nameInput?.addEventListener('input', () => {
      try {
        sessionStorage.setItem('rf_guest_name', nameInput.value.trim());
      } catch {
        // ignore
      }
    });

    bodyEl.querySelectorAll('[data-inc]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const line = cart.get(btn.dataset.inc);
        if (!line) return;
        line.quantity = Math.min(99, line.quantity + 1);
        persistCart();
        refreshCartDrawer();
        updateLineBadgeInProducts(line.productId);
      }),
    );
    bodyEl.querySelectorAll('[data-dec]').forEach((btn) =>
      btn.addEventListener('click', () => {
        const line = cart.get(btn.dataset.dec);
        if (!line) return;
        if (line.quantity <= 1) cart.delete(btn.dataset.dec);
        else line.quantity -= 1;
        persistCart();
        refreshCartDrawer();
        updateLineBadgeInProducts(btn.dataset.dec);
      }),
    );
    bodyEl.querySelectorAll('[data-remove]').forEach((btn) =>
      btn.addEventListener('click', () => {
        cart.delete(btn.dataset.remove);
        persistCart();
        refreshCartDrawer();
        updateLineBadgeInProducts(btn.dataset.remove);
      }),
    );

    const placeBtn = footerEl.querySelector('#place-order');
    placeBtn?.addEventListener('click', async () => {
      const customerName = (bodyEl.querySelector('#cart-name')?.value || '').trim();
      if (data.tenant.orderSettings?.requireCustomerName && !customerName) {
        toast('Please enter your name so the waiter can find you.', 'warning');
        bodyEl.querySelector('#cart-name')?.focus();
        return;
      }
      if (!cart.size) return;
      placeBtn.dataset.loadingLabel = 'Sending order…';
      setButtonLoading(placeBtn, true);
      try {
        const res = await api.post(
          `/public/table/${encodeURIComponent(qrCode)}/orders`,
          {
            customerName,
            items: cartLines().map((line) => ({ productId: line.productId, quantity: line.quantity, notes: line.notes || '' })),
          },
          { auth: false },
        );
        rememberOrder(res.order, data);
        cart = new Map();
        persistCart();
        updateCartIndicators();
        cartDrawer?.close();
        toast(`Order ${res.order.orderNumber} sent to the kitchen!`, 'success');
        navigate(`/track/${res.order.publicToken}?new=1`);
      } catch (err) {
        setButtonLoading(placeBtn, false);
        toast(errorMessage(err), 'error', { title: 'Could not place order' });
        if (err?.code === 'CUSTOMER_NAME_REQUIRED') bodyEl.querySelector('#cart-name')?.focus();
        if (['QR_NOT_FOUND', 'SUBSCRIPTION_INACTIVE', 'PRODUCT_UNAVAILABLE', 'PRODUCT_NOT_FOUND', 'TABLE_INACTIVE'].includes(err?.code)) {
          persistCart();
        }
      }
    });
  };

  const savedName = () => {
    try {
      return sessionStorage.getItem('rf_guest_name') || '';
    } catch {
      return '';
    }
  };

  const rememberOrder = (order, menuData) => {
    try {
      const key = 'rf_my_orders';
      const current = JSON.parse(localStorage.getItem(key) || '[]');
      const next = [
        {
          publicToken: order.publicToken,
          orderNumber: order.orderNumber,
          tableName: menuData.table.name,
          tenantName: menuData.tenant.name,
          createdAt: new Date().toISOString(),
        },
        ...(Array.isArray(current) ? current : []).filter((o) => o.publicToken !== order.publicToken),
      ].slice(0, 6);
      localStorage.setItem(key, JSON.stringify(next));
    } catch {
      // ignore
    }
  };

  const openCart = () => {
    if (!cartDrawer) {
      cartDrawer = openDrawer({
        title: 'Your order',
        subtitle: `${data.table.name} · ${data.branch.name}`,
        width: 'max-w-md',
        body: '',
        footer: '<span></span>',
        onMount: () => {
          refreshCartDrawer();
        },
        onClose: () => {
          cartDrawer = null;
        },
      });
    } else {
      refreshCartDrawer();
    }
  };

  const renderMenu = () => {
    const tenant = data.tenant;
    const accent = tenant.brandColor || '#10B981';
    const recent = (() => {
      try {
        const list = JSON.parse(localStorage.getItem('rf_my_orders') || '[]');
        return Array.isArray(list) ? list.filter((o) => o.tableName === data.table.name).slice(0, 2) : [];
      } catch {
        return [];
      }
    })();
    const logo = safeImage(tenant.logoUrl);

    root.innerHTML = `
      <div class="min-h-screen bg-bg pb-32">
        <header class="sticky top-0 z-30 border-b border-line bg-surface/90 backdrop-blur-md">
          <div class="mx-auto flex h-16 max-w-5xl items-center gap-3 px-4 sm:px-6">
            <div class="flex h-10 w-10 shrink-0 items-center justify-center overflow-hidden rounded-xl text-white" style="background:${escapeHtml(accent)}">
              ${logo ? `<img src="${escapeHtml(logo)}" alt="" class="h-full w-full object-cover"/>` : `<span class="text-sm font-extrabold">${escapeHtml((tenant.name || 'R').slice(0, 1).toUpperCase())}</span>`}
            </div>
            <div class="min-w-0 flex-1">
              <p class="truncate text-sm font-bold leading-tight text-ink">${escapeHtml(tenant.name)}</p>
              <p class="truncate text-xs text-muted">${escapeHtml(data.branch.name)} · Table ${escapeHtml(data.table.name)}</p>
            </div>
            <span class="hidden items-center gap-1.5 rounded-full border border-line bg-surface2 px-3 py-1.5 text-xs font-semibold text-muted sm:inline-flex">${ic('QrCode', 'h-3.5 w-3.5')}Table ${escapeHtml(data.table.name)}</span>
            <button type="button" id="menu-theme" class="btn-icon btn-ghost" aria-label="Toggle dark mode">${ic(getTheme() === 'dark' ? 'Sun' : 'Moon', 'h-[18px] w-[18px]')}</button>
          </div>
          <div class="border-t border-line/70">
            <div class="mx-auto flex max-w-5xl items-center gap-2 overflow-x-auto px-4 py-2.5 no-scrollbar sm:px-6" id="menu-categories" role="tablist" aria-label="Menu categories"></div>
          </div>
        </header>

        <main class="mx-auto max-w-5xl px-4 py-5 sm:px-6 sm:py-7">
          <section class="relative mb-6 overflow-hidden rounded-2xl border border-line bg-surface p-5 shadow-card sm:p-6">
            <div class="pointer-events-none absolute -right-10 -top-16 h-44 w-44 rounded-full opacity-20 blur-2xl" style="background:${escapeHtml(accent)}"></div>
            <div class="relative flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
              <div>
                <p class="inline-flex items-center gap-1.5 rounded-full bg-primary-soft px-2.5 py-1 text-[11px] font-semibold text-primary-strong">${ic('UtensilsCrossed', 'h-3.5 w-3.5')}Order at your table</p>
                <h1 class="mt-2.5 text-xl font-bold tracking-tight text-ink sm:text-2xl">What would you like today?</h1>
                <p class="mt-1.5 max-w-lg text-sm leading-relaxed text-muted">Browse the menu, add dishes to your order and send it straight to the kitchen at Table ${escapeHtml(data.table.name)}. ${tenant.orderSettings?.requireCustomerName ? 'We will ask for your name at checkout.' : ''}</p>
              </div>
              <div class="relative w-full sm:w-64">
                <span class="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-subtle">${ic('Search', 'h-4 w-4')}</span>
                <input id="menu-search" type="search" class="input pl-9" placeholder="Search the menu…" aria-label="Search the menu" autocomplete="off" />
              </div>
            </div>
          </section>

          ${
            recent.length
              ? `<section class="mb-5 flex flex-wrap items-center gap-2 text-xs text-muted">
                  <span class="font-medium">Your recent order${recent.length > 1 ? 's' : ''}:</span>
                  ${recent
                    .map(
                      (o) => `<a href="/track/${encodeURIComponent(o.publicToken)}" class="inline-flex items-center gap-1.5 rounded-full border border-line bg-surface px-3 py-1 font-semibold text-ink transition hover:border-primary/40 hover:text-primary-strong">${ic('Receipt', 'h-3.5 w-3.5')}${escapeHtml(o.orderNumber)}</a>`,
                    )
                    .join('')}
                </section>`
              : ''
          }

          <div class="mb-3 flex items-center justify-between">
            <p class="text-xs font-medium text-subtle" id="menu-count"></p>
          </div>
          <div id="menu-products" class="grid grid-cols-1 gap-x-4"></div>
        </main>

        <div id="cart-bar" class="fixed inset-x-0 bottom-0 z-30 hidden border-t border-line bg-surface/95 px-4 py-3 shadow-[0_-8px_30px_-12px_rgba(15,23,42,0.25)] backdrop-blur-md safe-bottom sm:px-6">
          <div class="mx-auto flex max-w-5xl items-center gap-3">
            <div class="flex min-w-0 flex-1 items-center gap-3">
              <span class="relative flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-primary-soft text-primary-strong">${ic('ShoppingCart', 'h-5 w-5')}</span>
              <div class="min-w-0">
                <p class="text-sm font-semibold text-ink">Ready when you are</p>
                <p class="truncate text-xs text-muted" data-cart-count></p>
              </div>
            </div>
            <button type="button" id="open-cart" class="btn-primary h-11 px-5">${ic('ShoppingBag', 'h-4 w-4')}View order${ic('ArrowRight', 'h-4 w-4')}</button>
          </div>
        </div>
      </div>
    `;

    // Restore cart
    cart = new Map();
    const ids = new Set(data.products.map((p) => String(p.id)));
    for (const entry of loadStoredCart(qrCode, ids)) {
      const product = productById().get(String(entry.productId));
      if (!product) continue;
      cart.set(String(product.id), {
        productId: product.id,
        name: product.name,
        priceMinor: product.priceMinor,
        imageUrl: product.imageUrl || '',
        quantity: Math.min(99, Math.max(1, Number(entry.quantity) || 1)),
        notes: String(entry.notes || '').slice(0, 300),
      });
    }

    renderCategoryTabs();
    renderProducts();
    updateCartIndicators();

    const searchInput = root.querySelector('#menu-search');
    searchInput?.addEventListener('input', () => {
      search = searchInput.value;
      renderProducts();
    });

    root.querySelector('#menu-theme')?.addEventListener('click', (event) => {
      const theme = toggleTheme();
      event.currentTarget.innerHTML = ic(theme === 'dark' ? 'Sun' : 'Moon', 'h-[18px] w-[18px]');
    });

    const categoriesEl = root.querySelector('#menu-categories');
    categoriesEl?.addEventListener('click', (event) => {
      const btn = event.target.closest('[data-category]');
      if (!btn) return;
      activeCategory = btn.dataset.category;
      renderCategoryTabs();
      renderProducts();
      const productsTop = root.querySelector('#menu-products')?.getBoundingClientRect().top;
      if (productsTop !== undefined && productsTop < 120) {
        root.querySelector('#menu-products')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }
    });

    const productsEl = root.querySelector('#menu-products');
    const handleProductActivate = (event) => {
      const card = event.target.closest('[data-product]');
      if (!card) return;
      openProductSheet(card.dataset.product);
    };
    productsEl?.addEventListener('click', handleProductActivate);
    productsEl?.addEventListener('keydown', (event) => {
      if (event.key !== 'Enter' && event.key !== ' ') return;
      const card = event.target.closest('[data-product]');
      if (!card) return;
      event.preventDefault();
      openProductSheet(card.dataset.product);
    });

    root.querySelector('#open-cart')?.addEventListener('click', openCart);
  };

  async function load() {
    try {
      const res = await api.get(`/public/table/${encodeURIComponent(qrCode)}`, undefined, { auth: false });
      data = res;
      currency = res.tenant.currency || 'USD';
      try { localStorage.setItem('rf_last_menu_path', '/m/' + qrCode); } catch {}
      renderMenu();
    } catch (err) {
      const code = err?.code;
      if (code === 'QR_NOT_FOUND') return renderFatal('This QR code is not active', 'Ask a member of staff for help, or scan the QR code printed on your table again.', 'QrCode');
      if (code === 'SUBSCRIPTION_INACTIVE') return renderFatal('This restaurant is not accepting orders right now', 'Please speak to a member of staff for assistance.', 'Clock');
      return renderFatal('Could not load the menu', errorMessage(err), 'WifiOff');
    }
  }

  load();

  cleanupFns.push(() => {
    if (cartDrawer) {
      try {
        cartDrawer.close();
      } catch {
        // ignore
      }
      cartDrawer = null;
    }
  });

  return () => cleanupFns.forEach((fn) => fn());
}
