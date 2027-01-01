import { Router } from 'express';
import { z } from 'zod';
import { Tenant, Branch, User, Product, AuditLog } from '../models/index.js';
import {
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole,
  requireFeature,
} from '../middleware/auth.js';
import { validateBody, validateQuery } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole('manager'));

const isValidDate = (value) => !Number.isNaN(Date.parse(value));

const settingsSchema = z.object({
  name: z.string().trim().min(1).max(120).optional(),
  logoUrl: z.string().trim().max(500).optional(),
  brandColor: z.string().regex(/^#[0-9a-fA-F]{6}$/, 'Brand color must be a hex color').optional(),
  currency: z.string().trim().toUpperCase().regex(/^[A-Z]{3}$/, 'Currency must be a 3-letter code').optional(),
  timezone: z.string().trim().max(64).optional(),
  taxRateBps: z.number().int().min(0).max(5000).optional(),
  receiptHeader: z.string().trim().max(300).optional(),
  receiptFooter: z.string().trim().max(300).optional(),
  printingEnabled: z.boolean().optional(),
  orderSettings: z
    .object({
      requireCustomerName: z.boolean().optional(),
      allowNotes: z.boolean().optional(),
    })
    .partial()
    .optional(),
});

function isValidTimezone(timezone) {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: timezone }).format(new Date());
    return true;
  } catch {
    return false;
  }
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const tenantId = req.ctx.tenant._id;
    const [branches, staff, products] = await Promise.all([
      Branch.countDocuments({ tenant: tenantId, isActive: true }),
      User.countDocuments({ tenant: tenantId, role: { $ne: 'platform_admin' }, isActive: true }),
      Product.countDocuments({ tenant: tenantId }),
    ]);
    res.json({
      tenant: req.ctx.tenant.toJSON(),
      plan: req.ctx.plan ? req.ctx.plan.toJSON() : null,
      subscription: req.ctx.subscription ? req.ctx.subscription.toJSON() : null,
      subscriptionState: req.ctx.subscriptionState,
      entitlements: req.ctx.entitlements,
      usage: {
        branches,
        staff,
        products,
        limits: req.ctx.entitlements.limits,
      },
    });
  }),
);

router.patch(
  '/',
  validateBody(settingsSchema),
  asyncHandler(async (req, res) => {
    const updates = req.body;
    if (updates.timezone && !isValidTimezone(updates.timezone)) {
      throw new AppError(422, 'INVALID_TIMEZONE', 'Timezone must be a valid IANA name like Africa/Kigali or UTC');
    }
    const tenant = await Tenant.findById(req.ctx.tenant._id);
    if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');

    if (updates.name !== undefined) tenant.name = updates.name;
    if (updates.logoUrl !== undefined) tenant.logoUrl = updates.logoUrl;
    if (updates.brandColor !== undefined) tenant.brandColor = updates.brandColor;
    if (updates.currency !== undefined) tenant.currency = updates.currency;
    if (updates.timezone !== undefined) tenant.timezone = updates.timezone;
    if (updates.taxRateBps !== undefined) tenant.taxRateBps = updates.taxRateBps;
    if (updates.receiptHeader !== undefined) tenant.receiptHeader = updates.receiptHeader;
    if (updates.receiptFooter !== undefined) tenant.receiptFooter = updates.receiptFooter;
    if (updates.printingEnabled !== undefined) tenant.printingEnabled = updates.printingEnabled;
    if (updates.orderSettings) {
      tenant.orderSettings = {
        requireCustomerName: updates.orderSettings.requireCustomerName ?? tenant.orderSettings.requireCustomerName,
        allowNotes: updates.orderSettings.allowNotes ?? tenant.orderSettings.allowNotes,
      };
    }
    await tenant.save();
    await audit(req, { action: 'settings.updated', entityType: 'Tenant', entityId: tenant.id, summary: 'Updated restaurant settings' });
    res.json({ tenant: tenant.toJSON() });
  }),
);

router.get(
  '/audit-logs',
  requireFeature('auditLogs'),
  validateQuery(
    z.object({
      action: z.string().trim().max(80).optional().default(''),
      from: z.string().refine(isValidDate, 'Invalid date').optional(),
      to: z.string().refine(isValidDate, 'Invalid date').optional(),
      page: z.coerce.number().int().min(1).max(10000).optional().default(1),
      limit: z.coerce.number().int().min(1).max(100).optional().default(40),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { action, from, to, page, limit } = req.validatedQuery;
    const filter = { tenant: req.ctx.tenant._id };
    if (action) filter.action = { $regex: `^${action.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}` };
    if (from || to) {
      filter.createdAt = {};
      if (from) filter.createdAt.$gte = new Date(from);
      if (to) filter.createdAt.$lte = new Date(to);
    }
    const [logs, total] = await Promise.all([
      AuditLog.find(filter).sort({ createdAt: -1 }).skip((page - 1) * limit).limit(limit),
      AuditLog.countDocuments(filter),
    ]);
    res.json({ logs: logs.map((l) => l.toJSON()), total, page, pages: Math.max(1, Math.ceil(total / limit)) });
  }),
);

export default router;
