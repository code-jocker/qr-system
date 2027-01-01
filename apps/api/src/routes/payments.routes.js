import { Router } from 'express';
import { z } from 'zod';
import { Payment, CashSession, Order, Table } from '../models/index.js';
import { authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole, resolveBranch } from '../middleware/auth.js';
import { validateBody, validateQuery, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { buildReceipt } from '../services/printing.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole('cashier', 'manager'), resolveBranch);

const isValidDate = (value) => !Number.isNaN(Date.parse(value));

async function cashTotalsBySession(tenantId, branchId, sessionIds) {
  if (!sessionIds.length) return new Map();
  const rows = await Payment.aggregate([
    { $match: { tenant: tenantId, branch: branchId, cashSession: { $in: sessionIds } } },
    { $group: { _id: '$cashSession', totalMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } },
  ]);
  return new Map(rows.map((row) => [String(row._id), { totalMinor: row.totalMinor, count: row.count }]));
}

async function enrichPayments(payments) {
  const orderIds = [...new Set(payments.map((p) => String(p.order)))];
  const orders = await Order.find({ _id: { $in: orderIds } }).select('orderNumber table');
  const tableIds = [...new Set(orders.map((o) => String(o.table)))];
  const tables = await Table.find({ _id: { $in: tableIds } }).select('name');
  const orderMap = new Map(orders.map((o) => [String(o._id), o]));
  const tableMap = new Map(tables.map((t) => [String(t._id), t.name]));
  return payments.map((payment) => {
    const order = orderMap.get(String(payment.order));
    return {
      ...payment.toJSON(),
      orderNumber: order?.orderNumber || '',
      tableName: order ? tableMap.get(String(order.table)) || '' : '',
    };
  });
}

router.get(
  '/payments',
  validateQuery(
    z.object({
      from: z.string().refine(isValidDate, 'Invalid date').optional(),
      to: z.string().refine(isValidDate, 'Invalid date').optional(),
      sessionId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      orderId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(50),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { from, to, sessionId, orderId, page, limit } = req.validatedQuery;
    const filter = { tenant: req.ctx.tenant._id, branch: req.branch._id };
    if (sessionId) filter.cashSession = sessionId;
    if (orderId) filter.order = orderId;
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
    const [payments, total] = await Promise.all([
      Payment.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Payment.countDocuments(filter),
    ]);
    res.json({
      payments: await enrichPayments(payments),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

router.get(
  '/cash-sessions',
  validateQuery(z.object({ status: z.enum(['open', 'closed']).optional() })),
  asyncHandler(async (req, res) => {
    const filter = { tenant: req.ctx.tenant._id, branch: req.branch._id };
    if (req.validatedQuery.status) filter.status = req.validatedQuery.status;
    const sessions = await CashSession.find(filter).sort({ openedAt: -1 }).limit(60);
    const totals = await cashTotalsBySession(req.ctx.tenant._id, req.branch._id, sessions.map((s) => s._id));
    res.json({
      sessions: sessions.map((session) => {
        const cash = totals.get(String(session._id)) || { totalMinor: 0, count: 0 };
        return {
          ...session.toJSON(),
          cashPaymentsMinor: cash.totalMinor,
          paymentsCount: cash.count,
          liveExpectedCashMinor: session.openingFloatMinor + cash.totalMinor,
        };
      }),
    });
  }),
);

router.get(
  '/cash-sessions/current',
  asyncHandler(async (req, res) => {
    const session = await CashSession.findOne({ tenant: req.ctx.tenant._id, branch: req.branch._id, status: 'open' });
    if (!session) return res.json({ session: null });
    const totals = await cashTotalsBySession(req.ctx.tenant._id, req.branch._id, [session._id]);
    const cash = totals.get(String(session._id)) || { totalMinor: 0, count: 0 };
    const payments = await Payment.find({ cashSession: session._id, tenant: req.ctx.tenant._id }).sort({ createdAt: -1 }).limit(10);
    return res.json({
      session: {
        ...session.toJSON(),
        cashPaymentsMinor: cash.totalMinor,
        paymentsCount: cash.count,
        expectedCashMinor: session.openingFloatMinor + cash.totalMinor,
      },
      payments: await enrichPayments(payments),
    });
  }),
);

router.post(
  '/cash-sessions',
  validateBody(z.object({ openingFloatMinor: z.number().int().min(0).max(1000000000).optional().default(0) })),
  asyncHandler(async (req, res) => {
    const existing = await CashSession.findOne({ tenant: req.ctx.tenant._id, branch: req.branch._id, status: 'open' });
    if (existing) throw new AppError(409, 'SESSION_OPEN', 'A cash session is already open for this branch');
    let session;
    try {
      session = await CashSession.create({
        tenant: req.ctx.tenant._id,
        branch: req.branch._id,
        openedBy: req.user._id,
        openingFloatMinor: req.body.openingFloatMinor,
      });
    } catch (err) {
      if (err?.code === 11000) throw new AppError(409, 'SESSION_OPEN', 'A cash session is already open for this branch');
      throw err;
    }
    await audit(req, { action: 'cash_session.opened', entityType: 'CashSession', entityId: session.id, summary: `Opened cash session with float ${session.openingFloatMinor}` });
    res.status(201).json({
      session: { ...session.toJSON(), cashPaymentsMinor: 0, paymentsCount: 0, expectedCashMinor: session.openingFloatMinor },
    });
  }),
);

router.post(
  '/cash-sessions/:id/close',
  requireObjectIdParam(),
  validateBody(
    z.object({
      countedCashMinor: z.number().int().min(0).max(1000000000),
      note: z.string().trim().max(300).optional().default(''),
    }),
  ),
  asyncHandler(async (req, res) => {
    const session = await CashSession.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Cash session not found');
    if (session.status !== 'open') throw new AppError(409, 'SESSION_CLOSED', 'This cash session is already closed');

    const totals = await cashTotalsBySession(req.ctx.tenant._id, req.branch._id, [session._id]);
    const cash = totals.get(String(session._id)) || { totalMinor: 0, count: 0 };
    const expected = session.openingFloatMinor + cash.totalMinor;
    const difference = req.body.countedCashMinor - expected;

    session.status = 'closed';
    session.closedBy = req.user._id;
    session.closedAt = new Date();
    session.expectedCashMinor = expected;
    session.countedCashMinor = req.body.countedCashMinor;
    session.differenceMinor = difference;
    session.note = req.body.note;
    await session.save();

    await audit(req, {
      action: 'cash_session.closed',
      entityType: 'CashSession',
      entityId: session.id,
      summary: `Closed cash session; expected ${expected}, counted ${req.body.countedCashMinor}`,
      meta: { expectedCashMinor: expected, countedCashMinor: req.body.countedCashMinor, differenceMinor: difference },
    });
    res.json({ session: { ...session.toJSON(), cashPaymentsMinor: cash.totalMinor, paymentsCount: cash.count } });
  }),
);

router.get(
  '/cash-sessions/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const session = await CashSession.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!session) throw new AppError(404, 'SESSION_NOT_FOUND', 'Cash session not found');
    const totals = await cashTotalsBySession(req.ctx.tenant._id, req.branch._id, [session._id]);
    const cash = totals.get(String(session._id)) || { totalMinor: 0, count: 0 };
    const payments = await Payment.find({ cashSession: session._id, tenant: req.ctx.tenant._id }).sort({ createdAt: 1 });
    res.json({
      session: {
        ...session.toJSON(),
        cashPaymentsMinor: cash.totalMinor,
        paymentsCount: cash.count,
        expectedCashMinor: session.expectedCashMinor ?? session.openingFloatMinor + cash.totalMinor,
      },
      payments: await enrichPayments(payments),
    });
  }),
);

router.get(
  '/receipts/order/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const [payments, table] = await Promise.all([
      Payment.find({ order: order._id, tenant: req.ctx.tenant._id }).sort({ createdAt: 1 }),
      Table.findById(order.table).select('name'),
    ]);
    const text = buildReceipt({
      tenant: req.ctx.tenant,
      branch: req.branch,
      tableName: table?.name || '',
      order,
      payments,
    });
    res.json({
      order: order.toJSON(),
      payments: payments.map((p) => p.toJSON()),
      tableName: table?.name || '',
      receipt: { text },
      tenant: {
        name: req.ctx.tenant.name,
        currency: req.ctx.tenant.currency,
        timezone: req.ctx.tenant.timezone,
        receiptHeader: req.ctx.tenant.receiptHeader,
        receiptFooter: req.ctx.tenant.receiptFooter,
        logoUrl: req.ctx.tenant.logoUrl,
      },
      branch: { name: req.branch.name, address: req.branch.address, phone: req.branch.phone },
    });
  }),
);

export default router;
