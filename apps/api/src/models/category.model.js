import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const categorySchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    name: { type: String, required: true, trim: true, maxlength: 80 },
    description: { type: String, default: '', maxlength: 300 },
    sortOrder: { type: Number, default: 0 },
    isActive: { type: Boolean, default: true },
  },
  baseOptions,
);

categorySchema.index({ tenant: 1, sortOrder: 1 });

export const Category = mongoose.model('Category', categorySchema);
