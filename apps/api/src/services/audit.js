import { AuditLog } from '../models/index.js';

export async function audit(req, { action, entityType = '', entityId = '', summary = '', meta = {}, tenant, branch } = {}) {
  try {
    const tenantId = tenant !== undefined ? tenant : req?.ctx?.tenant?._id || req?.user?.tenant || null;
    const branchId = branch !== undefined ? branch : req?.branch?._id || null;
    await AuditLog.create({
      tenant: tenantId || null,
      branch: branchId || null,
      actor: req?.user?._id || null,
      actorEmail: req?.user?.email || '',
      actorRole: req?.user?.role || '',
      action,
      entityType,
      entityId: entityId ? String(entityId) : '',
      summary: (summary || '').slice(0, 300),
      meta: meta || {},
      ip: req?.ip || '',
    });
  } catch (err) {
    console.error('[audit] failed to write log', err.message);
  }
}
