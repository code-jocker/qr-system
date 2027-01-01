import mongoose from 'mongoose';
import bcrypt from 'bcryptjs';
import { baseOptions, oid } from './helpers.js';

const userSchema = new mongoose.Schema(
  {
    tenant: { ...oid(mongoose.Schema, 'Tenant'), default: null },
    name: { type: String, required: true, trim: true, maxlength: 120 },
    email: { type: String, required: true, lowercase: true, trim: true, maxlength: 200 },
    passwordHash: { type: String, required: true, select: false },
    role: { type: String, enum: ['platform_admin', 'manager', 'waiter', 'kitchen', 'cashier'], required: true },
    branches: { type: [mongoose.Schema.Types.ObjectId], ref: 'Branch', default: [] },
    isActive: { type: Boolean, default: true },
    lastLoginAt: { type: Date, default: null },
  },
  baseOptions,
);

userSchema.index({ tenant: 1, email: 1 }, { unique: true });
userSchema.index({ tenant: 1, role: 1 });

userSchema.methods.verifyPassword = function verifyPassword(candidate) {
  return bcrypt.compare(candidate, this.passwordHash);
};

export const User = mongoose.model('User', userSchema);
