import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, Tenant, StaffInvitation } from '../models/index.js';
import { signToken, authenticate, loadTenantContext, evaluateSubscription } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { authLimiter } from '../middleware/rateLimit.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { hashToken } from '../utils/tokens.js';
import { audit } from '../services/audit.js';

const router = Router();

const loginSchema = z.object({
  email: z.string().trim().toLowerCase().email().max(200),
  password: z.string().min(1).max(200),
  tenantSlug: z.string().trim().toLowerCase().max(80).optional().default(''),
});

const acceptSchema = z.object({
  token: z.string().min(20).max(200),
  name: z.string().trim().min(1).max(120),
  password: z.string().min(8).max(200),
});

function accessibleBranches(user, branches) {
  if (user.role === 'manager') return branches.filter((b) => b.isActive);
  return branches.filter((b) => b.isActive && user.branches.some((id) => String(id) === String(b._id)));
}

async function authPayload(user, ctx) {
  const subscription = ctx.subscription
    ? {
        id: ctx.subscription.id,
        status: ctx.subscription.status,
        effectiveStatus: ctx.subscriptionState.effectiveStatus,
        trialEndsAt: ctx.subscription.trialEndsAt,
        currentPeriodStart: ctx.subscription.currentPeriodStart,
        currentPeriodEnd: ctx.subscription.currentPeriodEnd,
        plan: ctx.plan ? { id: ctx.plan.id, name: ctx.plan.name, code: ctx.plan.code, priceMinor: ctx.plan.priceMinor, currency: ctx.plan.currency } : null,
      }
    : null;
  return {
    user: user.toJSON(),
    tenant: ctx.tenant.toJSON(),
    branches: accessibleBranches(user, ctx.branches).map((b) => b.toJSON()),
    subscription,
    entitlements: ctx.entitlements,
    blocked: ctx.blocked,
    blockedReason: ctx.blockedReason || '',
  };
}

router.post(
  '/login',
  authLimiter,
  validateBody(loginSchema),
  asyncHandler(async (req, res) => {
    const { email, password, tenantSlug } = req.body;

    let tenant = null;
    if (tenantSlug) {
      tenant = await Tenant.findOne({ slug: tenantSlug });
      if (!tenant) throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const query = { email, role: { $ne: 'platform_admin' } };
    if (tenant) query.tenant = tenant._id;
    const candidates = await User.find(query).select('+passwordHash').populate('tenant');

    if (!candidates.length) {
      await audit(req, { action: 'auth.failed_login', summary: `Unknown email ${email}`, meta: { email } });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }

    const matching = [];
    for (const candidate of candidates) {
      if (await candidate.verifyPassword(password)) matching.push(candidate);
    }
    if (!matching.length) {
      await audit(req, { action: 'auth.failed_login', tenant: candidates[0].tenant?._id || null, summary: `Wrong password for ${email}`, meta: { email } });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (matching.length > 1) {
      throw new AppError(409, 'TENANT_REQUIRED', 'This email belongs to more than one restaurant. Enter your restaurant slug.');
    }

    const user = matching[0];
    if (!user.isActive) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');

    const ctx = await loadTenantContext(user.tenant._id);
    user.lastLoginAt = new Date();
    await user.save();

    const payload = await authPayload(user, ctx);
    const token = signToken(user);
    await audit(
      { ...req, user, ctx },
      { action: 'auth.login', summary: `${user.name} signed in`, tenant: ctx.tenant._id },
    );
    res.json({ token, ...payload });
  }),
);

router.post(
  '/platform/login',
  authLimiter,
  validateBody(loginSchema.omit({ tenantSlug: true })),
  asyncHandler(async (req, res) => {
    const { email, password } = req.body;
    const user = await User.findOne({ email, role: 'platform_admin', tenant: null }).select('+passwordHash');
    if (!user || !(await user.verifyPassword(password))) {
      await audit(req, { action: 'auth.failed_platform_login', summary: `Failed platform login for ${email}`, meta: { email } });
      throw new AppError(401, 'INVALID_CREDENTIALS', 'Invalid email or password');
    }
    if (!user.isActive) throw new AppError(403, 'ACCOUNT_DISABLED', 'This account has been disabled');
    user.lastLoginAt = new Date();
    await user.save();
    const token = signToken(user);
    await audit({ ...req, user }, { action: 'auth.platform_login', summary: `${user.name} signed in to platform console`, tenant: null });
    res.json({ token, user: user.toJSON(), scope: 'platform' });
  }),
);

router.post(
  '/invitations/accept',
  authLimiter,
  validateBody(acceptSchema),
  asyncHandler(async (req, res) => {
    const { token, name, password } = req.body;
    const invitation = await StaffInvitation.findOne({
      tokenHash: hashToken(token),
      status: 'pending',
      expiresAt: { $gt: new Date() },
    });
    if (!invitation) throw new AppError(410, 'INVITATION_INVALID', 'This invitation is invalid, expired or has been revoked');

    const existing = await User.findOne({ tenant: invitation.tenant, email: invitation.email });
    if (existing) throw new AppError(409, 'ACCOUNT_EXISTS', 'An account with this email already exists');

    const ctx = await loadTenantContext(invitation.tenant);
    const activeStaff = await User.countDocuments({ tenant: invitation.tenant, role: { $ne: 'platform_admin' }, isActive: true });
    if (activeStaff >= (ctx.plan?.limits?.staff || 1)) {
      throw new AppError(403, 'PLAN_LIMIT', 'Staff seat limit reached for this restaurant plan');
    }

    const user = await User.create({
      tenant: invitation.tenant,
      name,
      email: invitation.email,
      passwordHash: await bcrypt.hash(password, 10),
      role: invitation.role,
      branches: invitation.branches,
      isActive: true,
    });
    invitation.status = 'accepted';
    invitation.acceptedAt = new Date();
    await invitation.save();

    await audit(
      { ...req, user, ctx },
      { action: 'staff.invitation_accepted', entityType: 'User', entityId: user.id, summary: `${user.name} joined as ${user.role}`, tenant: ctx.tenant._id },
    );
    res.status(201).json({ token: signToken(user), ...(await authPayload(user, ctx)) });
  }),
);

router.get(
  '/me',
  authenticate,
  asyncHandler(async (req, res) => {
    if (req.user.role === 'platform_admin') {
      return res.json({ user: req.user.toJSON(), scope: 'platform' });
    }
    const ctx = await loadTenantContext(req.user.tenant);
    const payload = await authPayload(req.user, ctx);
    return res.json({ ...payload, scope: 'staff' });
  }),
);

export { evaluateSubscription };
export default router;
