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
  Table,
} from './helpers.js';

async function openSession(cashierToken, branchId, openingFloatMinor = 5000) {
  const res = await api.post('/cash-sessions', { openingFloatMinor }, { token: cashierToken, branchId });
  assert.equal(res.status, 201);
  return res.body.session;
}

async function fullOrder(fixture, waiterToken) {
  return waiterOrder(fixture, waiterToken, {
    items: [
      { productId: String(fixture.products.burger._id), quantity: 2 },
      { productId: String(fixture.products.cola._id), quantity: 1 },
    ],
  });
}

describe('Cash payments and cash sessions', { skip: skipReason }, () => {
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

  it('requires an open cash session and a cashier or manager role', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const waiterToken = await loginFixture(fixture, 'waiter');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const branchId = fixture.branch._id;
    const order = await fullOrder(fixture, waiterToken);
    assert.equal(order.totalMinor, 3245);

    const current = await api.get('/cash-sessions/current', { token: cashierToken, branchId });
    assert.equal(current.status, 200);
    assert.equal(current.body.session, null);

    const noSession = await api.post(
      `/orders/${order.id}/payments`,
      { amountMinor: 500 },
      { token: cashierToken, branchId },
    );
    assert.equal(noSession.status, 409);
    assert.equal(noSession.body.error.code, 'NO_CASH_SESSION');

    const waiterPays = await api.post(
      `/orders/${order.id}/payments`,
      { amountMinor: 500 },
      { token: waiterToken, branchId },
    );
    assert.equal(waiterPays.status, 403);
    assert.equal(waiterPays.body.error.code, 'FORBIDDEN');

    const waiterSession = await api.get('/cash-sessions/current', { token: waiterToken, branchId });
    assert.equal(waiterSession.status, 403);

    const session = await openSession(cashierToken, branchId, 5000);
    assert.equal(session.status, 'open');
    assert.equal(session.openingFloatMinor, 5000);
    assert.equal(session.expectedCashMinor, 5000);
    assert.equal(session.cashPaymentsMinor, 0);
    assert.equal(session.paymentsCount, 0);
    assert.equal(session.openedBy, String(fixture.users.cashier._id));

    const duplicate = await api.post('/cash-sessions', { openingFloatMinor: 100 }, { token: cashierToken, branchId });
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'SESSION_OPEN');

    const afterOpen = await api.get('/cash-sessions/current', { token: cashierToken, branchId });
    assert.equal(afterOpen.status, 200);
    assert.equal(afterOpen.body.session.id, session.id);
    assert.equal(afterOpen.body.session.expectedCashMinor, 5000);
    assert.deepEqual(afterOpen.body.payments, []);

    const openList = await api.get('/cash-sessions?status=open', { token: cashierToken, branchId });
    assert.equal(openList.status, 200);
    assert.equal(openList.body.sessions.length, 1);
    assert.equal(openList.body.sessions[0].liveExpectedCashMinor, 5000);
  });

  it('accepts cash only, supports partial payments and blocks overpayment', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const waiterToken = await loginFixture(fixture, 'waiter');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const branchId = fixture.branch._id;
    const order = await fullOrder(fixture, waiterToken);
    const session = await openSession(cashierToken, branchId, 5000);

    const card = await api.post(
      `/orders/${order.id}/payments`,
      { amountMinor: 500, method: 'card' },
      { token: cashierToken, branchId },
    );
    assert.equal(card.status, 422);
    assert.equal(card.body.error.code, 'VALIDATION_ERROR');

    for (const amountMinor of [0, -5, 12.5]) {
      const bad = await api.post(`/orders/${order.id}/payments`, { amountMinor }, { token: cashierToken, branchId });
      assert.equal(bad.status, 422);
      assert.equal(bad.body.error.code, 'VALIDATION_ERROR');
    }

    const first = await api.post(
      `/orders/${order.id}/payments`,
      { amountMinor: 1000, note: 'First part' },
      { token: cashierToken, branchId },
    );
    assert.equal(first.status, 201);
    assert.equal(first.body.order.paidMinor, 1000);
    assert.equal(first.body.order.paymentStatus, 'partial');
    assert.equal(first.body.payment.amountMinor, 1000);
    assert.equal(first.body.payment.method, 'cash');
    assert.equal(first.body.payment.cashSession, session.id);
    assert.equal(first.body.payment.receivedBy, String(fixture.users.cashier._id));
    assert.equal(first.body.payment.note, 'First part');

    const over = await api.post(`/orders/${order.id}/payments`, { amountMinor: 3000 }, { token: cashierToken, branchId });
    assert.equal(over.status, 422);
    assert.equal(over.body.error.code, 'AMOUNT_EXCEEDS_BALANCE');
    assert.equal(over.body.error.details.outstandingMinor, 2245);

    const second = await api.post(`/orders/${order.id}/payments`, { amountMinor: 2245 }, { token: cashierToken, branchId });
    assert.equal(second.status, 201);
    assert.equal(second.body.order.paidMinor, 3245);
    assert.equal(second.body.order.paymentStatus, 'paid');

    const extra = await api.post(`/orders/${order.id}/payments`, { amountMinor: 1 }, { token: cashierToken, branchId });
    assert.equal(extra.status, 422);
    assert.equal(extra.body.error.code, 'AMOUNT_EXCEEDS_BALANCE');
    assert.equal(extra.body.error.details.outstandingMinor, 0);

    const detail = await api.get(`/orders/${order.id}`, { token: cashierToken, branchId });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.order.paymentStatus, 'paid');
    assert.equal(detail.body.payments.length, 2);

    const payments = await api.get(`/payments?orderId=${order.id}`, { token: cashierToken, branchId });
    assert.equal(payments.status, 200);
    assert.equal(payments.body.total, 2);
    assert.equal(payments.body.payments[0].orderNumber, order.orderNumber);
    assert.equal(payments.body.payments[0].tableName, 'T1');
    assert.equal(
      payments.body.payments.reduce((sum, p) => sum + p.amountMinor, 0),
      3245,
    );

    const waiterPayments = await api.get('/payments', { token: waiterToken, branchId });
    assert.equal(waiterPayments.status, 403);

    const current = await api.get('/cash-sessions/current', { token: cashierToken, branchId });
    assert.equal(current.body.session.cashPaymentsMinor, 3245);
    assert.equal(current.body.session.paymentsCount, 2);
    assert.equal(current.body.session.expectedCashMinor, 8245);
    assert.equal(current.body.payments.length, 2);
    assert.equal(current.body.payments[0].orderNumber, order.orderNumber);
  });

  it('closes cash sessions with expected, counted and difference totals', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const waiterToken = await loginFixture(fixture, 'waiter');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const branchId = fixture.branch._id;
    const order = await fullOrder(fixture, waiterToken);
    const session = await openSession(cashierToken, branchId, 5000);

    const paid = await api.post(`/orders/${order.id}/payments`, { amountMinor: 3245 }, { token: cashierToken, branchId });
    assert.equal(paid.status, 201);

    const negativeCount = await api.post(
      `/cash-sessions/${session.id}/close`,
      { countedCashMinor: -1 },
      { token: cashierToken, branchId },
    );
    assert.equal(negativeCount.status, 422);

    const closed = await api.post(
      `/cash-sessions/${session.id}/close`,
      { countedCashMinor: 8100, note: 'Short 145' },
      { token: cashierToken, branchId },
    );
    assert.equal(closed.status, 200);
    assert.equal(closed.body.session.status, 'closed');
    assert.equal(closed.body.session.expectedCashMinor, 8245);
    assert.equal(closed.body.session.countedCashMinor, 8100);
    assert.equal(closed.body.session.differenceMinor, -145);
    assert.equal(closed.body.session.cashPaymentsMinor, 3245);
    assert.equal(closed.body.session.paymentsCount, 1);
    assert.equal(closed.body.session.note, 'Short 145');
    assert.ok(closed.body.session.closedAt);
    assert.equal(closed.body.session.closedBy, String(fixture.users.cashier._id));

    const closeAgain = await api.post(
      `/cash-sessions/${session.id}/close`,
      { countedCashMinor: 100 },
      { token: cashierToken, branchId },
    );
    assert.equal(closeAgain.status, 409);
    assert.equal(closeAgain.body.error.code, 'SESSION_CLOSED');

    const unpaidOrder = await waiterOrder(fixture, waiterToken);
    const noSession = await api.post(
      `/orders/${unpaidOrder.id}/payments`,
      { amountMinor: 100 },
      { token: cashierToken, branchId },
    );
    assert.equal(noSession.status, 409);
    assert.equal(noSession.body.error.code, 'NO_CASH_SESSION');

    const currentAfterClose = await api.get('/cash-sessions/current', { token: cashierToken, branchId });
    assert.equal(currentAfterClose.body.session, null);

    const closedList = await api.get('/cash-sessions?status=closed', { token: cashierToken, branchId });
    assert.equal(closedList.status, 200);
    assert.equal(closedList.body.sessions.length, 1);
    assert.equal(closedList.body.sessions[0].id, session.id);
    assert.equal(closedList.body.sessions[0].expectedCashMinor, 8245);
    assert.equal(closedList.body.sessions[0].differenceMinor, -145);

    const byId = await api.get(`/cash-sessions/${session.id}`, { token: cashierToken, branchId });
    assert.equal(byId.status, 200);
    assert.equal(byId.body.session.expectedCashMinor, 8245);
    assert.equal(byId.body.payments.length, 1);

    const missing = await api.get('/cash-sessions/64b000000000000000000000', { token: cashierToken, branchId });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'SESSION_NOT_FOUND');

    const badId = await api.get('/cash-sessions/not-an-id', { token: cashierToken, branchId });
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error.code, 'BAD_ID');

    const nextSession = await openSession(cashierToken, branchId, 0);
    assert.equal(nextSession.expectedCashMinor, 0);
    const current = await api.get('/cash-sessions/current', { token: cashierToken, branchId });
    assert.equal(current.body.session.id, nextSession.id);
    assert.equal(current.body.session.expectedCashMinor, 0);
    assert.deepEqual(current.body.payments, []);
  });

  it('prevents cancelling paid orders or paid items and handles bill requests', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const waiterToken = await loginFixture(fixture, 'waiter');
    const kitchenToken = await loginFixture(fixture, 'kitchen');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const branchId = fixture.branch._id;
    const order = await fullOrder(fixture, waiterToken);

    const bill = await api.post(`/orders/${order.id}/request-bill`, {}, { token: waiterToken, branchId });
    assert.equal(bill.status, 200);
    assert.ok(bill.body.order.billRequestedAt);

    await openSession(cashierToken, branchId, 0);
    const partial = await api.post(`/orders/${order.id}/payments`, { amountMinor: 1000 }, { token: cashierToken, branchId });
    assert.equal(partial.status, 201);

    const cancelOrder = await api.patch(`/orders/${order.id}/cancel`, { reason: 'x' }, { token: waiterToken, branchId });
    assert.equal(cancelOrder.status, 409);
    assert.equal(cancelOrder.body.error.code, 'ORDER_PAID');

    const cancelItem = await api.patch(
      `/orders/${order.id}/items/${order.items[0].id}`,
      { status: 'cancelled' },
      { token: kitchenToken, branchId },
    );
    assert.equal(cancelItem.status, 409);
    assert.equal(cancelItem.body.error.code, 'ORDER_PAID');

    const settle = await api.post(`/orders/${order.id}/payments`, { amountMinor: 2245 }, { token: cashierToken, branchId });
    assert.equal(settle.status, 201);
    assert.equal(settle.body.order.paymentStatus, 'paid');

    const billPaid = await api.post(`/orders/${order.id}/request-bill`, {}, { token: waiterToken, branchId });
    assert.equal(billPaid.status, 409);
    assert.equal(billPaid.body.error.code, 'ALREADY_PAID');

    const other = await waiterOrder(fixture, waiterToken);
    await api.patch(`/orders/${other.id}/cancel`, { reason: 'gone' }, { token: waiterToken, branchId });
    const payCancelled = await api.post(
      `/orders/${other.id}/payments`,
      { amountMinor: 100 },
      { token: cashierToken, branchId },
    );
    assert.equal(payCancelled.status, 409);
    assert.equal(payCancelled.body.error.code, 'ORDER_CANCELLED');
  });

  it('keeps payments and cash sessions scoped to their branch', async () => {
    const fixture = await createTenant({ slug: 'alpha', secondBranch: true });
    const mainBranch = fixture.branches[0];
    const secondBranch = fixture.branches[1];
    const waiterToken = await loginFixture(fixture, 'waiter');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const tableS = await Table.create({ tenant: fixture.tenant._id, branch: secondBranch._id, name: 'S1' });

    const secondOrder = await waiterOrder(fixture, waiterToken, {
      branchId: secondBranch._id,
      table: tableS,
      items: [{ productId: String(fixture.products.cola._id), quantity: 1 }],
    });
    assert.equal(secondOrder.totalMinor, 495);

    const mainSession = await openSession(cashierToken, mainBranch._id, 1000);
    const secondSession = await openSession(cashierToken, secondBranch._id, 2000);
    assert.notEqual(mainSession.id, secondSession.id);

    const wrongBranch = await api.post(
      `/orders/${secondOrder.id}/payments`,
      { amountMinor: 495 },
      { token: cashierToken, branchId: mainBranch._id },
    );
    assert.equal(wrongBranch.status, 404);
    assert.equal(wrongBranch.body.error.code, 'ORDER_NOT_FOUND');

    const paid = await api.post(
      `/orders/${secondOrder.id}/payments`,
      { amountMinor: 495 },
      { token: cashierToken, branchId: secondBranch._id },
    );
    assert.equal(paid.status, 201);
    assert.equal(paid.body.payment.cashSession, secondSession.id);

    const mainCurrent = await api.get('/cash-sessions/current', { token: cashierToken, branchId: mainBranch._id });
    assert.equal(mainCurrent.body.session.id, mainSession.id);
    assert.equal(mainCurrent.body.session.cashPaymentsMinor, 0);
    assert.equal(mainCurrent.body.session.paymentsCount, 0);
    assert.equal(mainCurrent.body.session.expectedCashMinor, 1000);
    assert.equal(mainCurrent.body.payments.length, 0);

    const secondCurrent = await api.get('/cash-sessions/current', { token: cashierToken, branchId: secondBranch._id });
    assert.equal(secondCurrent.body.session.id, secondSession.id);
    assert.equal(secondCurrent.body.session.cashPaymentsMinor, 495);
    assert.equal(secondCurrent.body.session.expectedCashMinor, 2495);
    assert.equal(secondCurrent.body.payments.length, 1);

    const mainPayments = await api.get('/payments', { token: cashierToken, branchId: mainBranch._id });
    assert.equal(mainPayments.body.total, 0);
    const secondPayments = await api.get('/payments', { token: cashierToken, branchId: secondBranch._id });
    assert.equal(secondPayments.body.total, 1);
    assert.equal(secondPayments.body.payments[0].tableName, 'S1');

    const closingWrongBranch = await api.post(
      `/cash-sessions/${secondSession.id}/close`,
      { countedCashMinor: 100 },
      { token: cashierToken, branchId: mainBranch._id },
    );
    assert.equal(closingWrongBranch.status, 404);
    assert.equal(closingWrongBranch.body.error.code, 'SESSION_NOT_FOUND');
  });
});
