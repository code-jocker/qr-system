import { Router } from 'express';
import { z } from 'zod';
import { PrintAgent, PrintJob } from '../models/index.js';
import { printAgentLimiter } from '../middleware/rateLimit.js';
import { validateBody } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { hashToken, randomToken } from '../utils/tokens.js';
import { loadTenantContext } from '../middleware/auth.js';
import { emitBranch } from '../services/realtime.js';

const router = Router();

router.use(printAgentLimiter);

const claimSchema = z.object({
  agentId: z.string().trim().min(1).max(120).optional().default(''),
  stations: z.array(z.enum(['kitchen', 'bar', 'dessert', 'other', 'receipt', 'qr'])).max(10).optional().default([]),
});

const completeSchema = z.object({
  agentId: z.string().trim().min(1).max(120).optional().default(''),
  claimToken: z.string().min(8).max(200),
  success: z.boolean(),
  error: z.string().trim().max(500).optional().default(''),
});

const heartbeatSchema = z.object({
  agentId: z.string().trim().min(1).max(120).optional().default(''),
  stations: z.array(z.enum(['kitchen', 'bar', 'dessert', 'other', 'receipt', 'qr'])).max(10).optional().default([]),
});

router.use(
  asyncHandler(async (req, _res, next) => {
    const token = req.headers['x-print-token'];
    if (!token || typeof token !== 'string') throw new AppError(401, 'PRINT_AUTH_REQUIRED', 'Print agent credential is required');
    const agent = await PrintAgent.findOne({ tokenHash: hashToken(token), isActive: true });
    if (!agent) throw new AppError(401, 'PRINT_AUTH_INVALID', 'Print agent credential is invalid or revoked');
    const ctx = await loadTenantContext(agent.tenant);
    const branch = ctx.branches.find((b) => String(b._id) === String(agent.branch));
    if (!branch || !branch.isActive) throw new AppError(403, 'BRANCH_INACTIVE', 'Branch is not active');
    if (ctx.blocked) throw new AppError(403, 'SUBSCRIPTION_INACTIVE', 'Restaurant subscription is not active');
    if (!ctx.entitlements.features.printing) throw new AppError(403, 'PLAN_FEATURE', 'Printing is not enabled on the current plan');
    req.printAgent = agent;
    req.printTenant = ctx.tenant;
    req.printBranch = branch;
    next();
  }),
);

const agentIdFor = (req, bodyAgentId) => bodyAgentId || `agent-${String(req.printAgent._id)}`;

router.post(
  '/heartbeat',
  validateBody(heartbeatSchema),
  asyncHandler(async (req, res) => {
    req.printAgent.lastSeenAt = new Date();
    await req.printAgent.save();
    res.json({
      ok: true,
      serverTime: new Date().toISOString(),
      agentId: agentIdFor(req, req.body.agentId),
      branch: { id: req.printBranch.id, name: req.printBranch.name },
      tenant: { name: req.printTenant.name, timezone: req.printTenant.timezone },
    });
  }),
);

router.post(
  '/claim',
  validateBody(claimSchema),
  asyncHandler(async (req, res) => {
    req.printAgent.lastSeenAt = new Date();
    await req.printAgent.save();

    const agentId = agentIdFor(req, req.body.agentId);
    const filter = {
      tenant: req.printTenant._id,
      branch: req.printBranch._id,
      status: 'queued',
    };
    if (req.body.stations.length) filter.station = { $in: req.body.stations };

    const claimToken = randomToken(16);
    const job = await PrintJob.findOneAndUpdate(
      filter,
      {
        $set: { status: 'printing', claimedBy: agentId, claimToken, claimedAt: new Date() },
        $inc: { attempts: 1 },
      },
      { sort: { createdAt: 1 }, new: true },
    );
    if (!job) return res.json({ job: null });

    const { claimToken: _omit, ...publicJob } = job.toJSON();
    emitBranch(req.printBranch._id, 'print:job', { job: { ...publicJob, claimToken: undefined } });
    return res.json({ job: { ...publicJob, claimToken } });
  }),
);

router.post(
  '/jobs/:id/complete',
  validateBody(completeSchema),
  asyncHandler(async (req, res) => {
    if (!/^[a-f\d]{24}$/i.test(req.params.id)) throw new AppError(400, 'BAD_ID', 'Malformed job identifier');
    const agentId = agentIdFor(req, req.body.agentId);
    const job = await PrintJob.findOne({
      _id: req.params.id,
      tenant: req.printTenant._id,
      branch: req.printBranch._id,
    });
    if (!job) throw new AppError(404, 'PRINT_JOB_NOT_FOUND', 'Print job not found');
    if (job.status !== 'printing' || job.claimedBy !== agentId || job.claimToken !== req.body.claimToken) {
      throw new AppError(409, 'CLAIM_INVALID', 'This print job is not claimed by this agent');
    }

    if (req.body.success) {
      job.status = 'printed';
      job.printedAt = new Date();
      job.lastError = '';
    } else {
      job.lastError = (req.body.error || 'Print failed on agent').slice(0, 500);
      job.claimedBy = '';
      job.claimedAt = null;
      if (job.attempts < job.maxAttempts) {
        job.status = 'queued';
      } else {
        job.status = 'failed';
      }
    }
    if (job.status !== 'queued') {
      job.claimToken = '';
      job.claimedBy = job.status === 'printed' ? agentId : '';
    } else {
      job.claimToken = '';
    }
    await job.save();
    const { claimToken: _omit, ...publicJob } = job.toJSON();
    emitBranch(req.printBranch._id, 'print:job', { job: { ...publicJob, claimToken: undefined } });
    res.json({ job: { ...publicJob, claimToken: undefined } });
  }),
);

export default router;
