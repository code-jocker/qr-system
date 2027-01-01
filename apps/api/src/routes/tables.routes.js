import { Router } from 'express';
import QRCode from 'qrcode';
import { z } from 'zod';
import { Table, Order, PrintJob } from '../models/index.js';
import {
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole,
  resolveBranch,
  requireFeature,
} from '../middleware/auth.js';
import { validateBody, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { env } from '../config/env.js';
import { getFloorTables } from '../services/floor.js';
import { buildQrSheetPayload, createPrintJob } from '../services/printing.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription, resolveBranch);

const tableSchema = z.object({
  name: z.string().trim().min(1).max(40),
  seats: z.number().int().min(1).max(100).optional().default(4),
  sortOrder: z.number().int().min(-1000).max(1000).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = { tenant: req.ctx.tenant._id, branch: req.branch._id };
    if (req.query.floor === '1') {
      filter.isActive = true;
      const tables = await Table.find(filter).sort({ sortOrder: 1, name: 1 });
      return res.json({ tables: await getFloorTables(req.ctx.tenant._id, req.branch._id, tables) });
    }
    if (req.user.role !== 'manager' || req.query.includeInactive !== '1') filter.isActive = true;
    const tables = await Table.find(filter).sort({ sortOrder: 1, name: 1 });
    return res.json({ tables: tables.map((t) => t.toJSON()) });
  }),
);

router.post(
  '/',
  requireRole('manager'),
  validateBody(tableSchema),
  asyncHandler(async (req, res) => {
    const { name, seats, sortOrder, isActive } = req.body;
    const duplicate = await Table.exists({ tenant: req.ctx.tenant._id, branch: req.branch._id, name });
    if (duplicate) throw new AppError(409, 'TABLE_EXISTS', 'A table with this name already exists in this branch');
    const table = await Table.create({ tenant: req.ctx.tenant._id, branch: req.branch._id, name, seats, sortOrder, isActive });
    await audit(req, { action: 'table.created', entityType: 'Table', entityId: table.id, summary: `Created table ${table.name}` });
    res.status(201).json({ table: table.toJSON() });
  }),
);

router.patch(
  '/:id',
  requireRole('manager'),
  requireObjectIdParam(),
  validateBody(tableSchema.partial()),
  asyncHandler(async (req, res) => {
    const table = await Table.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!table) throw new AppError(404, 'TABLE_NOT_FOUND', 'Table not found');
    if (req.body.name && req.body.name !== table.name) {
      const duplicate = await Table.exists({ tenant: req.ctx.tenant._id, branch: req.branch._id, name: req.body.name, _id: { $ne: table._id } });
      if (duplicate) throw new AppError(409, 'TABLE_EXISTS', 'A table with this name already exists in this branch');
    }
    Object.assign(table, req.body);
    await table.save();
    await audit(req, { action: 'table.updated', entityType: 'Table', entityId: table.id, summary: `Updated table ${table.name}` });
    res.json({ table: table.toJSON() });
  }),
);

router.delete(
  '/:id',
  requireRole('manager'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const table = await Table.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!table) throw new AppError(404, 'TABLE_NOT_FOUND', 'Table not found');
    const used = await Order.exists({ tenant: req.ctx.tenant._id, branch: req.branch._id, table: table._id });
    if (used) {
      throw new AppError(409, 'TABLE_IN_USE', 'This table has order history. Disable it instead of deleting it.');
    }
    await table.deleteOne();
    await audit(req, { action: 'table.deleted', entityType: 'Table', entityId: table.id, summary: `Deleted table ${table.name}` });
    res.json({ ok: true });
  }),
);

router.get(
  '/:id/qr',
  requireRole('manager', 'waiter'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const table = await Table.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!table) throw new AppError(404, 'TABLE_NOT_FOUND', 'Table not found');
    const url = `${env.publicWebOrigin}/m/${table.qrCode}`;
    const format = req.query.format === 'svg' ? 'svg' : 'png';
    const dataUrl =
      format === 'svg'
        ? `data:image/svg+xml;base64,${Buffer.from(
            await QRCode.toString(url, { type: 'svg', margin: 2, color: { dark: '#111827', light: '#FFFFFF' } }),
          ).toString('base64')}`
        : await QRCode.toDataURL(url, { width: 640, margin: 2, color: { dark: '#111827', light: '#FFFFFF' } });
    res.json({ url, dataUrl, tableName: table.name, tableId: table.id, qrCode: table.qrCode });
  }),
);

router.post(
  '/print-qr',
  requireRole('manager'),
  requireFeature('printing'),
  validateBody(z.object({ tableIds: z.array(z.string().regex(/^[a-f\d]{24}$/i)).max(200).optional().default([]) })),
  asyncHandler(async (req, res) => {
    if (!req.ctx.tenant.printingEnabled) throw new AppError(409, 'PRINTING_DISABLED', 'Printing is disabled in restaurant settings');
    const filter = { tenant: req.ctx.tenant._id, branch: req.branch._id, isActive: true };
    if (req.body.tableIds.length) filter._id = { $in: req.body.tableIds };
    const tables = await Table.find(filter).sort({ sortOrder: 1, name: 1 });
    if (!tables.length) throw new AppError(422, 'NO_TABLES', 'No active tables to print');
    const payload = await buildQrSheetPayload(req.ctx.tenant, req.branch, tables);
    const job = await createPrintJob({
      tenantId: req.ctx.tenant._id,
      branchId: req.branch._id,
      type: 'qr_codes',
      station: 'qr',
      payload,
      createdBy: req.user._id,
    });
    await audit(req, { action: 'print_job.queued', entityType: 'PrintJob', entityId: job.id, summary: `Queued QR sheet for ${tables.length} table(s)` });
    res.status(201).json({ job: job.toJSON() });
  }),
);

export { PrintJob };
export default router;
