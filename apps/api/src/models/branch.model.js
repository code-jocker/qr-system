import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const branchSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: { type: String, required: true, lowercase: true, trim: true, match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Invalid slug'] },
    address: { type: String, default: '', maxlength: 300 },
    phone: { type: String, default: '', maxlength: 40 },
    isActive: { type: Boolean, default: true },
  },
  baseOptions,
);

branchSchema.index({ tenant: 1, slug: 1 }, { unique: true });
branchSchema.index({ tenant: 1, isActive: 1 });

export const Branch = mongoose.model('Branch', branchSchema);
