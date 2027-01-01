import { Router } from 'express';
import { z } from 'zod';
import { Category, Product, Order, Branch } from '../models/index.js';
import { authenticate, tenantOnly, tenantContext, requireActiveSubscription, requireRole } from '../middleware/auth.js';
import { validateBody, requireObjectIdParam } from '../middleware/validate.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { audit } from '../services/audit.js';
import { imageUpload } from '../middleware/upload.js';

const router = Router();
const oidString = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

router.use(authenticate, tenantOnly, tenantContext, requireActiveSubscription);

const productBase = {
  name: z.string().trim().min(1).max(120),
  categoryId: oidString,
  description: z.string().trim().max(500).optional().default(''),
  priceMinor: z.number().int().min(0).max(100000000),
  imageUrl: z.string().trim().max(500).optional().default(''),
  station: z.enum(['kitchen', 'bar', 'dessert', 'other']).optional().default('kitchen'),
  isActive: z.boolean().optional().default(true),
  sortOrder: z.number().int().min(-1000).max(1000).optional().default(0),
  branches: z.array(oidString).max(100).optional().default([]),
};

async function validateRefs(tenantId, categoryId, branchIds) {
  if (categoryId) {
    const category = await Category.findOne({ _id: categoryId, tenant: tenantId });
    if (!category) throw new AppError(422, 'CATEGORY_NOT_FOUND', 'Category not found');
  }
  if (branchIds?.length) {
    const count = await Branch.countDocuments({ _id: { $in: branchIds }, tenant: tenantId });
    if (count !== new Set(branchIds).size) throw new AppError(422, 'BRANCH_NOT_FOUND', 'One of the branches is invalid');
  }
}

router.get(
  '/',
  asyncHandler(async (req, res) => {
    const filter = { tenant: req.ctx.tenant._id };
    if (req.user.role !== 'manager' || req.query.includeInactive !== '1') filter.isActive = true;
    if (req.query.categoryId && /^[a-f\d]{24}$/i.test(String(req.query.categoryId))) filter.category = req.query.categoryId;

    const [products, categories] = await Promise.all([
      Product.find(filter).sort({ sortOrder: 1, name: 1 }),
      Category.find({ tenant: req.ctx.tenant._id }).select('name isActive sortOrder'),
    ]);
    const categoryMap = new Map(categories.map((c) => [String(c._id), c]));
    res.json({
      products: products.map((p) => ({
        ...p.toJSON(),
        categoryName: categoryMap.get(String(p.category))?.name || 'Uncategorised',
      })),
      categories: categories.map((c) => c.toJSON()),
    });
  }),
);

router.post(
  '/',
  requireRole('manager'),
  validateBody(
    z.object({
      name: productBase.name,
      categoryId: productBase.categoryId,
      description: productBase.description,
      priceMinor: productBase.priceMinor,
      imageUrl: productBase.imageUrl,
      station: productBase.station,
      isActive: productBase.isActive,
      sortOrder: productBase.sortOrder,
      branches: productBase.branches,
    }),
  ),
  asyncHandler(async (req, res) => {
    const { categoryId, branches, ...rest } = req.body;
    await validateRefs(req.ctx.tenant._id, categoryId, branches);
    const limit = req.ctx.plan?.limits?.products ?? 0;
    const current = await Product.countDocuments({ tenant: req.ctx.tenant._id });
    if (current >= limit) {
      throw new AppError(403, 'PLAN_LIMIT', `Your plan allows up to ${limit} products. Upgrade to add more.`, { limit });
    }
    const product = await Product.create({ tenant: req.ctx.tenant._id, category: categoryId, branches, ...rest });
    await audit(req, { action: 'product.created', entityType: 'Product', entityId: product.id, summary: `Created product ${product.name}` });
    res.status(201).json({ product: product.toJSON() });
  }),
);

router.patch(
  '/:id',
  requireRole('manager'),
  requireObjectIdParam(),
  validateBody(
    z.object({
      name: productBase.name.optional(),
      categoryId: productBase.categoryId.optional(),
      description: z.string().trim().max(500).optional(),
      priceMinor: productBase.priceMinor.optional(),
      imageUrl: z.string().trim().max(500).optional(),
      station: z.enum(['kitchen', 'bar', 'dessert', 'other']).optional(),
      isActive: z.boolean().optional(),
      sortOrder: z.number().int().min(-1000).max(1000).optional(),
      branches: z.array(oidString).max(100).optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    const { categoryId, branches, ...rest } = req.body;
    await validateRefs(req.ctx.tenant._id, categoryId, branches);
    if (categoryId) product.category = categoryId;
    if (branches) product.branches = branches;
    Object.assign(product, rest);
    await product.save();
    await audit(req, { action: 'product.updated', entityType: 'Product', entityId: product.id, summary: `Updated product ${product.name}` });
    res.json({ product: product.toJSON() });
  }),
);

router.delete(
  '/:id',
  requireRole('manager'),
  requireObjectIdParam(),
  asyncHandler(async (req, res) => {
    const product = await Product.findOne({ _id: req.params.id, tenant: req.ctx.tenant._id });
    if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
    const used = await Order.exists({ tenant: req.ctx.tenant._id, 'items.product': product._id });
    if (used) {
      throw new AppError(409, 'PRODUCT_IN_USE', 'This product appears in past orders. Disable it instead of deleting so history stays intact.');
    }
    await product.deleteOne();
    await audit(req, { action: 'product.deleted', entityType: 'Product', entityId: product.id, summary: `Deleted product ${product.name}` });
    res.json({ ok: true });
  }),
);

router.post(
  '/upload-image',
  requireRole('manager'),
  (req, res, next) => {
    imageUpload(req, res, (err) => {
      if (err) return next(err);
      if (!req.file) return next(new AppError(422, 'IMAGE_REQUIRED', 'Choose an image file to upload'));
      return res.status(201).json({ url: `/uploads/${req.file.filename}` });
    });
  },
);

export const productUploadRouter = router;
export default router;
