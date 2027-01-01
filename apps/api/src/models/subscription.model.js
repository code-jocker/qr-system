import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const subscriptionSchema = new mongoose.Schema(
  {
    tenant: { ...oid(mongoose.Schema, 'Tenant'), unique: true },
    plan: oid(mongoose.Schema, 'Plan'),
    status: { type: String, enum: ['trial', 'active', 'past_due', 'suspended', 'cancelled'], default: 'trial' },
    trialEndsAt: { type: Date, default: null },
    currentPeriodStart: { type: Date, default: null },
    currentPeriodEnd: { type: Date, default: null },
    notes: { type: String, default: '', maxlength: 500 },
  },
  baseOptions,
);

export const Subscription = mongoose.model('Subscription', subscriptionSchema);
