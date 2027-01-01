import { Router } from 'express';
import { z } from 'zod';
import { Category, Product } from '../models/index.js';
import { authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole } from '../middleware/auth.js';
import { validateBody, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { audit } from '../services/audit.js';

const router = Router();

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription);

const categorySchema = z.object({
  name: z.string().trim().min(1).max(80),
  description: z.string().trim().max(300).optional().default(''),
  sortOrder: z.number().int().min(-1000).max(1000).optional().default(0),
  isActive: z.boolean().optional().default(true),
});

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = { tenant: req.ctx.tenant._id };
    if (req.user.role !== 'manager' || req.query.includeInactive !== '1') filter.isActive = true;
    const categories = await Category.find(filter).sort({ sortOrder: 1, name: 1 });
    res.json({ categories: categories.map((c) => c.toJSON()) });
  }),
);

router.post(
  '/',
  requireRole('manager'),
  validateBody(categorySchema),
  asyncHandler(async (req, res) => {
    const category = await Category.create({ tenant: req.ctx.tenant._id, ...req.body });
    await audit(req, { action: 'category.created', entityType: 'Category', entityId: category.id, summary: `Created category ${category.name}` });
    res.status(201).json({ category: category.toJSON() });
  }),
);

router.patch(
  '/:id',
  requireRole('manager'),
  requireObjectIdParam(),
  validateBody(categorySchema.partial()),
  asyncHandler(async (req, res) => {
    const category = await Category.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id });
    if (!category) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    Object.assign(category, req.body);
    await category.save();
    await audit(req, { action: 'category.updated', entityType: 'Category', entityId: category.id, summary: `Updated category ${category.name}` });
    res.json({ category: category.toJSON() });
  }),
);

router.delete(
  '/:id',
  requireRole('manager'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const category = await Category.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id });
    if (!category) throw new AppError(404, 'CATEGORY_NOT_FOUND', 'Category not found');
    const productCount = await Product.countDocuments({ tenant: req.ctx.tenant._id, category: category._id });
    if (productCount > 0) {
      throw new AppError(409, 'CATEGORY_IN_USE', `Move or delete the ${productCount} product(s) in this category first`, { products: productCount });
    }
    await category.deleteOne();
    await audit(req, { action: 'category.deleted', entityType: 'Category', entityId: category.id, summary: `Deleted category ${category.name}` });
    res.json({ ok: true });
  }),
);

export default router;
