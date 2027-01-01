import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const auditLogSchema = new mongoose.Schema(
  {
    tenant: { ...oid(mongoose.Schema, 'Tenant'), default: null },
    branch: { ...oid(mongoose.Schema, 'Branch'), default: null },
    actor: { ...oid(mongoose.Schema, 'User'), default: null },
    actorEmail: { type: String, default: '' },
    actorRole: { type: String, default: '' },
    action: { type: String, required: true },
    entityType: { type: String, default: '' },
    entityId: { type: String, default: '' },
    summary: { type: String, default: '', maxlength: 300 },
    meta: { type: mongoose.Schema.Types.Mixed, default: {} },
    ip: { type: String, default: '' },
  },
  baseOptions,
);

auditLogSchema.index({ tenant: 1, createdAt: -1 });
auditLogSchema.index({ tenant: 1, branch: 1, createdAt: -1 });
auditLogSchema.index({ action: 1 });

export const AuditLog = mongoose.model('AuditLog', auditLogSchema);
