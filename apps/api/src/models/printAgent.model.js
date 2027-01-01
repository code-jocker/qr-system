import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const printAgentSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    name: { type: String, required: true, trim: true, maxlength: 120 },
    tokenPrefix: { type: String, required: true },
    tokenHash: { type: String, required: true, unique: true },
    isActive: { type: Boolean, default: true },
    lastSeenAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
  },
  baseOptions,
);

printAgentSchema.index({ tenant: 1, branch: 1, isActive: 1 });

export const PrintAgent = mongoose.model('PrintAgent', printAgentSchema);
