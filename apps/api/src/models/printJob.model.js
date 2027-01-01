import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const printJobSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    order: { ...oid(mongoose.Schema, 'Order'), default: null },
    type: { type: String, enum: ['kitchen_ticket', 'receipt', 'payment_receipt', 'qr_codes'], required: true },
    station: { type: String, enum: ['kitchen', 'bar', 'dessert', 'other', 'receipt', 'qr'], required: true },
    printer: { type: String, default: '', maxlength: 120 },
    payload: { type: String, required: true, maxlength: 20000 },
    status: { type: String, enum: ['queued', 'printing', 'printed', 'failed', 'cancelled'], default: 'queued' },
    attempts: { type: Number, default: 0 },
    maxAttempts: { type: Number, default: 3 },
    claimedBy: { type: String, default: '' },
    claimToken: { type: String, default: '' },
    claimedAt: { type: Date, default: null },
    printedAt: { type: Date, default: null },
    lastError: { type: String, default: '', maxlength: 500 },
    createdBy: { ...oid(mongoose.Schema, 'User'), default: null },
  },
  baseOptions,
);

printJobSchema.index({ tenant: 1, branch: 1, status: 1, createdAt: 1 });
printJobSchema.index({ branch: 1, status: 1, station: 1, createdAt: 1 });

export const PrintJob = mongoose.model('PrintJob', printJobSchema);
