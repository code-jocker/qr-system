import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { Tenant, Branch, User, Plan, Subscription, AuditLog, Order, Product, Table, CashSession } from '../models/index.js';
import { authenticate, platformOnly } from '../middleware/auth.js';
import { validateBody, validateQuery, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(authenticate, platformOnly);

const isValidDate = (value) => !Number.isNaN(Date.parse(value));
const escapeRegex = (value) => String(value).replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const slugify = (value) =>
  String(value)
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 60);

const planSchema = z.object({
  name: z.string().trim().min(1).max(80),
  code: z.string().trim().toLowerCase().regex(/^[a-z0-9-]+$/, 'Plan code uses lowercase letters, numbers and hyphens').max(40),
  description: z.string().trim().max(300).optional().default(''),
  priceMinor: z.number().int().min(0).max(100000000).optional().default(0),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional().default('USD'),
  limits: z.object({
    branches: z.number().int().min(1).max(100000),
    staff: z.number().int().min(1).max(100000),
    products: z.number().int().min(1).max(1000000),
  }),
  features: z.object({
    printing: z.boolean().optional().default(false),
    reports: z.boolean().optional().default(false),
    multiBranch: z.boolean().optional().default(false),
    auditLogs: z.boolean().optional().default(false),
  }),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(-1000).max(1000).optional().default(0),
});

async function tenantSummaries(tenants) {
  const ids = tenants.map((t) => t._id);
  const [subs, branchCounts, userCounts, orderCounts] = await Promise.all([
    Subscription.find({ tenant: { $in: ids } }).populate('plan'),
    Branch.aggregate([{ $match: { tenant: { $in: ids } } }, { $group: { _id: '$tenant', count: { $sum: 1 } } }]),
    User.aggregate([{ $match: { tenant: { $in: ids }, role: { $ne: 'platform_admin' } } }, { $group: { _id: '$tenant', count: { $sum: 1 } } }]),
    Order.aggregate([{ $match: { tenant: { $in: ids } } }, { $group: { _id: '$tenant', count: { $sum: 1 } } }]),
  ]);
  const subMap = new Map(subs.map((s) => [String(s.tenant), s]));
  const toMap = (rows) => new Map(rows.map((r) => [String(r._id), r.count]));
  const branches = toMap(branchCounts);
  const users = toMap(userCounts);
  const orders = toMap(orderCounts);

  return tenants.map((tenant) => {
    const sub = subMap.get(String(tenant._id));
    return {
      ...tenant.toJSON(),
      subscription: sub
        ? {
            status: sub.status,
            effectiveStatus: sub.status === 'trial' && sub.trialEndsAt && new Date(sub.trialEndsAt) < new Date() ? 'past_due' : sub.status,
            trialEndsAt: sub.trialEndsAt,
            currentPeriodEnd: sub.currentPeriodEnd,
            plan: sub.plan ? { id: sub.plan.id, name: sub.plan.name, code: sub.plan.code, priceMinor: sub.plan.priceMinor, currency: sub.plan.currency } : null,
          }
        : null,
      counts: {
        branches: branches.get(String(tenant._id)) || 0,
        users: users.get(String(tenant._id)) || 0,
        orders: orders.get(String(tenant._id)) || 0,
      },
    };
  });
}

router.get(
  '/overview',
  asyncHandler(async (_req, res) => {
    const [tenantCount, branchCount, userCount, activeSubscriptions, trialCount, suspendedTenants, pastDueCount, planRows, recentTenants, recentAudit] =
      await Promise.all([
        Tenant.countDocuments(),
        Branch.countDocuments(),
        User.countDocuments({ role: { $ne: 'platform_admin' } }),
        Subscription.countDocuments({ status: 'active' }),
        Subscription.countDocuments({ status: 'trial' }),
        Tenant.countDocuments({ status: 'suspended' }),
        Subscription.countDocuments({ status: 'past_due' }),
        Subscription.aggregate([
          { $lookup: { from: 'plans', localField: 'plan', foreignField: '_id', as: 'planDoc' } },
          { $unwind: '$planDoc' },
          { $group: { _id: '$planDoc.name', count: { $sum: 1 } } },
          { $sort: { _id: 1 } },
        ]),
        Tenant.find().sort({ createdAt: -1 }).limit(5),
        AuditLog.find().sort({ createdAt: -1 }).limit(8),
      ]);

    const enrichedRecent = await tenantSummaries(recentTenants);
    const tenantIds = [...new Set(recentAudit.filter((l) => l.tenant).map((l) => String(l.tenant)))];
    const tenantDocs = await Tenant.find({ _id: { $in: tenantIds } }).select('name');
    const tenantNames = new Map(tenantDocs.map((t) => [String(t._id), t.name]));

    res.json({
      counts: {
        tenants: tenantCount,
        branches: branchCount,
        users: userCount,
        activeSubscriptions,
        trialAccounts: trialCount,
        suspendedTenants,
        pastDueSubscriptions: pastDueCount,
      },
      planDistribution: planRows.map((row) => ({ plan: row._id, count: row.count })),
      recentTenants: enrichedRecent,
      recentAudit: recentAudit.map((log) => ({
        ...log.toJSON(),
        tenantName: log.tenant ? tenantNames.get(String(log.tenant)) || '' : '',
      })),
    });
  }),
);

router.get(
  '/tenants',
  validateQuery(
    z.object({
      search: z.string().trim().max(100).optional().default(''),
      status: z.enum(['active', 'suspended']).optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(20),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { search, status, page, limit } = req.validatedQuery;
    const filter = {};
    if (status) filter.status = status;
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: regex }, { slug: regex }];
    }
    const [tenants, total] = await Promise.all([
      Tenant.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Tenant.countDocuments(filter),
    ]);
    res.json({
      tenants: await tenantSummaries(tenants),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

router.post(
  '/tenants',
  validateBody(
    z.object({
      name: z.string().trim().min(1).max(120),
      slug: z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug').max(80),
      planCode: z.string().trim().toLowerCase().max(40).optional().default('starter'),
      status: z.enum(['trial', 'active']).optional().default('trial'),
      trialDays: z.number().int().min(1).max(365).optional().default(14),
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional().default('USD'),
      timezone: z.string().trim().max(64).optional().default('UTC'),
      taxRateBps: z.number().int().min(0).max(5000).optional().default(0),
      adminName: z.string().trim().min(1).max(120),
      adminEmail: z.string().trim().toLowerCase().email().max(200),
      adminPassword: z.string().min(8).max(200),
      branchName: z.string().trim().min(1).max(120).optional().default('Main Branch'),
    }),
  ),
  asyncHandler(async (req, res) => {
    const body = req.body;
    if (await Tenant.exists({ slug: body.slug })) throw new AppError(409, 'SLUG_TAKEN', 'A restaurant with this slug already exists');
    const plan = await Plan.findOne({ code: body.planCode, isActive: true });
    if (!plan) throw new AppError(422, 'PLAN_NOT_FOUND', 'Plan not found or inactive');
    try {
      new Intl.DateTimeFormat('en-US', { timeZone: body.timezone }).format(new Date());
    } catch {
      throw new AppError(422, 'INVALID_TIMEZONE', 'Invalid timezone');
    }

    const now = new Date();
    const passwordHash = await bcrypt.hash(body.adminPassword, 10);
    let tenant;
    let branch;
    let owner;
    let subscription;
    try {
      tenant = await Tenant.create({
        name: body.name,
        slug: body.slug,
        currency: body.currency,
        timezone: body.timezone,
        taxRateBps: body.taxRateBps,
        status: 'active',
      });
      branch = await Branch.create({
        tenant: tenant._id,
        name: body.branchName,
        slug: slugify(body.branchName) || 'main-branch',
      });
      owner = await User.create({
        tenant: tenant._id,
        name: body.adminName,
        email: body.adminEmail,
        passwordHash,
        role: 'manager',
        branches: [branch._id],
      });
      subscription = await Subscription.create({
        tenant: tenant._id,
        plan: plan._id,
        status: body.status,
        trialEndsAt: body.status === 'trial' ? new Date(now.getTime() + body.trialDays * 86400000) : null,
        currentPeriodStart: body.status === 'active' ? now : null,
        currentPeriodEnd: body.status === 'active' ? new Date(now.getTime() + 30 * 86400000) : null,
      });
    } catch (err) {
      if (subscription) await Subscription.deleteOne({ _id: subscription._id });
      if (owner) await User.deleteOne({ _id: owner._id });
      if (branch) await Branch.deleteOne({ _id: branch._id });
      if (tenant) await Tenant.deleteOne({ _id: tenant._id });
      throw err;
    }

    await audit(req, {
      action: 'tenant.created',
      tenant: tenant._id,
      branch: branch._id,
      entityType: 'Tenant',
      entityId: tenant.id,
      summary: `Created restaurant ${tenant.name} on ${plan.name}`,
      meta: { plan: plan.code, status: body.status },
    });
    res.status(201).json({
      tenant: (await tenantSummaries([tenant]))[0],
      owner: owner.toJSON(),
      branch: branch.toJSON(),
    });
  }),
);

router.get(
  '/tenants/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');
    const [subscription, branches, staff, products, orders, tables, summary] = await Promise.all([
      Subscription.findOne({ tenant: tenant._id }).populate('plan'),
      Branch.find({ tenant: tenant._id }).sort({ createdAt: 1 }),
      User.find({ tenant: tenant._id, role: { $ne: 'platform_admin' } }).sort({ createdAt: 1 }),
      Product.countDocuments({ tenant: tenant._id }),
      Order.countDocuments({ tenant: tenant._id }),
      Table.countDocuments({ tenant: tenant._id }),
      tenantSummaries([tenant]),
    ]);
    res.json({
      tenant: summary[0],
      subscription: subscription ? subscription.toJSON() : null,
      branches: branches.map((b) => b.toJSON()),
      staff: staff.map((u) => u.toJSON()),
      counts: { branches: branches.length, users: staff.length, products, orders, tables },
    });
  }),
);

router.patch(
  '/tenants/:id',
  requireObjectIdParam(),
  validateBody(
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/).optional(),
      timezone: z.string().trim().max(64).optional(),
      taxRateBps: z.number().int().min(0).max(5000).optional(),
      brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');
    if (req.body.timezone) {
      try {
        new Intl.DateTimeFormat('en-US', { timeZone: req.body.timezone }).format(new Date());
      } catch {
        throw new AppError(422, 'INVALID_TIMEZONE', 'Invalid timezone');
      }
    }
    Object.assign(tenant, req.body);
    await tenant.save();
    await audit(req, { action: 'tenant.updated', tenant: tenant._id, entityType: 'Tenant', entityId: tenant.id, summary: `Updated restaurant ${tenant.name}` });
    res.json({ tenant: (await tenantSummaries([tenant]))[0] });
  }),
);

router.post(
  '/tenants/:id/suspend',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');
    tenant.status = 'suspended';
    await tenant.save();
    await Subscription.updateOne({ tenant: tenant._id }, { $set: { status: 'suspended' } });
    await audit(req, { action: 'tenant.suspended', tenant: tenant._id, entityType: 'Tenant', entityId: tenant.id, summary: `Suspended restaurant ${tenant.name}` });
    res.json({ tenant: (await tenantSummaries([tenant]))[0] });
  }),
);

router.post(
  '/tenants/:id/activate',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');
    tenant.status = 'active';
    await tenant.save();
    const sub = await Subscription.findOne({ tenant: tenant._id });
    if (sub) {
      sub.status = 'active';
      const now = new Date();
      if (!sub.currentPeriodEnd || sub.currentPeriodEnd < now) {
        sub.currentPeriodStart = now;
        sub.currentPeriodEnd = new Date(now.getTime() + 30 * 86400000);
      }
      await sub.save();
    }
    await audit(req, { action: 'tenant.activated', tenant: tenant._id, entityType: 'Tenant', entityId: tenant.id, summary: `Activated restaurant ${tenant.name}` });
    res.json({ tenant: (await tenantSummaries([tenant]))[0] });
  }),
);

router.patch(
  '/tenants/:id/subscription',
  requireObjectIdParam(),
  validateBody(
    z.object({
      planCode: z.string().trim().toLowerCase().max(40).optional(),
      status: z.enum(['trial', 'active', 'past_due', 'suspended', 'cancelled']).optional(),
      trialEndsAt: z.string().refine(isValidDate, 'Invalid date').nullable().optional(),
      currentPeriodStart: z.string().refine(isValidDate, 'Invalid date').nullable().optional(),
      currentPeriodEnd: z.string().refine(isValidDate, 'Invalid date').nullable().optional(),
      notes: z.string().trim().max(500).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const tenant = await Tenant.findById(req.params.id);
    if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');
    let subscription = await Subscription.findOne({ tenant: tenant._id });
    if (!subscription) subscription = new Subscription({ tenant: tenant._id });

    if (req.body.planCode) {
      const plan = await Plan.findOne({ code: req.body.planCode, isActive: true });
      if (!plan) throw new AppError(422, 'PLAN_NOT_FOUND', 'Plan not found or inactive');
      subscription.plan = plan._id;
    } else if (!subscription.plan) {
      const fallback = await Plan.findOne({ isActive: true }).sort({ sortOrder: 1 });
      if (!fallback) throw new AppError(422, 'PLAN_NOT_FOUND', 'Create a plan first');
      subscription.plan = fallback._id;
    }
    if (req.body.status !== undefined) subscription.status = req.body.status;
    if (req.body.trialEndsAt !== undefined) subscription.trialEndsAt = req.body.trialEndsAt ? new Date(req.body.trialEndsAt) : null;
    if (req.body.currentPeriodStart !== undefined) subscription.currentPeriodStart = req.body.currentPeriodStart ? new Date(req.body.currentPeriodStart) : null;
    if (req.body.currentPeriodEnd !== undefined) subscription.currentPeriodEnd = req.body.currentPeriodEnd ? new Date(req.body.currentPeriodEnd) : null;
    if (req.body.notes !== undefined) subscription.notes = req.body.notes;
    await subscription.save();
    await subscription.populate('plan');
    await audit(req, {
      action: 'tenant.subscription_updated',
      tenant: tenant._id,
      entityType: 'Subscription',
      entityId: subscription.id,
      summary: `Updated subscription for ${tenant.name}`,
      meta: { status: subscription.status, plan: subscription.plan?.code },
    });
    res.json({ subscription: subscription.toJSON() });
  }),
);

router.get(
  '/branches',
  validateQuery(
    z.object({
      search: z.string().trim().max(100).optional().default(''),
      tenantId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(20),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { search, tenantId, page, limit } = req.validatedQuery;
    const filter = {};
    if (tenantId) filter.tenant = tenantId;
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: regex }, { slug: regex }, { address: regex }];
    }
    const [branches, total] = await Promise.all([
      Branch.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      Branch.countDocuments(filter),
    ]);
    const tenantDocs = await Tenant.find({ _id: { $in: branches.map((b) => b.tenant) } }).select('name slug');
    const tenantMap = new Map(tenantDocs.map((t) => [String(t._id), t]));
    res.json({
      branches: branches.map((b) => ({
        ...b.toJSON(),
        tenantName: tenantMap.get(String(b.tenant))?.name || '',
        tenantSlug: tenantMap.get(String(b.tenant))?.slug || '',
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

router.patch(
  '/branches/:id',
  requireObjectIdParam(),
  validateBody(
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      isActive: z.boolean().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const branch = await Branch.findById(req.params.id);
    if (!branch) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found');
    if (req.body.isActive === false && branch.isActive) {
      const activeCount = await Branch.countDocuments({ tenant: branch.tenant, isActive: true });
      if (activeCount <= 1) throw new AppError(409, 'LAST_BRANCH', 'A restaurant needs at least one active branch');
    }
    if (req.body.name !== undefined) branch.name = req.body.name;
    if (req.body.isActive !== undefined) branch.isActive = req.body.isActive;
    await branch.save();
    await audit(req, { action: 'branch.updated', tenant: branch.tenant, branch: branch._id, entityType: 'Branch', entityId: branch.id, summary: `Platform updated branch ${branch.name}` });
    res.json({ branch: branch.toJSON() });
  }),
);

router.get(
  '/users',
  validateQuery(
    z.object({
      search: z.string().trim().max(100).optional().default(''),
      tenantId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      role: z.enum(['manager', 'waiter', 'kitchen', 'cashier']).optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(20),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { search, tenantId, role, page, limit } = req.validatedQuery;
    const filter = { role: { $ne: 'platform_admin' } };
    if (tenantId) filter.tenant = tenantId;
    if (role) filter.role = role;
    if (search) {
      const regex = new RegExp(escapeRegex(search), 'i');
      filter.$or = [{ name: regex }, { email: regex }];
    }
    const [users, total] = await Promise.all([
      User.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      User.countDocuments(filter),
    ]);
    const tenantDocs = await Tenant.find({ _id: { $in: users.map((u) => u.tenant).filter(Boolean) } }).select('name slug');
    const tenantMap = new Map(tenantDocs.map((t) => [String(t._id), t]));
    res.json({
      users: users.map((u) => ({
        ...u.toJSON(),
        tenantName: tenantMap.get(String(u.tenant))?.name || '',
        tenantSlug: tenantMap.get(String(u.tenant))?.slug || '',
      })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

router.patch(
  '/users/:id',
  requireObjectIdParam(),
  validateBody(
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      isActive: z.boolean().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const user = await User.findOne({ _id: req.params.id, role: { $ne: 'platform_admin' } });
    if (!user) throw new AppError(404, 'USER_NOT_FOUND', 'User not found');
    if (req.body.isActive === false && user.isActive && user.role === 'manager') {
      const otherManagers = await User.countDocuments({
        tenant: user.tenant,
        role: 'manager',
        isActive: true,
        _id: { $ne: user._id },
      });
      if (otherManagers === 0) throw new AppError(409, 'LAST_MANAGER', 'Cannot disable the only active manager of this restaurant');
    }
    if (req.body.name !== undefined) user.name = req.body.name;
    if (req.body.isActive !== undefined) user.isActive = req.body.isActive;
    await user.save();
    await audit(req, { action: 'admin.user_updated', tenant: user.tenant, entityType: 'User', entityId: user.id, summary: `Platform updated user ${user.email}` });
    res.json({ user: user.toJSON() });
  }),
);

router.get(
  '/plans',
  asyncHandler(async (_req, res) => {
    const plans = await Plan.find().sort({ sortOrder: 1, priceMinor: 1 });
    const counts = await Subscription.aggregate([{ $group: { _id: '$plan', count: { $sum: 1 } } }]);
    const countMap = new Map(counts.map((c) => [String(c._id), c.count]));
    res.json({ plans: plans.map((p) => ({ ...p.toJSON(), tenants: countMap.get(String(p._id)) || 0 })) });
  }),
);

router.post(
  '/plans',
  validateBody(planSchema),
  asyncHandler(async (req, res) => {
    if (await Plan.exists({ code: req.body.code })) throw new AppError(409, 'PLAN_EXISTS', 'A plan with this code already exists');
    const plan = await Plan.create(req.body);
    await audit(req, { action: 'plan.created', tenant: null, entityType: 'Plan', entityId: plan.id, summary: `Created plan ${plan.name}` });
    res.status(201).json({ plan: plan.toJSON() });
  }),
);

router.patch(
  '/plans/:id',
  requireObjectIdParam(),
  validateBody(
    planSchema
      .partial()
      .extend({
        limits: planSchema.shape.limits.partial().optional(),
        features: planSchema.shape.features.partial().optional(),
      }),
  ),
  asyncHandler(async (req, res) => {
    const plan = await Plan.findById(req.params.id);
    if (!plan) throw new AppError(404, 'PLAN_NOT_FOUND', 'Plan not found');
    if (req.body.code && req.body.code !== plan.code && (await Plan.exists({ code: req.body.code, _id: { $ne: plan._id } }))) {
      throw new AppError(409, 'PLAN_EXISTS', 'A plan with this code already exists');
    }
    if (req.body.name !== undefined) plan.name = req.body.name;
    if (req.body.code !== undefined) plan.code = req.body.code;
    if (req.body.description !== undefined) plan.description = req.body.description;
    if (req.body.priceMinor !== undefined) plan.priceMinor = req.body.priceMinor;
    if (req.body.currency !== undefined) plan.currency = req.body.currency;
    if (req.body.isActive !== undefined) plan.isActive = req.body.isActive;
    if (req.body.sortOrder !== undefined) plan.sortOrder = req.body.sortOrder;
    if (req.body.limits) {
      plan.limits = {
        branches: req.body.limits.branches ?? plan.limits.branches,
        staff: req.body.limits.staff ?? plan.limits.staff,
        products: req.body.limits.products ?? plan.limits.products,
      };
    }
    if (req.body.features) {
      plan.features = {
        printing: req.body.features.printing ?? plan.features.printing,
        reports: req.body.features.reports ?? plan.features.reports,
        multiBranch: req.body.features.multiBranch ?? plan.features.multiBranch,
        auditLogs: req.body.features.auditLogs ?? plan.features.auditLogs,
      };
    }
    await plan.save();
    await audit(req, { action: 'plan.updated', tenant: null, entityType: 'Plan', entityId: plan.id, summary: `Updated plan ${plan.name}` });
    res.json({ plan: plan.toJSON() });
  }),
);

router.delete(
  '/plans/:id',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const plan = await Plan.findById(req.params.id);
    if (!plan) throw new AppError(404, 'PLAN_NOT_FOUND', 'Plan not found');
    const inUse = await Subscription.exists({ plan: plan._id });
    if (inUse) throw new AppError(409, 'PLAN_IN_USE', 'This plan is assigned to at least one restaurant. Move those restaurants to another plan first.');
    await plan.deleteOne();
    await audit(req, { action: 'plan.deleted', tenant: null, entityType: 'Plan', entityId: plan.id, summary: `Deleted plan ${plan.name}` });
    res.json({ ok: true });
  }),
);

router.get(
  '/audit-logs',
  validateQuery(
    z.object({
      action: z.string().trim().max(80).optional().default(''),
      tenantId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(40),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { action, tenantId, page, limit } = req.validatedQuery;
    const filter = {};
    if (tenantId) filter.tenant = tenantId;
    if (action) filter.action = { $regex: `^${escapeRegex(action)}` };
    const [logs, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      AuditLog.countDocuments(filter),
    ]);
    const tenantDocs = await Tenant.find({ _id: { $in: logs.map((l) => l.tenant).filter(Boolean) } }).select('name');
    const tenantMap = new Map(tenantDocs.map((t) => [String(t._id), t.name]));
    res.json({
      logs: logs.map((log) => ({ ...log.toJSON(), tenantName: log.tenant ? tenantMap.get(String(log.tenant)) || '' : '' })),
      total,
      page,
      pages: Math.max(1, Math.ceil(total / limit)),
    });
  }),
);

export { CashSession };
export default router;
