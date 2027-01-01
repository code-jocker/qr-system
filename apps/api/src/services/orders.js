import { Order, Product, Table, Payment, CashSession } from '../models/index.js';
import { AppError } from '../utils/errors.js';
import { computeOrderTotals, paymentStatusFor } from '../utils/money.js';
import { generateOrderNumber } from '../utils/tokens.js';
import { emitOrder, emitBranch } from './realtime.js';
import { queueOrderPrintJobs, queuePaymentPrintJobs } from './printing.js';

const OBJECT_ID = /^[a-f\d]{24}$/i;

export async function resolveOrderItems(tenantId, branchId, rawItems) {
  if (!Array.isArray(rawItems) || rawItems.length === 0) {
    throw new AppError(422, 'EMPTY_ORDER', 'Order must contain at least one item');
  }
  const ids = [...new Set(rawItems.map((item) => String(item.productId)))];
  for (const id of ids) {
    if (!OBJECT_ID.test(id)) throw new AppError(422, 'INVALID_PRODUCT', 'One of the products is invalid');
  }
  const products = await Product.find({ _id: { $in: ids }, tenant: tenantId });
  const byId = new Map(products.map((product) => [String(product._id), product]));

  return rawItems.map((raw) => {
    const product = byId.get(String(raw.productId));
    if (!product) throw new AppError(422, 'PRODUCT_NOT_FOUND', 'One of the products is no longer available');
    if (!product.isActive) throw new AppError(422, 'PRODUCT_UNAVAILABLE', `${product.name} is currently unavailable`);
    if (product.branches?.length && !product.branches.some((b) => String(b) === String(branchId))) {
      throw new AppError(422, 'PRODUCT_UNAVAILABLE', `${product.name} is not served at this branch`);
    }
    return {
      product: product._id,
      name: product.name,
      priceMinor: product.priceMinor,
      quantity: raw.quantity,
      notes: raw.notes || '',
      station: product.station,
      status: 'pending',
    };
  });
}

async function tableNameFor(tableId) {
  if (!tableId) return '';
  const table = await Table.findById(tableId).select('name').lean();
  return table?.name || '';
}

export function orderJson(order, extra = {}) {
  return { ...order.toJSON(), ...extra };
}

export async function createOrder({ tenant, branch, table, source, customerName = '', createdBy = null, rawItems }) {
  if (!table || !table.isActive) throw new AppError(409, 'TABLE_INACTIVE', 'This table is not available for ordering');
  const items = await resolveOrderItems(tenant._id, branch._id, rawItems);
  const totals = computeOrderTotals(items, tenant.taxRateBps);

  let order = null;
  for (let attempt = 0; attempt < 5; attempt += 1) {
    try {
      order = await Order.create({
        tenant: tenant._id,
        branch: branch._id,
        table: table._id,
        orderNumber: generateOrderNumber(),
        source,
        customerName: customerName || '',
        createdBy: createdBy || null,
        items,
        status: 'pending',
        subtotalMinor: totals.subtotalMinor,
        taxRateBps: tenant.taxRateBps,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
      });
      break;
    } catch (err) {
      if (err?.code === 11000 && attempt < 4) continue;
      throw err;
    }
  }
  if (!order) throw new AppError(500, 'ORDER_NUMBER_FAILED', 'Could not allocate an order number, please retry');

  emitOrder(order, 'order:created', orderJson(order, { tableName: table.name }));

  try {
    await queueOrderPrintJobs(order, { tenant, branch, table, createdBy });
  } catch (err) {
    console.error('[printing] failed to queue kitchen tickets', err.message);
  }

  return order;
}

export function recomputeOrderStatus(order) {
  if (order.status === 'cancelled') return 'cancelled';
  if (order.status === 'served') return 'served';
  const active = order.items.filter((item) => item.status !== 'cancelled');
  if (active.length === 0) return 'cancelled';
  if (active.every((item) => item.status === 'ready')) return 'ready';
  if (active.some((item) => item.status === 'preparing' || item.status === 'ready')) return 'preparing';
  return 'pending';
}

export async function applyItemStatus(order, itemId, newStatus) {
  if (order.status === 'cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Order is cancelled');
  if (order.status === 'served') throw new AppError(409, 'ORDER_SERVED', 'Order has already been served');

  const item = order.items.id(itemId);
  if (!item) throw new AppError(404, 'ITEM_NOT_FOUND', 'Order item not found');

  if (newStatus === 'cancelled' && order.paidMinor > 0) {
    throw new AppError(409, 'ORDER_PAID', 'Items cannot be cancelled after a payment has been recorded');
  }
  if (item.status === 'cancelled' && newStatus !== 'cancelled') {
    throw new AppError(409, 'ITEM_CANCELLED', 'Cancelled items cannot be reactivated');
  }

  item.status = newStatus;
  if (newStatus === 'ready') item.readyAt = new Date();
  if (newStatus === 'cancelled') item.cancelledAt = new Date();
  if (newStatus !== 'ready') item.readyAt = null;

  if (newStatus === 'cancelled') {
    const active = order.items.filter((entry) => entry.status !== 'cancelled');
    const totals = computeOrderTotals(active, order.taxRateBps);
    order.subtotalMinor = totals.subtotalMinor;
    order.taxMinor = totals.taxMinor;
    order.totalMinor = totals.totalMinor;
  }

  const previousOrderStatus = order.status;
  order.status = recomputeOrderStatus(order);
  await order.save();

  const payload = orderJson(order, { tableName: await tableNameFor(order.table) });
  emitOrder(order, 'order:item-updated', payload);
  emitOrder(order, 'order:updated', payload);
  if (order.status === 'ready' && previousOrderStatus !== 'ready') emitOrder(order, 'order:ready', payload);
  if (order.status === 'cancelled') emitOrder(order, 'order:cancelled', payload);
  return order;
}

export async function markOrderServed(order) {
  if (order.status === 'cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Order is cancelled');
  if (order.status === 'served') return order;
  order.status = 'served';
  order.servedAt = new Date();
  await order.save();
  const payload = orderJson(order, { tableName: await tableNameFor(order.table) });
  emitOrder(order, 'order:served', payload);
  emitOrder(order, 'order:updated', payload);
  return order;
}

export async function requestOrderBill(order) {
  if (order.status === 'cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Order is cancelled');
  if (order.paymentStatus === 'paid') throw new AppError(409, 'ALREADY_PAID', 'Order is already fully paid');
  if (!order.billRequestedAt) {
    order.billRequestedAt = new Date();
    await order.save();
    emitOrder(order, 'order:updated', orderJson(order, { tableName: await tableNameFor(order.table) }));
  }
  return order;
}

export async function cancelOrder(order, reason = '') {
  if (order.status === 'cancelled') return order;
  if (order.paidMinor > 0) throw new AppError(409, 'ORDER_PAID', 'Paid or partially paid orders cannot be cancelled');
  const now = new Date();
  order.status = 'cancelled';
  order.cancelledAt = now;
  order.cancelReason = reason || '';
  for (const item of order.items) {
    if (item.status !== 'cancelled') {
      item.status = 'cancelled';
      item.cancelledAt = now;
    }
  }
  await order.save();
  const payload = orderJson(order, { tableName: await tableNameFor(order.table) });
  emitOrder(order, 'order:cancelled', payload);
  emitOrder(order, 'order:updated', payload);
  return order;
}

export async function recordPayment(order, { amountMinor, method = 'cash', note = '' }, { actorId = null, tenant, branch }) {
  if (method !== 'cash') throw new AppError(422, 'UNSUPPORTED_METHOD', 'Only cash payments are enabled in this version');
  if (order.status === 'cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Cannot pay a cancelled order');

  const outstanding = order.totalMinor - order.paidMinor;
  if (amountMinor > outstanding) {
    throw new AppError(422, 'AMOUNT_EXCEEDS_BALANCE', 'Payment exceeds the outstanding balance', {
      outstandingMinor: outstanding,
    });
  }
  if (amountMinor <= 0) throw new AppError(422, 'INVALID_AMOUNT', 'Payment amount must be greater than zero');

  const session = await CashSession.findOne({ tenant: tenant._id, branch: branch._id, status: 'open' });
  if (!session) throw new AppError(409, 'NO_CASH_SESSION', 'Open a cash session before recording cash payments');

  let updated = null;
  let current = order;
  for (let attempt = 0; attempt < 4; attempt += 1) {
    const newPaid = current.paidMinor + amountMinor;
    const newStatus = paymentStatusFor(current.totalMinor, newPaid);
    updated = await Order.findOneAndUpdate(
      { _id: current._id, paidMinor: current.paidMinor, status: { $ne: 'cancelled' } },
      { $set: { paidMinor: newPaid, paymentStatus: newStatus } },
      { new: true },
    );
    if (updated) break;
    current = await Order.findById(order._id);
    if (!current) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    if (current.status === 'cancelled') throw new AppError(409, 'ORDER_CANCELLED', 'Cannot pay a cancelled order');
    if (amountMinor > current.totalMinor - current.paidMinor) {
      throw new AppError(422, 'AMOUNT_EXCEEDS_BALANCE', 'Payment exceeds the outstanding balance', {
        outstandingMinor: current.totalMinor - current.paidMinor,
      });
    }
  }
  if (!updated) throw new AppError(409, 'PAYMENT_CONFLICT', 'Payment could not be recorded due to a concurrent update, please retry');

  let payment;
  try {
    payment = await Payment.create({
      tenant: tenant._id,
      branch: branch._id,
      order: order._id,
      cashSession: session._id,
      amountMinor,
      method,
      receivedBy: actorId || null,
      note: note || '',
    });
  } catch (err) {
    await Order.updateOne(
      { _id: order._id, paidMinor: updated.paidMinor },
      { $set: { paidMinor: order.paidMinor, paymentStatus: order.paymentStatus } },
    );
    throw err;
  }

  const payload = orderJson(updated, { tableName: await tableNameFor(updated.table) });
  emitBranch(branch._id, 'payment:created', { order: payload, payment: payment.toJSON() });
  emitOrder(updated, 'order:updated', payload);

  try {
    const table = await Table.findById(updated.table);
    const payments = await Payment.find({ order: updated._id, tenant: tenant._id }).sort({ createdAt: 1 });
    await queuePaymentPrintJobs(updated, payment, { tenant, branch, table, payments, createdBy: actorId });
  } catch (err) {
    console.error('[printing] failed to queue payment print jobs', err.message);
  }

  return { order: updated, payment };
}
