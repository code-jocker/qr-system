import { Router } from 'express';
import { z } from 'zod';
import { Order, Table, Payment, Branch, User } from '../models/index.js';
import {
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole,
  resolveBranch,
  requireFeature,
} from '../middleware/auth.js';
import { validateBody, validateQuery, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import {
  createOrder,
  orderJson,
  applyItemStatus,
  markOrderServed,
  requestOrderBill,
  cancelOrder,
  recordPayment,
} from '../services/orders.js';
import { buildKitchenTicket, createPrintJob, queueReceiptReprint } from '../services/printing.js';
import { audit } from '../services/audit.js';

const router = Router();
const oidString = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription, resolveBranch);

const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const isValidDate = (value) => !Number.isNaN(Date.parse(value));

const listQuery = z.object({
  status: z.enum(['pending', 'preparing', 'ready', 'served', 'cancelled', 'active']).optional(),
  paymentStatus: z.enum(['unpaid', 'partial', 'paid']).optional(),
  search: z.string().trim().max(100).optional().default(''),
  from: z.string().refine(isValidDate, 'Invalid date').optional(),
  to: z.string().refine(isValidDate, 'Invalid date').optional(),
  page: z.coerce.number().int().min(1).max(10000).optional().default(1),
  limit: z.coerce.number().int().min(1).max(100).optional().default(50),
});

async function branchTableMap(tenantId, branchId) {
  const tables = await Table.find({ tenant: tenantId, branch: branchId }).select('name');
  return new Map(tables.map((t) => [String(t._id), t.name]));
}

router.get(
  '/orders',
  validateQuery(listQuery),
  asyncHandler(async (req, res) => {
    const { status, paymentStatus, search, from, to, page, limit } = req.validatedQuery;
    const filter = { tenant: req.ctx.tenant._id, branch: req.branch._id };
    if (status === 'active') filter.status = { $in: ['pending', 'preparing', 'ready'] };
    else if (status) filter.status = status;
    if (paymentStatus) filter.paymentStatus = paymentStatus;
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      const tables = await Table.find({ tenant: req.ctx.tenant._id, branch: req.branch._id, name: regex }).select('_id');
      filter.$or = [{ orderNumber: regex }, { customerName: regex }, ...(tables.length ? [{ table: { $in: tables.map((t) => t._id) } }] : [])];
    }

    const [orders, total, tableMap] = await Promise.all([
      Order.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Order.countDocuments(filter),
      branchTableMap(req.ctx.tenant._id, req.branch._id),
    ]);
    res.json({
      orders: orders.map((o) => orderJson(o, { tableName: tableMap.get(String(o.table)) || '' })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
      limit,
    });
  }),
);

router.get(
  '/orders/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const [payments, table] = await Promise.all([
      Payment.find({ order: order._id, tenant: req.ctx.tenant._id }).sort({ createdAt: 1 }),
      Table.findById(order.table).select('name'),
    ]);
    res.json({
      order: orderJson(order, { tableName: table?.name || '' }),
      payments: payments.map((p) => p.toJSON()),
    });
  }),
);

router.post(
  '/orders',
  requireRole('waiter', 'manager'),
  validateBody(
    z.object({
      tableId: oidString,
      customerName: z.string().trim().max(120).optional().default(''),
      items: z
        .array(
          z.object({
            productId: oidString,
            quantity: z.number().int().min(1).max(99),
            notes: z.string().trim().max(300).optional().default(''),
          }),
        )
        .min(1)
        .max(60),
    }),
  ),
  asyncHandler(async (req, res) => {
    const table = await Table.findOne({ _id: req.body.tableId, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!table) throw new AppError(404, 'TABLE_NOT_FOUND', 'Table not found in this branch');
    const order = await createOrder({
      tenant: req.ctx.tenant,
      branch: req.branch,
      table,
      source: 'waiter',
      customerName: req.body.customerName,
      createdBy: req.user._id,
      rawItems: req.body.items,
    });
    await audit(req, {
      action: 'order.created',
      entityType: 'Order',
      entityId: order.id,
      summary: `Waiter order ${order.orderNumber} for table ${table.name}`,
      meta: { totalMinor: order.totalMinor, itemCount: order.items.length },
    });
    res.status(201).json({ order: orderJson(order, { tableName: table.name }) });
  }),
);

router.patch(
  '/orders/:id/items/:itemId',
  requireRole('kitchen', 'manager'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const { itemId } = req.params;
    if (!/^[a-f\d]{24}$/i.test(itemId)) throw new AppError(400, 'BAD_ID', 'Malformed item identifier');
    const parsed = z.object({ status: z.enum(['pending', 'preparing', 'ready', 'cancelled']) }).safeParse(req.body ?? {});
    if (!parsed.success) throw new AppError(422, 'VALIDATION_ERROR', 'Invalid item status');
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const updated = await applyItemStatus(order, itemId, parsed.data.status);
    const table = await Table.findById(updated.table).select('name');
    await audit(req, {
      action: 'order.item_status',
      entityType: 'Order',
      entityId: updated.id,
      summary: `Item marked ${parsed.data.status} on ${updated.orderNumber}`,
      meta: { itemId, status: parsed.data.status, orderStatus: updated.status },
    });
    res.json({ order: orderJson(updated, { tableName: table?.name || '' }) });
  }),
);

router.patch(
  '/orders/:id/serve',
  requireRole('waiter', 'manager'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const updated = await markOrderServed(order);
    const table = await Table.findById(updated.table).select('name');
    await audit(req, { action: 'order.served', entityType: 'Order', entityId: updated.id, summary: `Order ${updated.orderNumber} served` });
    res.json({ order: orderJson(updated, { tableName: table?.name || '' }) });
  }),
);

router.post(
  '/orders/:id/request-bill',
  requireRole('waiter', 'manager'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const updated = await requestOrderBill(order);
    const table = await Table.findById(updated.table).select('name');
    await audit(req, { action: 'order.bill_requested', entityType: 'Order', entityId: updated.id, summary: `Bill requested for ${updated.orderNumber}` });
    res.json({ order: orderJson(updated, { tableName: table?.name || '' }) });
  }),
);

router.patch(
  '/orders/:id/cancel',
  requireRole('waiter', 'manager'),
  requireObjectIdParam(),
  validateBody(z.object({ reason: z.string().trim().max(300).optional().default('') })),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const updated = await cancelOrder(order, req.body.reason);
    const table = await Table.findById(updated.table).select('name');
    await audit(req, { action: 'order.cancelled', entityType: 'Order', entityId: updated.id, summary: `Order ${updated.orderNumber} cancelled`, meta: { reason: req.body.reason } });
    res.json({ order: orderJson(updated, { tableName: table?.name || '' }) });
  }),
);

router.post(
  '/orders/:id/payments',
  requireRole('cashier', 'manager'),
  requireObjectIdParam(),
  validateBody(
    z.object({
      amountMinor: z.number().int().min(1).max(100000000),
      method: z.enum(['cash']).optional().default('cash'),
      note: z.string().trim().max(200).optional().default(''),
    }),
  ),
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const { order: updated, payment } = await recordPayment(order, req.body, {
      actorId: req.user._id,
      tenant: req.ctx.tenant,
      branch: req.branch,
    });
    const table = await Table.findById(updated.table).select('name');
    await audit(req, {
      action: 'payment.created',
      entityType: 'Payment',
      entityId: payment.id,
      summary: `Cash payment of ${payment.amountMinor} on ${updated.orderNumber}`,
      meta: { orderId: updated.id, amountMinor: payment.amountMinor, paymentStatus: updated.paymentStatus },
    });
    res.status(201).json({ order: orderJson(updated, { tableName: table?.name || '' }), payment: payment.toJSON() });
  }),
);

router.post(
  '/orders/:id/print',
  requireRole('cashier', 'manager'),
  requireFeature('printing'),
  requireObjectIdParam(),
  validateBody(z.object({ type: z.enum(['kitchen_ticket', 'receipt']) })),
  asyncHandler(async (req, res) => {
    if (!req.ctx.tenant.printingEnabled) throw new AppError(409, 'PRINTING_DISABLED', 'Printing is disabled in restaurant settings');
    const order = await Order.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const table = await Table.findById(order.table).select('name');
    const jobs = [];

    if (req.body.type === 'kitchen_ticket') {
      if (req.user.role !== 'manager') throw new AppError(403, 'FORBIDDEN', 'Only managers can reprint kitchen tickets');
      const stations = [...new Set(order.items.filter((item) => item.status !== 'cancelled').map((item) => item.station))];
      for (const station of stations) {
        const job = await createPrintJob({
          tenantId: req.ctx.tenant._id,
          branchId: req.branch._id,
          orderId: order._id,
          type: 'kitchen_ticket',
          station,
          payload: buildKitchenTicket({ tenant: req.ctx.tenant, branch: req.branch, tableName: table?.name || '', order, station }),
          createdBy: req.user._id,
        });
        if (job) jobs.push(job);
      }
    } else {
      const payments = await Payment.find({ order: order._id, tenant: req.ctx.tenant._id }).sort({ createdAt: 1 });
      const job = await queueReceiptReprint(order, { tenant: req.ctx.tenant, branch: req.branch, table, payments, createdBy: req.user._id });
      if (job) jobs.push(job);
    }
    await audit(req, { action: 'print_job.queued', entityType: 'Order', entityId: order.id, summary: `Queued ${req.body.type} print for ${order.orderNumber}` });
    res.status(201).json({ jobs: jobs.map((j) => j.toJSON()) });
  }),
);

export { Branch, User };
export default router;
