import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const invitationSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
    role: { type: String, enum: ['manager', 'waiter', 'kitchen', 'cashier'], required: true },
    branches: { type: [mongoose.Schema.Types.ObjectId], ref: 'Branch', default: [] },
    tokenHash: { type: String, required: true },
    expiresAt: { type: Date, required: true },
    status: { type: String, enum: ['pending', 'accepted', 'revoked'], default: 'pending' },
    invitedBy: { ...oid(mongoose.Schema, 'User'), required: false, default: null },
    acceptedAt: { type: Date, default: null },
  },
  baseOptions,
);

invitationSchema.index({ tenant: 1, status: 1 });
invitationSchema.index({ tokenHash: 1 }, { unique: true });

export const StaffInvitation = mongoose.model('StaffInvitation', invitationSchema);
