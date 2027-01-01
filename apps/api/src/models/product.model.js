import mongoose from 'mongoose';
import { baseOptions, oid } from './helpers.js';

const productSchema = new mongoose.Schema(
  {
    tenant: oid(mongoose.Schema, 'Tenant'),
    category: oid(mongoose.Schema, 'Category'),
    name: { type: String, required: true, trim: true, maxlength: 120 },
    description: { type: String, default: '', maxlength: 500 },
    priceMinor: {
      type: Number,
      required: true,
      min: 0,
      validate: { validator: Number.isInteger, message: 'priceMinor must be an integer in minor units' },
    },
    imageUrl: { type: String, default: '', maxlength: 500 },
    station: { type: String, enum: ['kitchen', 'bar', 'dessert', 'other'], default: 'kitchen' },
    isActive: { type: Boolean, default: true },
    sortOrder: { type: Number, default: 0 },
    branches: { type: [mongoose.Schema.Types.ObjectId], ref: 'Branch', default: [] },
  },
  baseOptions,
);

productSchema.index({ tenant: 1, category: 1 });
productSchema.index({ tenant: 1, isActive: 1 });

export const Product = mongoose.model('Product', productSchema);
