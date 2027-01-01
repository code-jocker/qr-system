import QRCode from 'qrcode';
import { env } from '../config/env.js';
import { PrintJob, Printer, Subscription } from '../models/index.js';
import { emitBranch } from './realtime.js';

const DIVIDER = '--------------------------------';

export function formatDateTime(date, timezone = 'UTC') {
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: timezone || 'UTC',
      dateStyle: 'medium',
      timeStyle: 'short',
    }).format(date);
  } catch {
    return new Date(date).toISOString();
  }
}

const money = (minor, currency) => `${(Number(minor || 0) / 100).toFixed(2)} ${currency}`;

function center(text, width = 40) {
  const value = String(text || '');
  if (value.length >= width) return value;
  const pad = Math.floor((width - value.length) / 2);
  return `${' '.repeat(pad)}${value}`;
}

export async function resolvePrinterDestination(tenantId, branchId, station) {
  const printer = await Printer.findOne({ tenant: tenantId, branch: branchId, station, isActive: true }).sort({
    isDefault: -1,
    createdAt: 1,
  });
  if (!printer) return '';
  return printer.systemName || printer.name;
}

export async function createPrintJob({ tenantId, branchId, orderId = null, type, station, payload, createdBy = null }) {
  if (!payload || !String(payload).trim()) return null;
  const printer = await resolvePrinterDestination(tenantId, branchId, station);
  const job = await PrintJob.create({
    tenant: tenantId,
    branch: branchId,
    order: orderId,
    type,
    station,
    printer,
    payload,
    createdBy,
  });
  emitBranch(branchId, 'print:job', { job: job.toJSON() });
  return job;
}

async function printingAllowed(tenantId) {
  const sub = await Subscription.findOne({ tenant: tenantId }).populate('plan');
  return Boolean(sub?.plan?.features?.printing);
}

export function buildKitchenTicket({ tenant, branch, tableName, order, station }) {
  const items = order.items.filter((item) => item.station === station && item.status !== 'cancelled');
  const lines = [
    center(tenant.name.toUpperCase()),
    center(branch.name),
    DIVIDER,
    center(`${station.toUpperCase()} TICKET`),
    DIVIDER,
    `Order:   ${order.orderNumber}`,
    `Table:   ${tableName || '-'}`,
    `Source:  ${order.source === 'qr' ? 'Customer QR' : 'Waiter'}`,
    `Customer:${order.customerName || ' Guest'}`,
    `Time:    ${formatDateTime(new Date(), tenant.timezone)}`,
    DIVIDER,
    ...items.map((item) => `${item.quantity}x ${item.name}${item.notes ? `\n   NOTE: ${item.notes}` : ''}`),
    DIVIDER,
    '',
    '',
  ];
  return lines.join('\n');
}

export function buildReceipt({ tenant, branch, tableName, order, payments = [] }) {
  const lines = [
    center(tenant.name.toUpperCase()),
    tenant.receiptHeader ? center(tenant.receiptHeader) : null,
    center(branch.name),
    branch.address ? center(branch.address) : null,
    DIVIDER,
    `Order:  ${order.orderNumber}`,
    `Table:  ${tableName || '-'}`,
    `Date:   ${formatDateTime(order.servedAt || order.createdAt, tenant.timezone)}`,
    `Guest:  ${order.customerName || 'Guest'}`,
    DIVIDER,
  ].filter((entry) => entry !== null);

  for (const item of order.items) {
    if (item.status === 'cancelled') continue;
    lines.push(`${item.quantity}x ${item.name}`);
    lines.push(`   ${money(item.priceMinor * item.quantity, tenant.currency)}`);
    if (item.notes) lines.push(`   * ${item.notes}`);
  }

  lines.push(DIVIDER);
  lines.push(`Subtotal: ${money(order.subtotalMinor, tenant.currency)}`);
  lines.push(`Tax (${(order.taxRateBps / 100).toFixed(2)}%): ${money(order.taxMinor, tenant.currency)}`);
  lines.push(`TOTAL: ${money(order.totalMinor, tenant.currency)}`);
  lines.push(`Paid:  ${money(order.paidMinor, tenant.currency)}`);
  lines.push(`Due:   ${money(Math.max(0, order.totalMinor - order.paidMinor), tenant.currency)}`);
  if (payments.length) {
    lines.push(DIVIDER);
    for (const payment of payments) {
      lines.push(`${payment.method.toUpperCase()} ${money(payment.amountMinor, tenant.currency)}  ${formatDateTime(payment.createdAt, tenant.timezone)}`);
    }
  }
  lines.push(DIVIDER);
  lines.push(center(tenant.receiptFooter || 'Thank you!'));
  lines.push('', '');
  return lines.join('\n');
}

export function buildPaymentReceipt({ tenant, branch, tableName, order, payment }) {
  const balance = Math.max(0, order.totalMinor - order.paidMinor);
  return [
    center(tenant.name.toUpperCase()),
    center(branch.name),
    DIVIDER,
    center('PAYMENT RECEIPT'),
    DIVIDER,
    `Order:  ${order.orderNumber}`,
    `Table:  ${tableName || '-'}`,
    `Date:   ${formatDateTime(payment.createdAt || new Date(), tenant.timezone)}`,
    DIVIDER,
    `Amount: ${money(payment.amountMinor, tenant.currency)}`,
    `Method: ${payment.method.toUpperCase()}`,
    `Total:  ${money(order.totalMinor, tenant.currency)}`,
    `Paid:   ${money(order.paidMinor, tenant.currency)}`,
    `Balance:${money(balance, tenant.currency)}`,
    DIVIDER,
    center(tenant.receiptFooter || 'Thank you!'),
    '',
    '',
  ].join('\n');
}

export async function buildQrSheetPayload(tenant, branch, tables) {
  const chunks = [center(tenant.name.toUpperCase()), center(branch.name), center('TABLE QR CODES'), DIVIDER];
  for (const table of tables) {
    const url = `${env.publicWebOrigin}/m/${table.qrCode}`;
    chunks.push('', center(`TABLE ${table.name}`), center(url), '');
    try {
      const art = await QRCode.toString(url, { type: 'utf8', errorCorrectionLevel: 'M', margin: 1 });
      chunks.push(art.replace(/\s+$/gm, ''));
    } catch {
      chunks.push('(QR render failed)');
    }
    chunks.push(DIVIDER);
  }
  chunks.push('', '');
  return chunks.join('\n');
}

export async function queueOrderPrintJobs(order, { tenant, branch, table, createdBy = null }) {
  if (!tenant.printingEnabled) return [];
  if (!(await printingAllowed(tenant._id))) return [];
  const stations = [...new Set(order.items.filter((item) => item.status !== 'cancelled').map((item) => item.station))];
  const jobs = [];
  for (const station of stations) {
    const payload = buildKitchenTicket({ tenant, branch, tableName: table?.name || '', order, station });
    const job = await createPrintJob({
      tenantId: tenant._id,
      branchId: branch._id,
      orderId: order._id,
      type: 'kitchen_ticket',
      station,
      payload,
      createdBy,
    });
    if (job) jobs.push(job);
  }
  return jobs;
}

export async function queuePaymentPrintJobs(order, payment, { tenant, branch, table, payments = [], createdBy = null }) {
  if (!tenant.printingEnabled) return [];
  if (!(await printingAllowed(tenant._id))) return [];
  const jobs = [];
  const paymentJob = await createPrintJob({
    tenantId: tenant._id,
    branchId: branch._id,
    orderId: order._id,
    type: 'payment_receipt',
    station: 'receipt',
    payload: buildPaymentReceipt({ tenant, branch, tableName: table?.name || '', order, payment }),
    createdBy,
  });
  if (paymentJob) jobs.push(paymentJob);

  if (order.paymentStatus === 'paid') {
    const receiptJob = await createPrintJob({
      tenantId: tenant._id,
      branchId: branch._id,
      orderId: order._id,
      type: 'receipt',
      station: 'receipt',
      payload: buildReceipt({ tenant, branch, tableName: table?.name || '', order, payments }),
      createdBy,
    });
    if (receiptJob) jobs.push(receiptJob);
  }
  return jobs;
}

export async function queueReceiptReprint(order, { tenant, branch, table, payments, createdBy }) {
  return createPrintJob({
    tenantId: tenant._id,
    branchId: branch._id,
    orderId: order._id,
    type: 'receipt',
    station: 'receipt',
    payload: buildReceipt({ tenant, branch, tableName: table?.name || '', order, payments }),
    createdBy,
  });
}
