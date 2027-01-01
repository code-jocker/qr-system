import { Order } from '../models/index.js';

const ACTIVE_ORDER_STATUSES = ['pending', 'preparing', 'ready', 'served'];

export function deriveTableStatus(order) {
  if (!order) return 'available';
  if (order.billRequestedAt && order.paymentStatus !== 'paid') return 'bill_requested';
  if (order.status === 'pending') return 'ordering';
  if (order.status === 'preparing') return 'occupied';
  if (order.status === 'ready') return 'needs_attention';
  if (order.status === 'served') return 'occupied';
  return 'available';
}

export function summarizeOrder(order) {
  if (!order) return null;
  const active = order.items.filter((item) => item.status !== 'cancelled');
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    source: order.source,
    customerName: order.customerName,
    totalMinor: order.totalMinor,
    paidMinor: order.paidMinor,
    billRequestedAt: order.billRequestedAt,
    createdAt: order.createdAt,
    itemCount: active.reduce((sum, item) => sum + item.quantity, 0),
    readyCount: active.filter((item) => item.status === 'ready').reduce((sum, item) => sum + item.quantity, 0),
  };
}

export async function getFloorTables(tenantId, branchId, tables) {
  const orders = await Order.find({
    tenant: tenantId,
    branch: branchId,
    status: { $in: ACTIVE_ORDER_STATUSES },
  })
    .sort({ createdAt: -1 })
    .limit(400);

  const byTable = new Map();
  for (const order of orders) {
    const key = String(order.table);
    if (byTable.has(key)) continue;
    if (order.status === 'served' && order.paymentStatus === 'paid') continue;
    if (order.status === 'served' && !order.billRequestedAt && order.paymentStatus === 'unpaid') {
      // served but unpaid: still occupies the table until settled or bill requested
      byTable.set(key, order);
      continue;
    }
    byTable.set(key, order);
  }

  return tables.map((table) => {
    const activeOrder = byTable.get(String(table._id)) || null;
    return {
      ...table.toJSON(),
      status: deriveTableStatus(activeOrder),
      activeOrder: summarizeOrder(activeOrder),
    };
  });
}
