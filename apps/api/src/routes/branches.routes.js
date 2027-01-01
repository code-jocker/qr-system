import { Router } from 'express';
import { z } from 'zod';
import { Branch, Table, Order, Payment, CashSession, User } from '../models/index.js';
import {
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole,
  requireFeature,
} from '../middleware/auth.js';
import { validateBody, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole('manager'));

const branchSchema = z.object({
  name: z.string().trim().min(1).max(120),
  slug: z
    .string()
    .trim()
    .toLowerCase()
    .regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Use lowercase letters, numbers and hyphens')
    .max(80)
    .optional(),
  address: z.string().trim().max(300).optional().default(''),
  phone: z.string().trim().max(40).optional().default(''),
  isActive: z.boolean().optional().default(true),
});

const slugify = (value) =>
  String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const branches = await Branch.find({ tenant: req.ctx.tenant._id }).sort({ createdAt: 1 });
    res.json({ branches: branches.map((b) => b.toJSON()) });
  }),
);

router.post(
  '/',
  validateBody(branchSchema),
  asyncHandler(async (req, res) => {
    const limit = req.ctx.plan?.limits?.branches ?? 1;
    const existing = await Branch.countDocuments({ tenant: req.ctx.tenant._id });
    if (existing >= limit) {
      throw new AppError(403, 'PLAN_LIMIT', `Your plan allows up to ${limit} branch(es). Upgrade to add more.`, { limit });
    }
    if (existing >= 1 && !req.ctx.entitlements.features.multiBranch) {
      throw new AppError(403, 'PLAN_FEATURE', 'Multi-branch management requires a plan upgrade (multiBranch)');
    }
    const slug = req.body.slug || slugify(req.body.name);
    if (!slug) throw new AppError(422, 'INVALID_SLUG', 'Branch slug is required');
    const duplicate = await Branch.exists({ tenant: req.ctx.tenant._id, slug });
    if (duplicate) throw new AppError(409, 'BRANCH_EXISTS', 'A branch with this slug already exists');

    const branch = await Branch.create({
      tenant: req.ctx.tenant._id,
      name: req.body.name,
      slug,
      address: req.body.address,
      phone: req.body.phone,
      isActive: req.body.isActive,
    });
    await audit(req, { action: 'branch.created', entityType: 'Branch', entityId: branch.id, summary: `Created branch ${branch.name}`, branch: branch._id });
    res.status(201).json({ branch: branch.toJSON() });
  }),
);

router.patch(
  '/:id',
  requireObjectIdParam(),
  validateBody(branchSchema.partial()),
  asyncHandler(async (req, res) => {
    const branch = await Branch.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id });
    if (!branch) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found');

    if (req.body.slug && req.body.slug !== branch.slug) {
      const duplicate = await Branch.exists({ tenant: req.ctx.tenant._id, slug: req.body.slug, _id: { $ne: branch._id } });
      if (duplicate) throw new AppError(409, 'BRANCH_EXISTS', 'A branch with this slug already exists');
    }

    if (req.body.isActive === false && branch.isActive) {
      const activeCount = await Branch.countDocuments({ tenant: req.ctx.tenant._id, isActive: true });
      if (activeCount <= 1) throw new AppError(409, 'LAST_BRANCH', 'At least one active branch is required');
      const openSession = await CashSession.exists({ tenant: req.ctx.tenant._id, branch: branch._id, status: 'open' });
      if (openSession) throw new AppError(409, 'CASH_SESSION_OPEN', 'Close the open cash session before disabling this branch');
      const activeOrder = await Order.exists({ tenant: req.ctx.tenant._id, branch: branch._id, status: { $in: ['pending', 'preparing', 'ready'] } });
      if (activeOrder) throw new AppError(409, 'ACTIVE_ORDERS', 'Finish active orders before disabling this branch');
    }

    Object.assign(branch, req.body);
    await branch.save();
    await audit(req, { action: 'branch.updated', entityType: 'Branch', entityId: branch.id, summary: `Updated branch ${branch.name}`, branch: branch._id });
    res.json({ branch: branch.toJSON() });
  }),
);

router.delete(
  '/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const branch = await Branch.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id });
    if (!branch) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found');
    const [orders, payments, sessions, tables, staff] = await Promise.all([
      Order.exists({ tenant: req.ctx.tenant._id, branch: branch._id }),
      Payment.exists({ tenant: req.ctx.tenant._id, branch: branch._id }),
      CashSession.exists({ tenant: req.ctx.tenant._id, branch: branch._id }),
      Table.exists({ tenant: req.ctx.tenant._id, branch: branch._id }),
      User.exists({ tenant: req.ctx.tenant._id, branches: branch._id }),
    ]);
    if (orders || payments || sessions || tables || staff) {
      throw new AppError(409, 'BRANCH_IN_USE', 'This branch has data attached. Disable it instead of deleting it.');
    }
    const activeCount = await Branch.countDocuments({ tenant: req.ctx.tenant._id, isActive: true });
    if (branch.isActive && activeCount <= 1) throw new AppError(409, 'LAST_BRANCH', 'At least one active branch is required');
    await branch.deleteOne();
    await audit(req, { action: 'branch.deleted', entityType: 'Branch', entityId: branch.id, summary: `Deleted branch ${branch.name}` });
    res.json({ ok: true });
  }),
);

export default router;
