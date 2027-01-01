import mongoose from 'mongoose';
import { baseOptions } from './helpers.js';

const tenantSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 120 },
    slug: {
      type: String,
      required: true,
      unique: true,
      lowercase: true,
      trim: true,
      match: [/^[a-z0-9]+(?:-[a-z0-9]+)*$/, 'Slug may contain lowercase letters, numbers and hyphens'],
    },
    logoUrl: { type: String, default: '', maxlength: 500 },
    brandColor: { type: String, default: '#10B981', match: [/^#[0-9a-fA-F]{6}$/, 'Brand color must be a hex color'] },
    currency: { type: String, default: 'USD', uppercase: true, trim: true, minlength: 3, maxlength: 3 },
    timezone: { type: String, default: 'UTC', trim: true, maxlength: 64 },
    taxRateBps: {
      type: Number,
      default: 0,
      min: 0,
      max: 5000,
      validate: { validator: Number.isInteger, message: 'taxRateBps must be an integer' },
    },
    receiptHeader: { type: String, default: '', maxlength: 300 },
    receiptFooter: { type: String, default: 'Thank you for dining with us!', maxlength: 300 },
    orderSettings: {
      requireCustomerName: { type: Boolean, default: false },
      allowNotes: { type: Boolean, default: true },
    },
    printingEnabled: { type: Boolean, default: true },
    status: { type: String, enum: ['active', 'suspended'], default: 'active' },
  },
  baseOptions,
);

export const Tenant = mongoose.model('Tenant', tenantSchema);
