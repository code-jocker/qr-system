import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const paymentSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    order: oid(mongoose.Schema, 'Order'),
    cashSession: { ...oid(mongoose.Schema, 'CashSession'), default: null },
    amountMinor: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'amountMinor must be an integer' } },
    method: { type: String, enum: ['cash'], default: 'cash' },
    receivedBy: { ...oid(mongoose.Schema, 'User'), default: null },
    note: { type: String, default: '', maxlength: 200 },
  },
  baseOptions,
);

paymentSchema.index({ tenant: 1, branch: 1, createdAt: -1 });
paymentSchema.index({ order: 1, createdAt: 1 });
paymentSchema.index({ cashSession: 1 });

export const Payment = mongoose.model('Payment', paymentSchema);
