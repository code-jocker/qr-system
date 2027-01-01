export const ROLES = {
  PLATFORM_ADMIN: 'platform_admin',
  MANAGER: 'manager',
  WAITER: 'waiter',
  KITCHEN: 'kitchen',
  CASHIER: 'cashier',
};

export const STAFF_ROLES = [ROLES.MANAGER, ROLES.WAITER, ROLES.KITCHEN, ROLES.CASHIER];

export const ORDER_STATUS = {
  PENDING: 'pending',
  PREPARING: 'preparing',
  READY: 'ready',
  SERVED: 'served',
  CANCELLED: 'cancelled',
};

export const ITEM_STATUS = {
  PENDING: 'pending',
  PREPARING: 'preparing',
  READY: 'ready',
  CANCELLED: 'cancelled',
};

export const STATIONS = ['kitchen', 'bar', 'dessert', 'other'];

export const PAYMENT_STATUS = {
  UNPAID: 'unpaid',
  PARTIAL: 'partial',
  PAID: 'paid',
};

export const PAYMENT_METHODS = {
  CASH: 'cash',
};

export const SUBSCRIPTION_STATUS = {
  TRIAL: 'trial',
  ACTIVE: 'active',
  PAST_DUE: 'past_due',
  SUSPENDED: 'suspended',
  CANCELLED: 'cancelled',
};

export const TABLE_STATUS = {
  AVAILABLE: 'available',
  ORDERING: 'ordering',
  OCCUPIED: 'occupied',
  NEEDS_ATTENTION: 'needs_attention',
  BILL_REQUESTED: 'bill_requested',
};

export const PRINT_JOB_TYPES = {
  KITCHEN_TICKET: 'kitchen_ticket',
  RECEIPT: 'receipt',
  PAYMENT_RECEIPT: 'payment_receipt',
  QR_CODES: 'qr_codes',
};

export const PRINT_JOB_STATUS = {
  QUEUED: 'queued',
  PRINTING: 'printing',
  PRINTED: 'printed',
  FAILED: 'failed',
  CANCELLED: 'cancelled',
};

export const PRINT_STATIONS = ['kitchen', 'bar', 'dessert', 'other', 'receipt', 'qr'];

export const PLAN_FEATURES = ['printing', 'reports', 'multiBranch', 'auditLogs'];

export function formatMoney(minor, currency = 'USD') {
  const value = (Number(minor) || 0) / 100;
  try {
    return new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(value);
  } catch {
    return `${value.toFixed(2)} ${currency}`;
  }
}

export function formatMinorPlain(minor) {
  return ((Number(minor) || 0) / 100).toFixed(2);
}
