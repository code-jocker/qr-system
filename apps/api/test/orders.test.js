import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  setupTestDb,
  teardownTestDb,
  resetDb,
  createDefaultPlans,
  createTenant,
  loginFixture,
  waiterOrder,
  skipReason,
  Tenant,
  Subscription,
  Product,
  Table,
  Order,
} from './helpers.js';

describe('QR ordering, kitchen flow and tenant isolation', { skip: skipReason }, () => {
  before(async () => {
    await setupTestDb();
  });

  after(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await resetDb();
    await createDefaultPlans();
  });

  describe('public menu', () => {
    it('lists only active categories and products available for the table branch', async () => {
      const fixture = await createTenant({ slug: 'alpha', secondBranch: true });
      const secondBranch = fixture.branches[1];

      await Product.create({
        tenant: fixture.tenant._id,
        category: fixture.category._id,
        name: 'Hidden Item',
        priceMinor: 999,
        station: 'kitchen',
        isActive: false,
      });
      await Product.create({
        tenant: fixture.tenant._id,
        category: fixture.category._id,
        name: 'Second Branch Special',
        priceMinor: 1499,
        station: 'kitchen',
        branches: [secondBranch._id],
      });

      const res = await api.get(`/public/table/${fixture.table1.qrCode}`);
      assert.equal(res.status, 200);
      assert.equal(res.body.tenant.name, fixture.tenant.name);
      assert.equal(res.body.tenant.taxRateBps, 1000);
      assert.deepEqual(res.body.tenant.orderSettings, { requireCustomerName: false, allowNotes: true });
      assert.equal(res.body.branch.id, String(fixture.branch._id));
      assert.equal(res.body.branch.name, fixture.branch.name);
      assert.equal(res.body.table.id, String(fixture.table1._id));
      assert.equal(res.body.table.name, 'T1');
      assert.equal(res.body.categories.length, 1);
      assert.equal(res.body.categories[0].name, 'Main Menu');

      const names = res.body.products.map((p) => p.name);
      assert.deepEqual(names, ['Classic Burger', 'House Cola']);
      assert.ok(res.body.products.every((p) => p.categoryId === String(fixture.category._id)));
      assert.equal(res.body.products[0].priceMinor, 1250);

      const unknown = await api.get('/public/table/does-not-exist');
      assert.equal(unknown.status, 404);
      assert.equal(unknown.body.error.code, 'QR_NOT_FOUND');

      await Table.updateOne({ _id: fixture.table2._id }, { $set: { isActive: false } });
      const inactiveTable = await api.get(`/public/table/${fixture.table2.qrCode}`);
      assert.equal(inactiveTable.status, 404);
      assert.equal(inactiveTable.body.error.code, 'QR_NOT_FOUND');
    });
  });

  describe('public ordering', () => {
    it('calculates prices and tax on the server and ignores client-supplied totals', async () => {
      const fixture = await createTenant({ slug: 'alpha' });

      const res = await api.post(`/public/table/${fixture.table1.qrCode}/orders`, {
        customerName: 'Guest One',
        items: [
          {
            productId: String(fixture.products.burger._id),
            quantity: 2,
            notes: 'No onions',
            priceMinor: 1,
            unitPriceMinor: 0,
            totalMinor: 0,
            name: 'Free Burger',
          },
          { productId: String(fixture.products.cola._id), quantity: 1, priceMinor: 0 },
        ],
        subtotalMinor: 1,
        taxMinor: 0,
        totalMinor: 1,
        status: 'served',
        paymentStatus: 'paid',
      });

      assert.equal(res.status, 201);
      const order = res.body.order;
      assert.equal(order.subtotalMinor, 2950);
      assert.equal(order.taxRateBps, 1000);
      assert.equal(order.taxMinor, 295);
      assert.equal(order.totalMinor, 3245);
      assert.equal(order.status, 'pending');
      assert.equal(order.paymentStatus, 'unpaid');
      assert.equal(order.customerName, 'Guest One');
      assert.match(order.orderNumber, /^ORD-[2-9A-HJ-NP-Z]{6}$/);
      assert.match(order.publicToken, /^[a-f0-9]{40}$/);
      assert.equal(order.billRequestedAt, null);
      assert.equal(order.items.length, 2);
      assert.equal(order.items[0].name, 'Classic Burger');
      assert.equal(order.items[0].priceMinor, 1250);
      assert.equal(order.items[0].quantity, 2);
      assert.equal(order.items[0].notes, 'No onions');
      assert.equal(order.items[0].status, 'pending');
      assert.equal(res.body.table.name, 'T1');
      assert.equal(res.body.currency, 'USD');

      const stored = await Order.findById(order.id);
      assert.equal(stored.subtotalMinor, 2950);
      assert.equal(stored.taxMinor, 295);
      assert.equal(stored.totalMinor, 3245);
      assert.equal(stored.paidMinor, 0);
      assert.equal(stored.source, 'qr');
      assert.equal(String(stored.table), String(fixture.table1._id));
    });

    it('rounds tax to the nearest minor unit', async () => {
      const fixture = await createTenant({
        slug: 'taxco',
        taxRateBps: 750,
        products: [
          { key: 'a', name: 'Tax A', priceMinor: 1250, station: 'kitchen' },
          { key: 'b', name: 'Tax B', priceMinor: 999, station: 'kitchen' },
        ],
      });

      const res = await api.post(`/public/table/${fixture.table1.qrCode}/orders`, {
        items: [{ productId: String(fixture.products.a._id), quantity: 1 }],
      });
      assert.equal(res.status, 201);
      // 1250 * 7.5% = 93.75 -> 94
      assert.equal(res.body.order.subtotalMinor, 1250);
      assert.equal(res.body.order.taxMinor, 94);
      assert.equal(res.body.order.totalMinor, 1344);

      const res2 = await api.post(`/public/table/${fixture.table1.qrCode}/orders`, {
        items: [{ productId: String(fixture.products.b._id), quantity: 1 }],
      });
      // 999 * 7.5% = 74.925 -> 75
      assert.equal(res2.status, 201);
      assert.equal(res2.body.order.taxMinor, 75);
      assert.equal(res2.body.order.totalMinor, 1074);
    });

    it('honours restaurant order settings for customer name and notes', async () => {
      const fixture = await createTenant({
        slug: 'strict',
        orderSettings: { requireCustomerName: true, allowNotes: false },
      });
      const url = `/public/table/${fixture.table1.qrCode}/orders`;

      const missingName = await api.post(url, {
        items: [{ productId: String(fixture.products.burger._id), quantity: 1 }],
      });
      assert.equal(missingName.status, 422);
      assert.equal(missingName.body.error.code, 'CUSTOMER_NAME_REQUIRED');

      const blankName = await api.post(url, {
        customerName: '   ',
        items: [{ productId: String(fixture.products.burger._id), quantity: 1 }],
      });
      assert.equal(blankName.status, 422);
      assert.equal(blankName.body.error.code, 'CUSTOMER_NAME_REQUIRED');

      const ok = await api.post(url, {
        customerName: 'Amina',
        items: [{ productId: String(fixture.products.burger._id), quantity: 1, notes: 'Secret note' }],
      });
      assert.equal(ok.status, 201);
      assert.equal(ok.body.order.customerName, 'Amina');
      assert.equal(ok.body.order.items[0].notes, '');
    });

    it('rejects unavailable, inactive, foreign and malformed products', async () => {
      const alpha = await createTenant({ slug: 'alpha', secondBranch: true });
      const beta = await createTenant({ slug: 'beta' });
      const url = `/public/table/${alpha.table1.qrCode}/orders`;

      const foreign = await api.post(url, {
        items: [{ productId: String(beta.products.burger._id), quantity: 1 }],
      });
      assert.equal(foreign.status, 422);
      assert.equal(foreign.body.error.code, 'PRODUCT_NOT_FOUND');

      await Product.updateOne({ _id: alpha.products.cola._id }, { $set: { isActive: false } });
      const inactive = await api.post(url, {
        items: [{ productId: String(alpha.products.cola._id), quantity: 1 }],
      });
      assert.equal(inactive.status, 422);
      assert.equal(inactive.body.error.code, 'PRODUCT_UNAVAILABLE');

      const secondOnly = await Product.create({
        tenant: alpha.tenant._id,
        category: alpha.category._id,
        name: 'Second Only',
        priceMinor: 500,
        station: 'kitchen',
        branches: [alpha.branches[1]._id],
      });
      const wrongBranch = await api.post(url, {
        items: [{ productId: String(secondOnly._id), quantity: 1 }],
      });
      assert.equal(wrongBranch.status, 422);
      assert.equal(wrongBranch.body.error.code, 'PRODUCT_UNAVAILABLE');

      const malformed = await api.post(url, { items: [{ productId: 'nope', quantity: 1 }] });
      assert.equal(malformed.status, 422);
      assert.equal(malformed.body.error.code, 'VALIDATION_ERROR');

      const empty = await api.post(url, { items: [] });
      assert.equal(empty.status, 422);
      assert.equal(empty.body.error.code, 'VALIDATION_ERROR');

      const zeroQty = await api.post(url, {
        items: [{ productId: String(alpha.products.burger._id), quantity: 0 }],
      });
      assert.equal(zeroQty.status, 422);
      assert.equal(zeroQty.body.error.code, 'VALIDATION_ERROR');
    });

    it('blocks QR menu and ordering when the restaurant or subscription is inactive', async () => {
      const fixture = await createTenant({ slug: 'alpha' });
      const menuUrl = `/public/table/${fixture.table1.qrCode}`;
      const orderUrl = `/public/table/${fixture.table1.qrCode}/orders`;
      const orderBody = { items: [{ productId: String(fixture.products.burger._id), quantity: 1 }] };

      await Tenant.updateOne({ _id: fixture.tenant._id }, { $set: { status: 'suspended' } });
      assert.equal((await api.get(menuUrl)).status, 403);
      const suspendedOrder = await api.post(orderUrl, orderBody);
      assert.equal(suspendedOrder.status, 403);
      assert.equal(suspendedOrder.body.error.code, 'SUBSCRIPTION_INACTIVE');

      await Tenant.updateOne({ _id: fixture.tenant._id }, { $set: { status: 'active' } });
      await Subscription.updateOne({ _id: fixture.subscription._id }, { $set: { status: 'past_due' } });
      const pastDue = await api.get(menuUrl);
      assert.equal(pastDue.status, 403);
      assert.equal(pastDue.body.error.code, 'SUBSCRIPTION_INACTIVE');

      await Subscription.updateOne(
        { _id: fixture.subscription._id },
        { $set: { status: 'trial', trialEndsAt: new Date(Date.now() - 86400000) } },
      );
      const expiredTrial = await api.get(menuUrl);
      assert.equal(expiredTrial.status, 403);
      assert.equal(expiredTrial.body.error.code, 'SUBSCRIPTION_INACTIVE');

      await Subscription.updateOne(
        { _id: fixture.subscription._id },
        { $set: { status: 'trial', trialEndsAt: new Date(Date.now() + 86400000) } },
      );
      const activeTrial = await api.get(menuUrl);
      assert.equal(activeTrial.status, 200);

      await Subscription.updateOne({ _id: fixture.subscription._id }, { $set: { status: 'active' } });
      const ok = await api.post(orderUrl, orderBody);
      assert.equal(ok.status, 201);
    });

    it('tracks orders publicly by token', async () => {
      const fixture = await createTenant({ slug: 'alpha' });
      const created = await api.post(`/public/table/${fixture.table1.qrCode}/orders`, {
        customerName: 'Tracker',
        items: [{ productId: String(fixture.products.burger._id), quantity: 1 }],
      });
      assert.equal(created.status, 201);

      const track = await api.get(`/public/orders/${created.body.order.publicToken}`);
      assert.equal(track.status, 200);
      assert.equal(track.body.order.orderNumber, created.body.order.orderNumber);
      assert.equal(track.body.order.status, 'pending');
      assert.equal(track.body.order.paidMinor, 0);
      assert.equal(track.body.order.totalMinor, 1375);
      assert.equal(track.body.tenant.name, fixture.tenant.name);
      assert.equal(track.body.branch.name, fixture.branch.name);
      assert.equal(track.body.table.name, 'T1');

      const missing = await api.get('/public/orders/feedfacefeedfacefeedfacefeedfacefeedface');
      assert.equal(missing.status, 404);
      assert.equal(missing.body.error.code, 'ORDER_NOT_FOUND');
    });
  });

  describe('waiter and kitchen flow', () => {
    it('creates waiter orders and advances items through kitchen to served', async () => {
      const fixture = await createTenant({ slug: 'alpha' });
      const waiterToken = await loginFixture(fixture, 'waiter');
      const kitchenToken = await loginFixture(fixture, 'kitchen');
      const branchId = fixture.branch._id;

      const created = await api.post(
        '/orders',
        {
          tableId: String(fixture.table1._id),
          customerName: 'Walk-in',
          items: [
            { productId: String(fixture.products.burger._id), quantity: 2, notes: 'Well done' },
            { productId: String(fixture.products.cola._id), quantity: 1 },
          ],
        },
        { token: waiterToken, branchId },
      );
      assert.equal(created.status, 201);
      const order = created.body.order;
      assert.equal(order.source, 'waiter');
      assert.equal(String(order.createdBy), String(fixture.users.waiter._id));
      assert.equal(order.tableName, 'T1');
      assert.equal(order.subtotalMinor, 2950);
      assert.equal(order.taxMinor, 295);
      assert.equal(order.totalMinor, 3245);
      assert.equal(order.items[0].notes, 'Well done');
      const burgerItemId = order.items[0].id;
      const colaItemId = order.items[1].id;

      const kitchenCreate = await api.post(
        '/orders',
        { tableId: String(fixture.table1._id), items: [{ productId: String(fixture.products.burger._id), quantity: 1 }] },
        { token: kitchenToken, branchId },
      );
      assert.equal(kitchenCreate.status, 403);
      assert.equal(kitchenCreate.body.error.code, 'FORBIDDEN');

      const waiterPatch = await api.patch(
        `/orders/${order.id}/items/${burgerItemId}`,
        { status: 'preparing' },
        { token: waiterToken, branchId },
      );
      assert.equal(waiterPatch.status, 403);

      const step1 = await api.patch(
        `/orders/${order.id}/items/${burgerItemId}`,
        { status: 'preparing' },
        { token: kitchenToken, branchId },
      );
      assert.equal(step1.status, 200);
      assert.equal(step1.body.order.status, 'preparing');

      const step2 = await api.patch(
        `/orders/${order.id}/items/${colaItemId}`,
        { status: 'ready' },
        { token: kitchenToken, branchId },
      );
      assert.equal(step2.status, 200);
      assert.equal(step2.body.order.status, 'preparing');

      const step3 = await api.patch(
        `/orders/${order.id}/items/${burgerItemId}`,
        { status: 'ready' },
        { token: kitchenToken, branchId },
      );
      assert.equal(step3.status, 200);
      assert.equal(step3.body.order.status, 'ready');
      assert.ok(step3.body.order.items[0].readyAt);

      const kitchenServe = await api.patch(`/orders/${order.id}/serve`, {}, { token: kitchenToken, branchId });
      assert.equal(kitchenServe.status, 403);

      const served = await api.patch(`/orders/${order.id}/serve`, {}, { token: waiterToken, branchId });
      assert.equal(served.status, 200);
      assert.equal(served.body.order.status, 'served');
      assert.ok(served.body.order.servedAt);

      const afterServe = await api.patch(
        `/orders/${order.id}/items/${burgerItemId}`,
        { status: 'ready' },
        { token: kitchenToken, branchId },
      );
      assert.equal(afterServe.status, 409);
      assert.equal(afterServe.body.error.code, 'ORDER_SERVED');

      const detail = await api.get(`/orders/${order.id}`, { token: waiterToken, branchId });
      assert.equal(detail.status, 200);
      assert.equal(detail.body.order.tableName, 'T1');
      assert.deepEqual(detail.body.payments, []);
    });

    it('recalculates totals when items are cancelled and locks cancelled orders', async () => {
      const fixture = await createTenant({ slug: 'alpha' });
      const waiterToken = await loginFixture(fixture, 'waiter');
      const kitchenToken = await loginFixture(fixture, 'kitchen');
      const branchId = fixture.branch._id;

      const order = await waiterOrder(fixture, waiterToken, {
        items: [
          { productId: String(fixture.products.burger._id), quantity: 2 },
          { productId: String(fixture.products.cola._id), quantity: 1 },
        ],
      });
      assert.equal(order.totalMinor, 3245);
      const burgerItemId = order.items[0].id;
      const colaItemId = order.items[1].id;

      const cancelCola = await api.patch(
        `/orders/${order.id}/items/${colaItemId}`,
        { status: 'cancelled' },
        { token: kitchenToken, branchId },
      );
      assert.equal(cancelCola.status, 200);
      assert.equal(cancelCola.body.order.subtotalMinor, 2500);
      assert.equal(cancelCola.body.order.taxMinor, 250);
      assert.equal(cancelCola.body.order.totalMinor, 2750);
      assert.equal(cancelCola.body.order.status, 'pending');

      const invalidStatus = await api.patch(
        `/orders/${order.id}/items/${burgerItemId}`,
        { status: 'eaten' },
        { token: kitchenToken, branchId },
      );
      assert.equal(invalidStatus.status, 422);
      assert.equal(invalidStatus.body.error.code, 'VALIDATION_ERROR');

      const badItemId = await api.patch(
        `/orders/${order.id}/items/not-an-id`,
        { status: 'ready' },
        { token: kitchenToken, branchId },
      );
      assert.equal(badItemId.status, 400);
      assert.equal(badItemId.body.error.code, 'BAD_ID');

      const unknownItem = await api.patch(
        `/orders/${order.id}/items/64b000000000000000000000`,
        { status: 'ready' },
        { token: kitchenToken, branchId },
      );
      assert.equal(unknownItem.status, 404);
      assert.equal(unknownItem.body.error.code, 'ITEM_NOT_FOUND');

      const cancelLast = await api.patch(
        `/orders/${order.id}/items/${burgerItemId}`,
        { status: 'cancelled' },
        { token: kitchenToken, branchId },
      );
      assert.equal(cancelLast.status, 200);
      assert.equal(cancelLast.body.order.status, 'cancelled');
      assert.equal(cancelLast.body.order.totalMinor, 0);

      const second = await waiterOrder(fixture, waiterToken);
      const cancelled = await api.patch(
        `/orders/${second.id}/cancel`,
        { reason: 'Guest left' },
        { token: waiterToken, branchId },
      );
      assert.equal(cancelled.status, 200);
      assert.equal(cancelled.body.order.status, 'cancelled');
      assert.equal(cancelled.body.order.cancelReason, 'Guest left');
      assert.ok(cancelled.body.order.cancelledAt);
      assert.ok(cancelled.body.order.items.every((item) => item.status === 'cancelled'));

      const cancelAgain = await api.patch(`/orders/${second.id}/cancel`, {}, { token: waiterToken, branchId });
      assert.equal(cancelAgain.status, 200);
      assert.equal(cancelAgain.body.order.status, 'cancelled');

      const touchCancelled = await api.patch(
        `/orders/${second.id}/items/${second.items[0].id}`,
        { status: 'ready' },
        { token: kitchenToken, branchId },
      );
      assert.equal(touchCancelled.status, 409);
      assert.equal(touchCancelled.body.error.code, 'ORDER_CANCELLED');

      const kitchenCancel = await api.patch(`/orders/${second.id}/cancel`, {}, { token: kitchenToken, branchId });
      assert.equal(kitchenCancel.status, 403);
    });

    it('lists orders per branch with filters, search and pagination', async () => {
      const fixture = await createTenant({ slug: 'alpha', secondBranch: true });
      const secondBranch = fixture.branches[1];
      const waiterToken = await loginFixture(fixture, 'waiter');
      const tableS = await Table.create({ tenant: fixture.tenant._id, branch: secondBranch._id, name: 'S1' });

      const mainOrder = await waiterOrder(fixture, waiterToken, { customerName: 'Alpha Guest' });
      const secondOrder = await waiterOrder(fixture, waiterToken, {
        branchId: secondBranch._id,
        table: tableS,
        customerName: 'Second Guest',
        items: [{ productId: String(fixture.products.cola._id), quantity: 1 }],
      });

      const mainList = await api.get('/orders', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(mainList.status, 200);
      assert.equal(mainList.body.total, 1);
      assert.equal(mainList.body.orders[0].id, mainOrder.id);
      assert.equal(mainList.body.orders[0].tableName, 'T1');

      const secondList = await api.get('/orders', { token: waiterToken, branchId: secondBranch._id });
      assert.equal(secondList.status, 200);
      assert.equal(secondList.body.total, 1);
      assert.equal(secondList.body.orders[0].id, secondOrder.id);
      assert.equal(secondList.body.orders[0].tableName, 'S1');

      const byName = await api.get('/orders?search=Alpha', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(byName.body.total, 1);
      assert.equal(byName.body.orders[0].id, mainOrder.id);

      const byNumber = await api.get(`/orders?search=${mainOrder.orderNumber}`, {
        token: waiterToken,
        branchId: fixture.branch._id,
      });
      assert.equal(byNumber.body.total, 1);

      const otherBranchNumber = await api.get(`/orders?search=${secondOrder.orderNumber}`, {
        token: waiterToken,
        branchId: fixture.branch._id,
      });
      assert.equal(otherBranchNumber.body.total, 0);

      const active = await api.get('/orders?status=active', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(active.body.total, 1);

      const served = await api.get('/orders?status=served', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(served.body.total, 0);

      const paid = await api.get('/orders?paymentStatus=paid', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(paid.body.total, 0);

      const badFilter = await api.get('/orders?status=bogus', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(badFilter.status, 422);
      assert.equal(badFilter.body.error.code, 'VALIDATION_ERROR');

      const crossBranch = await api.get(`/orders/${secondOrder.id}`, { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(crossBranch.status, 404);
      assert.equal(crossBranch.body.error.code, 'ORDER_NOT_FOUND');

      const thirdOrder = await waiterOrder(fixture, waiterToken, { customerName: 'Third Guest' });
      const page1 = await api.get('/orders?limit=1&page=1', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(page1.body.total, 2);
      assert.equal(page1.body.pages, 2);
      assert.equal(page1.body.page, 1);
      assert.equal(page1.body.limit, 1);
      assert.equal(page1.body.orders.length, 1);
      const page2 = await api.get('/orders?limit=1&page=2', { token: waiterToken, branchId: fixture.branch._id });
      assert.equal(page2.body.orders.length, 1);
      assert.deepEqual(
        new Set([page1.body.orders[0].id, page2.body.orders[0].id]),
        new Set([mainOrder.id, thirdOrder.id]),
      );
    });
  });

  describe('tenant isolation', () => {
    it('never exposes or mutates another restaurant’s records', async () => {
      const alpha = await createTenant({ slug: 'alpha' });
      const beta = await createTenant({ slug: 'beta' });
      const alphaWaiter = await loginFixture(alpha, 'waiter');
      const betaManager = await loginFixture(beta, 'manager');
      const betaBranch = beta.branch._id;

      const alphaOrder = await waiterOrder(alpha, alphaWaiter);
      const alphaBurgerId = String(alpha.products.burger._id);

      const betaProducts = await api.get('/products', { token: betaManager, branchId: betaBranch });
      assert.equal(betaProducts.status, 200);
      const betaProductIds = betaProducts.body.products.map((p) => p.id);
      assert.ok(!betaProductIds.includes(alphaBurgerId));

      const patchProductName = await api.patch(
        `/products/${alphaBurgerId}`,
        { name: 'Hacked' },
        { token: betaManager, branchId: betaBranch },
      );
      assert.equal(patchProductName.status, 404);
      assert.equal(patchProductName.body.error.code, 'PRODUCT_NOT_FOUND');

      const patchProductActive = await api.patch(
        `/products/${alphaBurgerId}`,
        { isActive: false },
        { token: betaManager, branchId: betaBranch },
      );
      assert.equal(patchProductActive.status, 404);

      const deleteProduct = await api.del(`/products/${alphaBurgerId}`, { token: betaManager, branchId: betaBranch });
      assert.equal(deleteProduct.status, 404);

      const stillThere = await Product.findById(alphaBurgerId);
      assert.equal(stillThere.name, 'Classic Burger');
      assert.equal(stillThere.isActive, true);

      const patchBranch = await api.patch(
        `/branches/${alpha.branch._id}`,
        { name: 'Hacked' },
        { token: betaManager, branchId: betaBranch },
      );
      assert.equal(patchBranch.status, 404);
      assert.equal(patchBranch.body.error.code, 'BRANCH_NOT_FOUND');

      const betaOrders = await api.get('/orders', { token: betaManager, branchId: betaBranch });
      assert.equal(betaOrders.status, 200);
      assert.equal(betaOrders.body.total, 0);

      const foreignOrder = await api.get(`/orders/${alphaOrder.id}`, { token: betaManager, branchId: betaBranch });
      assert.equal(foreignOrder.status, 404);
      assert.equal(foreignOrder.body.error.code, 'ORDER_NOT_FOUND');

      const foreignTableOrder = await api.post(
        '/orders',
        {
          tableId: String(alpha.table1._id),
          items: [{ productId: String(beta.products.burger._id), quantity: 1 }],
        },
        { token: betaManager, branchId: betaBranch },
      );
      assert.equal(foreignTableOrder.status, 404);
      assert.equal(foreignTableOrder.body.error.code, 'TABLE_NOT_FOUND');

      const betaSettings = await api.get('/settings', { token: betaManager, branchId: betaBranch });
      assert.equal(betaSettings.status, 200);
      assert.equal(betaSettings.body.tenant.slug, 'beta');
    });
  });
});
