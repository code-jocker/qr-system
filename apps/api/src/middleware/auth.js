import jwt from 'jsonwebtoken';
import { env } from '../config/env.js';
import { AppError } from '../utils/errors.js';
import { User, Branch, Tenant, Subscription, Plan } from '../models/index.js';

export function signToken(user) {
  return jwt.sign(
    {
      sub: String(user._id),
      role: user.role,
      tenant: user.tenant ? String(user.tenant) : null,
    },
    env.jwtSecret,
    { expiresIn: env.jwtExpiresIn },
  );
}

export function verifyToken(token) {
  return jwt.verify(token, env.jwtSecret);
}

export async function authenticate(req, _res, next) {
  try {
    const header = req.headers.authorization || '';
    const token = header.startsWith('Bearer ') ? header.slice(7) : null;
    if (!token) throw new AppError(401, 'UNAUTHENTICATED', 'Authentication required');

    let payload;
    try {
      payload = verifyToken(token);
    } catch {
      throw new AppError(401, 'INVALID_TOKEN', 'Session is invalid or expired');
    }

    const user = await User.findById(payload.sub);
    if (!user || !user.isActive) throw new AppError(401, 'ACCOUNT_DISABLED', 'Account is disabled or not found');
    if ((user.tenant ? String(user.tenant) : null) !== (payload.tenant || null)) {
      throw new AppError(401, 'INVALID_TOKEN', 'Session is invalid');
    }

    req.user = user;
    next();
  } catch (err) {
    next(err);
  }
}

export function requireRole(...roles) {
  return (req, _res, next) => {
    if (!req.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
    if (!roles.includes(req.user.role)) {
      return next(new AppError(403, 'FORBIDDEN', 'You do not have permission to perform this action'));
    }
    return next();
  };
}

export function platformOnly(req, _res, next) {
  if (!req.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
  if (req.user.role !== 'platform_admin' || req.user.tenant) {
    return next(new AppError(403, 'FORBIDDEN', 'Platform administrator access required'));
  }
  return next();
}

export function tenantOnly(req, _res, next) {
  if (!req.user) return next(new AppError(401, 'UNAUTHENTICATED', 'Authentication required'));
  if (req.user.role === 'platform_admin' || !req.user.tenant) {
    return next(new AppError(403, 'FORBIDDEN', 'Restaurant staff access required'));
  }
  return next();
}

export function evaluateSubscription(subscription) {
  if (!subscription) return { effectiveStatus: 'past_due', blocked: true, reason: 'No active subscription' };
  let status = subscription.status;
  if (status === 'trial' && subscription.trialEndsAt && new Date(subscription.trialEndsAt) < new Date()) {
    status = 'past_due';
  }
  const blocked = ['past_due', 'suspended', 'cancelled'].includes(status);
  return {
    effectiveStatus: status,
    blocked,
    reason: blocked ? `Subscription is ${status.replace('_', ' ')}` : '',
  };
}

export async function loadTenantContext(tenantId) {
  const [tenant, subscription, branches] = await Promise.all([
    Tenant.findById(tenantId),
    Subscription.findOne({ tenant: tenantId }).populate('plan'),
    Branch.find({ tenant: tenantId }).sort({ createdAt: 1 }),
  ]);
  if (!tenant) throw new AppError(404, 'TENANT_NOT_FOUND', 'Restaurant not found');
  const plan = subscription?.plan || (await Plan.findOne({ isActive: true }).sort({ sortOrder: 1 }));
  const subState = evaluateSubscription(subscription);
  const blocked = tenant.status !== 'active' || subState.blocked;
  return {
    tenant,
    subscription,
    plan,
    branches,
    subscriptionState: subState,
    blocked,
    blockedReason: tenant.status !== 'active' ? 'Restaurant account is suspended' : subState.reason,
    entitlements: {
      limits: plan?.limits || { branches: 1, staff: 1, products: 1 },
      features: {
        printing: Boolean(plan?.features?.printing),
        reports: Boolean(plan?.features?.reports),
        multiBranch: Boolean(plan?.features?.multiBranch),
        auditLogs: Boolean(plan?.features?.auditLogs),
      },
    },
  };
}

export async function tenantContext(req, _res, next) {
  try {
    req.ctx = await loadTenantContext(req.user.tenant);
    next();
  } catch (err) {
    next(err);
  }
}

export function requireActiveSubscription(req, _res, next) {
  if (req.user.role === 'platform_admin') return next();
  if (!req.ctx) return next(new AppError(500, 'CONTEXT_MISSING', 'Tenant context missing'));
  if (req.ctx.blocked) {
    return next(new AppError(403, 'SUBSCRIPTION_INACTIVE', req.ctx.blockedReason || 'Restaurant subscription is not active'));
  }
  return next();
}

export function requireFeature(feature) {
  return (req, _res, next) => {
    if (!req.ctx?.entitlements?.features?.[feature]) {
      return next(new AppError(403, 'PLAN_FEATURE', `This feature requires a plan upgrade (${feature})`));
    }
    return next();
  };
}

export function userHasBranchAccess(user, ctx, branchId) {
  if (!branchId) return false;
  if (user.role === 'platform_admin') return false;
  if (user.role === 'manager') {
    return ctx.branches.some((b) => String(b._id) === String(branchId));
  }
  return user.branches.some((b) => String(b) === String(branchId));
}

export async function resolveBranch(req, _res, next) {
  try {
    const branchId = req.headers['x-branch-id'] || req.query.branchId || req.body?.branchId;
    if (!branchId) throw new AppError(400, 'BRANCH_REQUIRED', 'Select a branch first');
    const branch = req.ctx.branches.find((b) => String(b._id) === String(branchId));
    if (!branch) throw new AppError(404, 'BRANCH_NOT_FOUND', 'Branch not found');
    if (!branch.isActive) throw new AppError(409, 'BRANCH_INACTIVE', 'Branch is disabled');
    if (!userHasBranchAccess(req.user, req.ctx, branch._id)) {
      throw new AppError(403, 'BRANCH_FORBIDDEN', 'You are not assigned to this branch');
    }
    req.branch = branch;
    next();
  } catch (err) {
    next(err);
  }
}
