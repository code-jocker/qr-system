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
  PrintJob,
} from './helpers.js';

const AGENT_ID = 'agent-test';

async function createAgent(managerToken, branchId, name = 'Main PC') {
  const res = await api.post('/print-agents', { name }, { token: managerToken, branchId });
  assert.equal(res.status, 201);
  return res.body;
}

function claim(token, stations = [], agentId = AGENT_ID) {
  return api.post('/print-agent/claim', { agentId, stations }, { headers: { 'x-print-token': token } });
}

function complete(token, jobId, claimToken, success = true, extra = {}) {
  return api.post(
    `/print-agent/jobs/${jobId}/complete`,
    { agentId: extra.agentId || AGENT_ID, claimToken, success, error: extra.error || '' },
    { headers: { 'x-print-token': token } },
  );
}

async function publicOrder(fixture, items) {
  const res = await api.post(`/public/table/${fixture.table1.qrCode}/orders`, {
    customerName: 'Print Guest',
    items,
  });
  assert.equal(res.status, 201);
  return res.body.order;
}

describe('Printing queue, print agents and print permissions', { skip: skipReason }, () => {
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

  it('queues one kitchen ticket per station when an order is created', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const managerToken = await loginFixture(fixture, 'manager');
    const branchId = fixture.branch._id;

    const order = await publicOrder(fixture, [
      { productId: String(fixture.products.burger._id), quantity: 1, notes: 'Extra crispy' },
      { productId: String(fixture.products.cola._id), quantity: 2 },
    ]);

    const list = await api.get('/print-jobs', { token: managerToken, branchId });
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 2);
    assert.equal(list.body.jobs.length, 2);
    const stations = list.body.jobs.map((j) => j.station).sort();
    assert.deepEqual(stations, ['bar', 'kitchen']);
    for (const job of list.body.jobs) {
      assert.equal(job.type, 'kitchen_ticket');
      assert.equal(job.status, 'queued');
      assert.equal(job.attempts, 0);
      assert.equal(job.orderNumber, order.orderNumber);
      assert.equal(job.claimToken, undefined);
      assert.equal(job.printer, '');
      assert.ok(job.payload.includes(order.orderNumber));
      assert.ok(job.payload.includes('Print Guest'));
    }
    const kitchenJob = list.body.jobs.find((j) => j.station === 'kitchen');
    const barJob = list.body.jobs.find((j) => j.station === 'bar');
    assert.ok(kitchenJob.payload.includes('KITCHEN TICKET'));
    assert.ok(kitchenJob.payload.includes('1x Classic Burger'));
    assert.ok(kitchenJob.payload.includes('NOTE: Extra crispy'));
    assert.ok(!kitchenJob.payload.includes('House Cola'));
    assert.ok(barJob.payload.includes('BAR TICKET'));
    assert.ok(barJob.payload.includes('2x House Cola'));

    const queued = await api.get('/print-jobs?status=queued&type=kitchen_ticket', { token: managerToken, branchId });
    assert.equal(queued.body.total, 2);
    const receipts = await api.get('/print-jobs?type=receipt', { token: managerToken, branchId });
    assert.equal(receipts.body.total, 0);

    const printer = await api.post(
      '/printers',
      { name: 'Kitchen Printer', station: 'kitchen', systemName: 'EPSON TM-T20' },
      { token: managerToken, branchId },
    );
    assert.equal(printer.status, 201);
    assert.equal(printer.body.printer.isDefault, true);
    assert.equal(printer.body.printer.systemName, 'EPSON TM-T20');

    const duplicatePrinter = await api.post(
      '/printers',
      { name: 'Kitchen Printer', station: 'bar' },
      { token: managerToken, branchId },
    );
    assert.equal(duplicatePrinter.status, 409);
    assert.equal(duplicatePrinter.body.error.code, 'PRINTER_EXISTS');

    const secondOrder = await publicOrder(fixture, [{ productId: String(fixture.products.burger._id), quantity: 1 }]);
    const jobsAfter = await api.get('/print-jobs?type=kitchen_ticket', { token: managerToken, branchId });
    assert.equal(jobsAfter.body.total, 3);
    const newest = jobsAfter.body.jobs.find((j) => j.orderNumber === secondOrder.orderNumber);
    assert.equal(newest.printer, 'EPSON TM-T20');

    const printers = await api.get('/printers', { token: managerToken, branchId });
    assert.equal(printers.body.printers.length, 1);

    const waiterPrinters = await api.get('/printers', { token: await loginFixture(fixture, 'waiter'), branchId });
    assert.equal(waiterPrinters.status, 403);
  });

  it('lets a print agent claim and complete jobs', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const managerToken = await loginFixture(fixture, 'manager');
    const branchId = fixture.branch._id;

    const created = await createAgent(managerToken, branchId);
    assert.equal(created.agent.name, 'Main PC');
    assert.equal(created.agent.isActive, true);
    assert.equal(created.agent.tokenHash, undefined);
    assert.equal(created.agent.tokenPrefix, created.token.slice(0, 12));
    assert.match(created.token, /^rfpa_[a-f0-9]{48}$/);
    const agentToken = created.token;

    const agents = await api.get('/print-agents', { token: managerToken, branchId });
    assert.equal(agents.status, 200);
    assert.equal(agents.body.agents.length, 1);
    assert.equal(agents.body.agents[0].tokenHash, undefined);

    const order = await publicOrder(fixture, [
      { productId: String(fixture.products.burger._id), quantity: 1 },
      { productId: String(fixture.products.cola._id), quantity: 1 },
    ]);
    assert.ok(order.orderNumber);

    const heartbeat = await api.post(
      '/print-agent/heartbeat',
      { agentId: AGENT_ID, stations: ['kitchen', 'bar'] },
      { headers: { 'x-print-token': agentToken } },
    );
    assert.equal(heartbeat.status, 200);
    assert.equal(heartbeat.body.ok, true);
    assert.equal(heartbeat.body.agentId, AGENT_ID);
    assert.equal(heartbeat.body.branch.id, String(fixture.branch._id));
    assert.equal(heartbeat.body.tenant.name, fixture.tenant.name);

    const claimedKitchen = await claim(agentToken, ['kitchen']);
    assert.equal(claimedKitchen.status, 200);
    const kitchenJob = claimedKitchen.body.job;
    assert.ok(kitchenJob);
    assert.equal(kitchenJob.station, 'kitchen');
    assert.equal(kitchenJob.status, 'printing');
    assert.equal(kitchenJob.claimedBy, AGENT_ID);
    assert.equal(kitchenJob.attempts, 1);
    assert.equal(typeof kitchenJob.claimToken, 'string');
    assert.ok(kitchenJob.claimToken.length >= 16);

    const noneLeft = await claim(agentToken, ['kitchen']);
    assert.equal(noneLeft.status, 200);
    assert.equal(noneLeft.body.job, null);

    const claimedBar = await claim(agentToken, ['bar']);
    assert.equal(claimedBar.status, 200);
    const barJob = claimedBar.body.job;
    assert.ok(barJob);
    assert.equal(barJob.station, 'bar');

    const printed = await complete(agentToken, kitchenJob.id, kitchenJob.claimToken, true);
    assert.equal(printed.status, 200);
    assert.equal(printed.body.job.status, 'printed');
    assert.ok(printed.body.job.printedAt);
    assert.equal(printed.body.job.claimToken, undefined);

    const completeAgain = await complete(agentToken, kitchenJob.id, kitchenJob.claimToken, true);
    assert.equal(completeAgain.status, 409);
    assert.equal(completeAgain.body.error.code, 'CLAIM_INVALID');

    const wrongToken = await complete(agentToken, barJob.id, 'wrong-claim-token-value', true);
    assert.equal(wrongToken.status, 409);
    assert.equal(wrongToken.body.error.code, 'CLAIM_INVALID');

    const wrongAgent = await complete(agentToken, barJob.id, barJob.claimToken, true, { agentId: 'other-agent' });
    assert.equal(wrongAgent.status, 409);
    assert.equal(wrongAgent.body.error.code, 'CLAIM_INVALID');

    const barPrinted = await complete(agentToken, barJob.id, barJob.claimToken, true);
    assert.equal(barPrinted.status, 200);
    assert.equal(barPrinted.body.job.status, 'printed');

    const unknownJob = await complete(agentToken, '64b000000000000000000000', 'some-claim-token', true);
    assert.equal(unknownJob.status, 404);
    assert.equal(unknownJob.body.error.code, 'PRINT_JOB_NOT_FOUND');

    const printingList = await api.get('/print-jobs?status=printing', { token: managerToken, branchId });
    assert.equal(printingList.body.total, 0);
    const printedList = await api.get('/print-jobs?status=printed', { token: managerToken, branchId });
    assert.equal(printedList.body.total, 2);

    const refreshedAgents = await api.get('/print-agents', { token: managerToken, branchId });
    assert.ok(refreshedAgents.body.agents[0].lastSeenAt);
  });

  it('requeues failed prints until max attempts and supports retry and cancel', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const managerToken = await loginFixture(fixture, 'manager');
    const branchId = fixture.branch._id;
    const agentToken = (await createAgent(managerToken, branchId)).token;

    const order = await publicOrder(fixture, [{ productId: String(fixture.products.cola._id), quantity: 1 }]);
    let job = (await api.get('/print-jobs', { token: managerToken, branchId })).body.jobs[0];
    assert.equal(job.station, 'bar');
    assert.equal(job.type, 'kitchen_ticket');

    let claimed = (await claim(agentToken, ['bar'])).body.job;
    assert.equal(claimed.id, job.id);
    assert.equal(claimed.attempts, 1);

    for (let attempt = 1; attempt <= 3; attempt += 1) {
      const failed = await complete(agentToken, claimed.id, claimed.claimToken, false, { error: `Paper jam ${attempt}` });
      assert.equal(failed.status, 200);
      assert.equal(failed.body.job.attempts, attempt);
      assert.equal(failed.body.job.lastError, `Paper jam ${attempt}`);
      assert.equal(failed.body.job.claimedBy, '');
      assert.equal(failed.body.job.claimToken, undefined);
      if (attempt < 3) {
        assert.equal(failed.body.job.status, 'queued');
        claimed = (await claim(agentToken, ['bar'])).body.job;
        assert.ok(claimed);
        assert.equal(claimed.attempts, attempt + 1);
      } else {
        assert.equal(failed.body.job.status, 'failed');
      }
    }

    const empty = await claim(agentToken, ['bar']);
    assert.equal(empty.body.job, null);

    const retried = await api.post(`/print-jobs/${job.id}/retry`, {}, { token: managerToken, branchId });
    assert.equal(retried.status, 200);
    assert.equal(retried.body.job.status, 'queued');
    assert.equal(retried.body.job.attempts, 0);
    assert.equal(retried.body.job.lastError, '');

    const reclaimed = (await claim(agentToken, ['bar'])).body.job;
    assert.equal(reclaimed.id, job.id);
    assert.equal(reclaimed.attempts, 1);
    const done = await complete(agentToken, reclaimed.id, reclaimed.claimToken, true);
    assert.equal(done.body.job.status, 'printed');

    const retryPrinted = await api.post(`/print-jobs/${job.id}/retry`, {}, { token: managerToken, branchId });
    assert.equal(retryPrinted.status, 409);
    assert.equal(retryPrinted.body.error.code, 'PRINT_JOB_STATE');

    const secondOrder = await publicOrder(fixture, [{ productId: String(fixture.products.cola._id), quantity: 1 }]);
    const queuedJob = (await api.get('/print-jobs?status=queued', { token: managerToken, branchId })).body.jobs[0];
    assert.equal(queuedJob.orderNumber, secondOrder.orderNumber);
    assert.notEqual(queuedJob.id, job.id);
    assert.ok(order.orderNumber);

    const cancelled = await api.post(`/print-jobs/${queuedJob.id}/cancel`, {}, { token: managerToken, branchId });
    assert.equal(cancelled.status, 200);
    assert.equal(cancelled.body.job.status, 'cancelled');

    const cancelAgain = await api.post(`/print-jobs/${queuedJob.id}/cancel`, {}, { token: managerToken, branchId });
    assert.equal(cancelAgain.status, 409);
    assert.equal(cancelAgain.body.error.code, 'PRINT_JOB_STATE');

    const retryCancelled = await api.post(`/print-jobs/${queuedJob.id}/retry`, {}, { token: managerToken, branchId });
    assert.equal(retryCancelled.status, 409);

    const claimCancelled = await claim(agentToken, ['bar']);
    assert.equal(claimCancelled.body.job, null);
  });

  it('authenticates print agents and honours revocation', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const managerToken = await loginFixture(fixture, 'manager');
    const branchId = fixture.branch._id;
    const created = await createAgent(managerToken, branchId);

    const noToken = await api.post('/print-agent/claim', { agentId: AGENT_ID, stations: [] });
    assert.equal(noToken.status, 401);
    assert.equal(noToken.body.error.code, 'PRINT_AUTH_REQUIRED');

    const badToken = await claim('rfpa_bogus', []);
    assert.equal(badToken.status, 401);
    assert.equal(badToken.body.error.code, 'PRINT_AUTH_INVALID');

    const revoked = await api.post(`/print-agents/${created.agent.id}/revoke`, {}, { token: managerToken, branchId });
    assert.equal(revoked.status, 200);
    assert.equal(revoked.body.ok, true);

    const afterRevoke = await claim(created.token, []);
    assert.equal(afterRevoke.status, 401);
    assert.equal(afterRevoke.body.error.code, 'PRINT_AUTH_INVALID');

    const agents = await api.get('/print-agents', { token: managerToken, branchId });
    assert.equal(agents.body.agents.length, 0);

    const revokeAgain = await api.post(`/print-agents/${created.agent.id}/revoke`, {}, { token: managerToken, branchId });
    assert.equal(revokeAgain.status, 404);
    assert.equal(revokeAgain.body.error.code, 'PRINT_AGENT_NOT_FOUND');

    const waiter = await loginFixture(fixture, 'waiter');
    const waiterCreateAgent = await api.post('/print-agents', { name: 'Nope' }, { token: waiter, branchId });
    assert.equal(waiterCreateAgent.status, 403);
  });

  it('gates printing by plan feature and restaurant printing switch', async () => {
    const starter = await createTenant({ slug: 'starter-co', planCode: 'starter' });
    const starterManager = await loginFixture(starter, 'manager');
    const starterWaiter = await loginFixture(starter, 'waiter');
    const starterBranch = starter.branch._id;

    const starterOrder = await waiterOrder(starter, starterWaiter);
    assert.equal(await PrintJob.countDocuments({ tenant: starter.tenant._id }), 0);

    const starterAgent = await api.post('/print-agents', { name: 'PC' }, { token: starterManager, branchId: starterBranch });
    assert.equal(starterAgent.status, 403);
    assert.equal(starterAgent.body.error.code, 'PLAN_FEATURE');

    const starterJobs = await api.get('/print-jobs', { token: starterManager, branchId: starterBranch });
    assert.equal(starterJobs.status, 403);
    assert.equal(starterJobs.body.error.code, 'PLAN_FEATURE');

    const starterPrint = await api.post(
      `/orders/${starterOrder.id}/print`,
      { type: 'receipt' },
      { token: starterManager, branchId: starterBranch },
    );
    assert.equal(starterPrint.status, 403);
    assert.equal(starterPrint.body.error.code, 'PLAN_FEATURE');

    const starterQr = await api.post('/tables/print-qr', { tableIds: [] }, { token: starterManager, branchId: starterBranch });
    assert.equal(starterQr.status, 403);
    assert.equal(starterQr.body.error.code, 'PLAN_FEATURE');

    const pro = await createTenant({ slug: 'pro-co' });
    const proManager = await loginFixture(pro, 'manager');
    const proWaiter = await loginFixture(pro, 'waiter');
    const proBranch = pro.branch._id;

    await Tenant.updateOne({ _id: pro.tenant._id }, { $set: { printingEnabled: false } });
    const proOrder = await waiterOrder(pro, proWaiter);
    assert.equal(await PrintJob.countDocuments({ tenant: pro.tenant._id }), 0);

    const disabledPrint = await api.post(
      `/orders/${proOrder.id}/print`,
      { type: 'receipt' },
      { token: proManager, branchId: proBranch },
    );
    assert.equal(disabledPrint.status, 409);
    assert.equal(disabledPrint.body.error.code, 'PRINTING_DISABLED');

    const disabledQr = await api.post('/tables/print-qr', { tableIds: [] }, { token: proManager, branchId: proBranch });
    assert.equal(disabledQr.status, 409);
    assert.equal(disabledQr.body.error.code, 'PRINTING_DISABLED');

    const enable = await api.patch('/settings', { printingEnabled: true }, { token: proManager, branchId: proBranch });
    assert.equal(enable.status, 200);
    assert.equal(enable.body.tenant.printingEnabled, true);

    const receipt = await api.post(
      `/orders/${proOrder.id}/print`,
      { type: 'receipt' },
      { token: proManager, branchId: proBranch },
    );
    assert.equal(receipt.status, 201);
    assert.equal(receipt.body.jobs.length, 1);
    assert.equal(receipt.body.jobs[0].type, 'receipt');
    assert.equal(receipt.body.jobs[0].station, 'receipt');
    assert.ok(receipt.body.jobs[0].payload.includes('TOTAL:'));

    const qr = await api.post('/tables/print-qr', { tableIds: [] }, { token: proManager, branchId: proBranch });
    assert.equal(qr.status, 201);
    assert.equal(qr.body.job.type, 'qr_codes');
    assert.equal(qr.body.job.station, 'qr');
    assert.ok(qr.body.job.payload.includes(`/m/${pro.table1.qrCode}`));
    assert.ok(qr.body.job.payload.includes('TABLE T1'));
    assert.ok(qr.body.job.payload.includes('TABLE T2'));
  });

  it('enforces reprint permissions and queues receipts with payments', async () => {
    const fixture = await createTenant({ slug: 'alpha', secondBranch: true });
    const managerToken = await loginFixture(fixture, 'manager');
    const waiterToken = await loginFixture(fixture, 'waiter');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const branchId = fixture.branch._id;

    const order = await waiterOrder(fixture, waiterToken, {
      items: [
        { productId: String(fixture.products.burger._id), quantity: 2 },
        { productId: String(fixture.products.cola._id), quantity: 1 },
      ],
    });

    const initialJobs = await api.get('/print-jobs?type=kitchen_ticket', { token: managerToken, branchId });
    assert.equal(initialJobs.body.total, 2);

    const cashierKitchen = await api.post(
      `/orders/${order.id}/print`,
      { type: 'kitchen_ticket' },
      { token: cashierToken, branchId },
    );
    assert.equal(cashierKitchen.status, 403);
    assert.equal(cashierKitchen.body.error.code, 'FORBIDDEN');

    const managerKitchen = await api.post(
      `/orders/${order.id}/print`,
      { type: 'kitchen_ticket' },
      { token: managerToken, branchId },
    );
    assert.equal(managerKitchen.status, 201);
    assert.equal(managerKitchen.body.jobs.length, 2);
    assert.deepEqual(managerKitchen.body.jobs.map((j) => j.station).sort(), ['bar', 'kitchen']);
    assert.ok(managerKitchen.body.jobs.every((j) => j.type === 'kitchen_ticket'));

    const cashierReceipt = await api.post(
      `/orders/${order.id}/print`,
      { type: 'receipt' },
      { token: cashierToken, branchId },
    );
    assert.equal(cashierReceipt.status, 201);
    assert.equal(cashierReceipt.body.jobs.length, 1);
    assert.equal(cashierReceipt.body.jobs[0].type, 'receipt');
    assert.equal(cashierReceipt.body.jobs[0].station, 'receipt');

    const receiptsBefore = await api.get('/print-jobs?type=receipt', { token: managerToken, branchId });
    assert.equal(receiptsBefore.body.total, 1);

    await api.post('/cash-sessions', { openingFloatMinor: 0 }, { token: cashierToken, branchId });
    const partial = await api.post(`/orders/${order.id}/payments`, { amountMinor: 1000 }, { token: cashierToken, branchId });
    assert.equal(partial.status, 201);

    const paymentReceipts = await api.get('/print-jobs?type=payment_receipt', { token: managerToken, branchId });
    assert.equal(paymentReceipts.body.total, 1);
    assert.equal(paymentReceipts.body.jobs[0].station, 'receipt');
    assert.ok(paymentReceipts.body.jobs[0].payload.includes('PAYMENT RECEIPT'));
    assert.ok(paymentReceipts.body.jobs[0].payload.includes('Balance:'));
    assert.equal(paymentReceipts.body.jobs[0].orderNumber, order.orderNumber);

    const receiptsAfterPartial = await api.get('/print-jobs?type=receipt', { token: managerToken, branchId });
    assert.equal(receiptsAfterPartial.body.total, 1);

    const settle = await api.post(`/orders/${order.id}/payments`, { amountMinor: 2245 }, { token: cashierToken, branchId });
    assert.equal(settle.status, 201);

    const paymentReceiptsAfter = await api.get('/print-jobs?type=payment_receipt', { token: managerToken, branchId });
    assert.equal(paymentReceiptsAfter.body.total, 2);
    const receiptsAfterPaid = await api.get('/print-jobs?type=receipt', { token: managerToken, branchId });
    assert.equal(receiptsAfterPaid.body.total, 2);
    const fullReceipt = receiptsAfterPaid.body.jobs.find((j) => j.payload.includes('TOTAL:') && j.payload.includes('Due:   0.00 USD'));
    assert.ok(fullReceipt);
    assert.ok(fullReceipt.payload.includes('2x Classic Burger'));

    const otherBranchJobs = await api.get('/print-jobs', {
      token: managerToken,
      branchId: fixture.branches[1]._id,
    });
    assert.equal(otherBranchJobs.status, 200);
    assert.equal(otherBranchJobs.body.total, 0);

    const cashierOnPrinters = await api.get('/print-jobs', { token: cashierToken, branchId });
    assert.equal(cashierOnPrinters.status, 403);
  });
});
