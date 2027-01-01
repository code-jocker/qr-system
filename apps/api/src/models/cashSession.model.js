import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const cashSessionSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    status: { type: String, enum: ['open', 'closed'], default: 'open' },
    openedBy: { ...oid(mongoose.Schema, 'User'), default: null },
    openedAt: { type: Date, default: Date.now },
    openingFloatMinor: { type: Number, default: 0, min: 0, validate: { validator: Number.isInteger, message: 'openingFloatMinor must be an integer' } },
    closedBy: { ...oid(mongoose.Schema, 'User'), default: null },
    closedAt: { type: Date, default: null },
    countedCashMinor: { type: Number, default: null },
    expectedCashMinor: { type: Number, default: null },
    differenceMinor: { type: Number, default: null },
    note: { type: String, default: '', maxlength: 300 },
  },
  baseOptions,
);

cashSessionSchema.index({ tenant: 1, branch: 1, openedAt: -1 });
cashSessionSchema.index({ tenant: 1, branch: 1 }, { unique: true, partialFilterExpression: { status: 'open' } });

export const CashSession = mongoose.model('CashSession', cashSessionSchema);
