import mongoose from 'mongoose';
import { baseOptions, oid, transform } from './helpers.js';
import { generatePublicToken } from '../utils/tokens.js';

const orderItemSchema = new mongoose.Schema(
  {
    product: oid(mongoose.Schema, 'Product'),
    name: { type: String, required: true },
    priceMinor: { type: Number, required: true, min: 0 },
    quantity: { type: Number, required: true, min: 1, validate: { validator: Number.isInteger, message: 'quantity must be an integer' } },
    notes: { type: String, default: '', maxlength: 300 },
    station: { type: String, enum: ['kitchen', 'bar', 'dessert', 'other'], default: 'kitchen' },
    status: { type: String, enum: ['pending', 'preparing', 'ready', 'cancelled'], default: 'pending' },
    readyAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
  },
  { toJSON: { transform }, toObject: { transform } },
);

const orderSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    branch: oid(mongoose.Schema, 'Branch'),
    table: oid(mongoose.Schema, 'Table'),
    orderNumber: { type: String, required: true },
    publicToken: { type: String, unique: true, default: generatePublicToken },
    source: { type: String, enum: ['qr', 'waiter'], required: true },
    customerName: { type: String, default: '', maxlength: 120 },
    createdBy: { ...oid(mongoose.Schema, 'User'), default: null },
    items: {
      type: [orderItemSchema],
      validate: { validator: (v) => Array.isArray(v) && v.length > 0, message: 'Order must contain at least one item' },
    },
    status: { type: String, enum: ['pending', 'preparing', 'ready', 'served', 'cancelled'], default: 'pending' },
    subtotalMinor: { type: Number, required: true, min: 0 },
    taxRateBps: { type: Number, required: true, min: 0 },
    taxMinor: { type: Number, required: true, min: 0 },
    totalMinor: { type: Number, required: true, min: 0 },
    paidMinor: { type: Number, default: 0, min: 0 },
    paymentStatus: { type: String, enum: ['unpaid', 'partial', 'paid'], default: 'unpaid' },
    billRequestedAt: { type: Date, default: null },
    servedAt: { type: Date, default: null },
    cancelledAt: { type: Date, default: null },
    cancelReason: { type: String, default: '', maxlength: 300 },
  },
  baseOptions,
);

orderSchema.index({ tenant: 1, branch: 1, orderNumber: 1 }, { unique: true });
orderSchema.index({ tenant: 1, branch: 1, createdAt: -1 });
orderSchema.index({ tenant: 1, branch: 1, status: 1 });
orderSchema.index({ tenant: 1, branch: 1, paymentStatus: 1 });
orderSchema.index({ tenant: 1, table: 1, status: 1 });

export const Order = mongoose.model('Order', orderSchema);
