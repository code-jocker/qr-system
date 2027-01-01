import { Router } from 'express';
import bcrypt from 'bcryptjs';
import { z } from 'zod';
import { User, StaffInvitation, Branch } from '../models/index.js';
import { authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole } from '../middleware/auth.js';
import { validateBody, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { env } from '../config/env.js';
import { hashToken, randomToken } from '../utils/tokens.js';
import { audit } from '../services/audit.js';

const router = Router();
const oidString = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole('manager'));

const staffRoles = ['manager', 'waiter', 'kitchen', 'cashier'];

async function validateBranches(tenantId, branchIds = []) {
  if (!branchIds.length) return [];
  const count = await Branch.countDocuments({ _id: { $in: branchIds }, tenant: tenantId });
  if (count !== new Set(branchIds).size) throw new AppError(422, 'BRANCH_NOT_FOUND', 'One of the branches is invalid');
  return branchIds;
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const [staff, invitations] = await Promise.all([
      User.find({ tenant: req.ctx.tenant._id, role: { $ne: 'platform_admin' } }).sort({ createdAt: 1 }),
      StaffInvitation.find({ tenant: req.ctx.tenant._id, status: 'pending' }).sort({ createdAt: -1 }),
    ]);
    const now = Date.now();
    res.json({
      staff: staff.map((u) => u.toJSON()),
      invitations: invitations.map((inv) => {
        const json = inv.toJSON();
        if (json.expiresAt && new Date(json.expiresAt).getTime() < now) json.effectiveStatus = 'expired';
        return json;
      }),
    });
  }),
);

router.post(
  '/invitations',
  validateBody(
    z.object({
      name: z.string().trim().min(1).max(120),
      email: z.string().trim().toLowerCase().email().max(200),
      role: z.enum(staffRoles),
      branches: z.array(oidString).max(100).optional().default([]),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { name, email, role } = req.body;
    const branches = await validateBranches(req.ctx.tenant._id, req.body.branches);
    if (role !== 'manager' && branches.length === 0) {
      throw new AppError(422, 'BRANCH_REQUIRED', 'Assign at least one branch for this role');
    }

    const limit = req.ctx.plan?.limits?.staff ?? 0;
    const [activeStaff, pendingInvites] = await Promise.all([
      User.countDocuments({ tenant: req.ctx.tenant._id, role: { $ne: 'platform_admin' }, isActive: true }),
      StaffInvitation.countDocuments({ tenant: req.ctx.tenant._id, status: 'pending', expiresAt: { $gt: new Date() } }),
    ]);
    if (activeStaff + pendingInvites >= limit) {
      throw new AppError(403, 'PLAN_LIMIT', `Your plan allows up to ${limit} staff accounts. Upgrade to invite more.`, { limit });
    }

    const existingUser = await User.exists({ tenant: req.ctx.tenant._id, email });
    const existingInvite = await StaffInvitation.exists({ tenant: req.ctx.tenant._id, email, status: 'pending', expiresAt: { $gt: new Date() } });
    if (existingUser || existingInvite) throw new AppError(409, 'STAFF_EXISTS', 'This email is already staff or has a pending invitation');

    const rawToken = randomToken(24);
    const invitation = await StaffInvitation.create({
      tenant: req.ctx.tenant._id,
      name,
      email,
      role,
      branches,
      tokenHash: hashToken(rawToken),
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
      invitedBy: req.user._id,
    });
    await audit(req, { action: 'staff.invited', entityType: 'StaffInvitation', entityId: invitation.id, summary: `Invited ${email} as ${role}` });
    res.status(201).json({ invitation: invitation.toJSON(), inviteUrl: `${env.publicWebOrigin}/invite/${rawToken}`, token: rawToken });
  }),
);

router.post(
  '/invitations/:id/revoke',
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const invitation = await StaffInvitation.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, status: 'pending' });
    if (!invitation) throw new AppError(404, 'INVITATION_NOT_FOUND', 'Pending invitation not found');
    invitation.status = 'revoked';
    await invitation.save();
    await audit(req, { action: 'staff.invitation_revoked', entityType: 'StaffInvitation', entityId: invitation.id, summary: `Revoked invite for ${invitation.email}` });
    res.json({ ok: true });
  }),
);

router.patch(
  '/:id',
  requireObjectIdParam(),
  validateBody(
    z.object({
      name: z.string().trim().min(1).max(120).optional(),
      role: z.enum(staffRoles).optional(),
      branches: z.array(oidString).max(100).optional(),
      isActive: z.boolean().optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const user = await User.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id, role: { $ne: 'platform_admin' } });
    if (!user) throw new AppError(404, 'STAFF_NOT_FOUND', 'Staff member not found');
    const isSelf = String(user._id) === String(req.user._id);
    if (isSelf && (req.body.isActive === false || (req.body.role && req.body.role !== user.role))) {
      throw new AppError(409, 'CANNOT_MODIFY_SELF', 'You cannot disable or change the role of your own account');
    }

    const nextBranches = req.body.branches !== undefined ? await validateBranches(req.ctx.tenant._id, req.body.branches) : user.branches;
    const nextRole = req.body.role || user.role;
    if (nextRole !== 'manager' && nextBranches.length === 0) {
      throw new AppError(422, 'BRANCH_REQUIRED', 'Assign at least one branch for this role');
    }

    if (req.body.isActive === true && !user.isActive) {
      const limit = req.ctx.plan?.limits?.staff ?? 0;
      const activeStaff = await User.countDocuments({ tenant: req.ctx.tenant._id, role: { $ne: 'platform_admin' }, isActive: true });
      if (activeStaff >= limit) throw new AppError(403, 'PLAN_LIMIT', `Your plan allows up to ${limit} active staff accounts`, { limit });
    }

    if (req.body.name !== undefined) user.name = req.body.name;
    if (req.body.role !== undefined) user.role = req.body.role;
    if (req.body.branches !== undefined) user.branches = nextBranches;
    if (req.body.isActive !== undefined) user.isActive = req.body.isActive;
    await user.save();
    await audit(req, { action: 'staff.updated', entityType: 'User', entityId: user.id, summary: `Updated staff ${user.email}` });
    res.json({ staff: user.toJSON() });
  }),
);

export { bcrypt };
export default router;
