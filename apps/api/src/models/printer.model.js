import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const printerSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    name: { type: String, required: true, trim: true, maxlength: 120 },
    station: { type: String, enum: ['kitchen', 'bar', 'dessert', 'other', 'receipt'], required: true },
    systemName: { type: String, default: '', maxlength: 200 },
    isDefault: { type: Boolean, default: false },
    isActive: { type: Boolean, default: true },
  },
  baseOptions,
);

printerSchema.index({ tenant: 1, branch: 1, station: 1 });
printerSchema.index({ tenant: 1, branch: 1, name: 1 }, { unique: true });

export const Printer = mongoose.model('Printer', printerSchema);
