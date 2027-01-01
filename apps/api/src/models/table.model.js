import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';
import { generateQrCode } from '../utils/tokens.js';

const tableSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    name: { type: String, required: true, trim: true, maxlength: 40 },
    seats: { type: Number, default: 4, min: 1, max: 100, validate: { validator: Number.isInteger, message: 'seats must be an integer' } },
    qrCode: { type: String, default: generateQrCode, unique: true },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
  },
  baseOptions,
);

tableSchema.index({ tenant: 1, branch: 1, name: 1 }, { unique: true });

export const Table = mongoose.model('Table', tableSchema);
