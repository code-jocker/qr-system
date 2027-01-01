import { Router } from 'express';
import { z } from 'zod';
import { Printer, PrintJob, PrintAgent, Order } from '../models/index.js';
import {
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole,
  requireFeature,
  resolveBranch,
} from '../middleware/auth.js';
import { validateBody, validateQuery, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { hashToken, randomToken } from '../utils/tokens.js';
import { emitBranch } from '../services/realtime.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole('manager'),
  requireFeature('printing'),
  resolveBranch,
);

const stationEnum = z.enum(['kitchen', 'bar', 'dessert', 'other', 'receipt']);

const printerSchema = z.object({
  name: z.string().trim().min(1).max(120),
  station: stationEnum,
  systemName: z.string().trim().max(200).optional().default(''),
  isDefault: z.boolean().optional().default(false),
  isActive: z.boolean().optional().default(true),
});

router.get(
  '/printers',
  asyncHandler(async (req, res) => {
    const printers = await Printer.find({ tenant: req.ctx.tenant._id, branch: req.branch._id }).sort({ station: 1, name: 1 });
    res.json({ printers: printers.map((p) => p.toJSON()) });
  }),
);

router.post(
  '/printers',
  validateBody(printerSchema),
  asyncHandler(async (req, res) => {
    const { name, station, systemName, isActive } = req.body;
    const duplicate = await Printer.exists({ tenant: req.ctx.tenant._id, branch: req.branch._id, name });
    if (duplicate) throw new AppError(409, 'PRINTER_EXISTS', 'A printer with this name already exists in this branch');
    const existingForStation = await Printer.exists({ tenant: req.ctx.tenant._id, branch: req.branch._id, station });
    const isDefault = req.body.isDefault || !existingForStation;
    if (isDefault) {
      await Printer.updateMany({ tenant: req.ctx.tenant._id, branch: req.branch._id, station }, { $set: { isDefault: false } });
    }
    const printer = await Printer.create({
      tenant: req.ctx.tenant._id,
      branch: req.branch._id,
      name,
      station,
      systemName,
      isDefault,
      isActive,
    });
    await audit(req, { action: 'printer.created', entityType: 'Printer', entityId: printer.id, summary: `Added printer ${printer.name} for ${station}` });
    res.status(201).json({ printer: printer.toJSON() });
  }),
);

router.patch(
  '/printers/:id',
  requireObjectIdParam(),
  validateBody(printerSchema.partial()),
  asyncHandler(async (req, res) => {
    const printer = await Printer.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!printer) throw new AppError(404, 'PRINTER_NOT_FOUND', 'Printer not found');
    if (req.body.name && req.body.name !== printer.name) {
      const duplicate = await Printer.exists({ tenant: req.ctx.tenant._id, branch: req.branch._id, name: req.body.name, _id: { $ne: printer._id } });
      if (duplicate) throw new AppError(409, 'PRINTER_EXISTS', 'A printer with this name already exists in this branch');
    }
    if (req.body.isDefault === true) {
      const station = req.body.station || printer.station;
      await Printer.updateMany({ tenant: req.ctx.tenant._id, branch: req.branch._id, station, _id: { $ne: printer._id } }, { $set: { isDefault: false } });
    }
    Object.assign(printer, req.body);
    await printer.save();
    await audit(req, { action: 'printer.updated', entityType: 'Printer', entityId: printer.id, summary: `Updated printer ${printer.name}` });
    res.json({ printer: printer.toJSON() });
  }),
);

router.delete(
  '/printers/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const printer = await Printer.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!printer) throw new AppError(404, 'PRINTER_NOT_FOUND', 'Printer not found');
    await printer.deleteOne();
    await audit(req, { action: 'printer.deleted', entityType: 'Printer', entityId: printer.id, summary: `Deleted printer ${printer.name}` });
    res.json({ ok: true });
  }),
);

router.get(
  '/print-jobs',
  validateQuery(
    z.object({
      status: z.enum(['queued', 'printing', 'printed', 'failed', 'cancelled']).optional(),
      type: z.enum(['kitchen_ticket', 'receipt', 'payment_receipt', 'qr_codes']).optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(30),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { status, type, page, limit } = req.validatedQuery;
    const filter = { tenant: req.ctx.tenant._id, branch: req.branch._id };
    if (status) filter.status = status;
    if (type) filter.type = type;
    const [jobs, total] = await Promise.all([
      PrintJob.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      PrintJob.countDocuments(filter),
    ]);
    const orderIds = [...new Set(jobs.filter((j) => j.order).map((j) => String(j.order)))];
    const orders = await Order.find({ _id: { $in: orderIds } }).select('orderNumber');
    const orderMap = new Map(orders.map((o) => [String(o._id), o.orderNumber]));
    res.json({
      jobs: jobs.map((job) => ({
        ...job.toJSON(),
        claimToken: undefined,
        orderNumber: job.order ? orderMap.get(String(job.order)) || '' : '',
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

router.post(
  '/print-jobs/:id/retry',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const job = await PrintJob.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!job) throw new AppError(404, 'PRINT_JOB_NOT_FOUND', 'Print job not found');
    if (job.status !== 'failed') throw new AppError(409, 'PRINT_JOB_STATE', 'Only failed print jobs can be retried');
    job.status = 'queued';
    job.attempts = 0;
    job.lastError = '';
    job.claimedBy = '';
    job.claimToken = '';
    job.claimedAt = null;
    await job.save();
    emitBranch(req.branch._id, 'print:job', { job: { ...job.toJSON(), claimToken: undefined } });
    await audit(req, { action: 'print_job.retried', entityType: 'PrintJob', entityId: job.id, summary: `Retried print job ${job.id}` });
    res.json({ job: { ...job.toJSON(), claimToken: undefined } });
  }),
);

router.post(
  '/print-jobs/:id/cancel',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const job = await PrintJob.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id });
    if (!job) throw new AppError(404, 'PRINT_JOB_NOT_FOUND', 'Print job not found');
    if (job.status !== 'queued') throw new AppError(409, 'PRINT_JOB_STATE', 'Only queued print jobs can be cancelled');
    job.status = 'cancelled';
    await job.save();
    emitBranch(req.branch._id, 'print:job', { job: { ...job.toJSON(), claimToken: undefined } });
    await audit(req, { action: 'print_job.cancelled', entityType: 'PrintJob', entityId: job.id, summary: `Cancelled print job ${job.id}` });
    res.json({ job: { ...job.toJSON(), claimToken: undefined } });
  }),
);

router.get(
  '/print-agents',
  asyncHandler(async (req, res) => {
    const agents = await PrintAgent.find({ tenant: req.ctx.tenant._id, branch: req.branch._id, isActive: true }).sort({ createdAt: -1 });
    res.json({ agents: agents.map((a) => a.toJSON()) });
  }),
);

router.post(
  '/print-agents',
  validateBody(z.object({ name: z.string().trim().min(1).max(120) })),
  asyncHandler(async (req, res) => {
    const rawToken = `rfpa_${randomToken(24)}`;
    const agent = await PrintAgent.create({
      tenant: req.ctx.tenant._id,
      branch: req.branch._id,
      name: req.body.name,
      tokenPrefix: rawToken.slice(0, 12),
      tokenHash: hashToken(rawToken),
    });
    await audit(req, { action: 'print_agent.created', entityType: 'PrintAgent', entityId: agent.id, summary: `Created print agent ${agent.name}` });
    res.status(201).json({ agent: agent.toJSON(), token: rawToken });
  }),
);

router.post(
  '/print-agents/:id/revoke',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const agent = await PrintAgent.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, branch: req.branch._id, isActive: true });
    if (!agent) throw new AppError(404, 'PRINT_AGENT_NOT_FOUND', 'Print agent not found');
    agent.isActive = false;
    agent.revokedAt = new Date();
    await agent.save();
    await audit(req, { action: 'print_agent.revoked', entityType: 'PrintAgent', entityId: agent.id, summary: `Revoked print agent ${agent.name}` });
    res.json({ ok: true });
  }),
);

export default router;
