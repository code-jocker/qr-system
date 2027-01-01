let ioRef = null;

export function setIo(io) {
  ioRef = io;
}

export function emitBranch(branchId, event, payload) {
  if (!ioRef || !branchId) return;
  ioRef.to(`branch:${branchId}`).emit(event, payload);
}

export function emitTenant(tenantId, event, payload) {
  if (!ioRef || !tenantId) return;
  ioRef.to(`tenant:${tenantId}`).emit(event, payload);
}

export function emitPlatform(event, payload) {
  if (!ioRef) return;
  ioRef.to('platform').emit(event, payload);
}

function publicTrackPayload(order) {
  if (!order) return order;
  return {
    id: order.id,
    orderNumber: order.orderNumber,
    status: order.status,
    paymentStatus: order.paymentStatus,
    subtotalMinor: order.subtotalMinor,
    taxRateBps: order.taxRateBps,
    taxMinor: order.taxMinor,
    totalMinor: order.totalMinor,
    paidMinor: order.paidMinor,
    customerName: order.customerName,
    billRequestedAt: order.billRequestedAt,
    servedAt: order.servedAt,
    cancelledAt: order.cancelledAt,
    createdAt: order.createdAt,
    items: (order.items || []).map((item) => ({
      id: item.id,
      name: item.name,
      quantity: item.quantity,
      priceMinor: item.priceMinor,
      notes: item.notes,
      status: item.status,
    })),
  };
}

export function emitOrder(order, event, payload) {
  emitBranch(order.branch, event, payload);
  if (order.publicToken && ioRef) {
    ioRef.to(`track:${order.publicToken}`).emit(event, publicTrackPayload(payload));
  }
}
