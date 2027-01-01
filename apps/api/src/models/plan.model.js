import mongoose from 'mongoose';
import { baseOptions } from './helpers.js';

const planSchema = new mongoose.Schema(
  {
    name: { type: String, required: true, trim: true, maxlength: 80 },
    code: { type: String, required: true, unique: true, lowercase: true, trim: true, maxlength: 40 },
    description: { type: String, default: '', maxlength: 300 },
    priceMinor: { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: 'priceMinor must be an integer' } },
    currency: { type: String, default: 'USD', uppercase: true, minlength: 3, maxlength: 3 },
    limits: {
      branches: { type: Number, default: 1, min: 1, validate: { validator: Number.isInteger, message: 'limit must be an integer' } },
      staff: { type: Number, default: 5, min: 1, validate: { validator: Number.isInteger, message: 'limit must be an integer' } },
      products: { type: Number, default: 50, min: 1, validate: { validator: Number.isInteger, message: 'limit must be an integer' } },
    },
    features: {
      printing: { type: Boolean, default: false },
      reports: { type: Boolean, default: true },
      multiBranch: { type: Boolean, default: false },
      auditLogs: { type: Boolean, default: false },
    },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  baseOptions,
);

export const Plan = mongoose.model('Plan', planSchema);
