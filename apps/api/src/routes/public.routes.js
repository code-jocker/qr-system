import { Router } from 'express';
import { z } from 'zod';
import { Table, Branch, Tenant, Category, Product, Order } from '../models/index.js';
import { validateBody } from '../middleware/validate.js';
import { publicLimiter } from '../middleware/rateLimit.js';
import { AppError, asyncHandler } from '../utils/errors.js';
import { loadTenantContext } from '../middleware/auth.js';
import { createOrder } from '../services/orders.js';
import { audit } from '../services/audit.js';

const router = Router();

const orderSchema = z.object({
  customerName: z.string().trim().max(120).optional().default(''),
  items: z
    .array(
      z.object({
        productId: z.string().regex(/^[a-f\d]{24}$/i, 'Invalid product'),
        quantity: z.number().int().min(1).max(99),
        notes: z.string().trim().max(300).optional().default(''),
      }),
    )
    .min(1)
    .max(60),
});

async function resolveQr(qrCode) {
  const table = await Table.findOne({ qrCode: String(qrCode) });
  if (!table || !table.isActive) throw new AppError(404, 'QR_NOT_FOUND', 'This QR code is not active');
  const [branch, tenant] = await Promise.all([Branch.findById(table.branch), Tenant.findById(table.tenant)]);
  if (!branch || !branch.isActive || !tenant || String(branch.tenant) !== String(tenant._id)) {
    throw new AppError(404, 'QR_NOT_FOUND', 'This QR code is not active');
  }
  if (tenant.status !== 'active') throw new AppError(403, 'SUBSCRIPTION_INACTIVE', 'This restaurant is not accepting orders right now');
  const ctx = await loadTenantContext(tenant._id);
  if (ctx.blocked) throw new AppError(403, 'SUBSCRIPTION_INACTIVE', 'This restaurant is not accepting orders right now');
  return { table, branch, tenant, ctx };
}

router.get(
  '/table/:qrCode',
  publicLimiter,
  asyncHandler(async (req, res) => {
    const { table, branch, tenant } = await resolveQr(req.params.qrCode);

    const [categories, products] = await Promise.all([
      Category.find({ tenant: tenant._id, isActive: true }).sort({ sortOrder: 1, name: 1 }),
      Product.find({
        tenant: tenant._id,
        isActive: true,
        $or: [{ branches: { $size: 0 } }, { branches: table.branch }],
      }).sort({ sortOrder: 1, name: 1 }),
    ]);
    const categoryIds = new Set(categories.map((c) => String(c._id)));
    const visibleProducts = products.filter((p) => categoryIds.has(String(p.category)));

    res.json({
      tenant: {
        name: tenant.name,
        logoUrl: tenant.logoUrl,
        brandColor: tenant.brandColor,
        currency: tenant.currency,
        timezone: tenant.timezone,
        taxRateBps: tenant.taxRateBps,
        orderSettings: tenant.orderSettings,
      },
      branch: { id: branch.id, name: branch.name, address: branch.address },
      table: { id: table.id, name: table.name },
      categories: categories.map((c) => ({ id: c.id, name: c.name, description: c.description })),
      products: visibleProducts.map((p) => ({
        id: p.id,
        categoryId: String(p.category),
        name: p.name,
        description: p.description,
        priceMinor: p.priceMinor,
        imageUrl: p.imageUrl,
      })),
    });
  }),
);

router.post(
  '/table/:qrCode/orders',
  publicLimiter,
  validateBody(orderSchema),
  asyncHandler(async (req, res) => {
    const { table, branch, tenant } = await resolveQr(req.params.qrCode);
    const { customerName, items } = req.body;

    if (tenant.orderSettings?.requireCustomerName && !customerName) {
      throw new AppError(422, 'CUSTOMER_NAME_REQUIRED', 'Please enter your name before ordering');
    }
    const allowNotes = tenant.orderSettings?.allowNotes !== false;
    const rawItems = items.map((item) => ({
      productId: item.productId,
      quantity: item.quantity,
      notes: allowNotes ? item.notes : '',
    }));

    const order = await createOrder({
      tenant,
      branch,
      table,
      source: 'qr',
      customerName: customerName || '',
      rawItems,
    });

    await audit(
      { ...req, user: null, ctx: { tenant } },
      {
        action: 'order.created',
        tenant: tenant._id,
        branch: branch._id,
        entityType: 'Order',
        entityId: order.id,
        summary: `QR order ${order.orderNumber} from table ${table.name}`,
        meta: { totalMinor: order.totalMinor, itemCount: order.items.length },
      },
    );

    res.status(201).json({
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        publicToken: order.publicToken,
        status: order.status,
        paymentStatus: order.paymentStatus,
        subtotalMinor: order.subtotalMinor,
        taxRateBps: order.taxRateBps,
        taxMinor: order.taxMinor,
        totalMinor: order.totalMinor,
        customerName: order.customerName,
        billRequestedAt: order.billRequestedAt || null,
        createdAt: order.createdAt,
        items: order.items.map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          priceMinor: item.priceMinor,
          notes: item.notes,
          status: item.status,
        })),
      },
      table: { name: table.name },
      currency: tenant.currency,
    });
  }),
);

router.get(
  '/orders/:publicToken',
  publicLimiter,
  asyncHandler(async (req, res) => {
    const order = await Order.findOne({ publicToken: String(req.params.publicToken) });
    if (!order) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');
    const [tenant, branch, table] = await Promise.all([
      Tenant.findById(order.tenant),
      Branch.findById(order.branch),
      Table.findById(order.table),
    ]);
    if (!tenant || !branch) throw new AppError(404, 'ORDER_NOT_FOUND', 'Order not found');

    res.json({
      order: {
        id: order.id,
        orderNumber: order.orderNumber,
        status: order.status,
        paymentStatus: order.paymentStatus,
        subtotalMinor: order.subtotalMinor,
        taxRateBps: order.taxRateBps,
        taxMinor: order.taxMinor,
        totalMinor: order.totalMinor,
        paidMinor: order.paidMinor,
        customerName: order.customerName,
        createdAt: order.createdAt,
        servedAt: order.servedAt,
        cancelledAt: order.cancelledAt,
        items: order.items.map((item) => ({
          id: item.id,
          name: item.name,
          quantity: item.quantity,
          priceMinor: item.priceMinor,
          notes: item.notes,
          status: item.status,
        })),
      },
      tenant: {
        name: tenant.name,
        logoUrl: tenant.logoUrl,
        brandColor: tenant.brandColor,
        currency: tenant.currency,
        timezone: tenant.timezone,
      },
      branch: { name: branch.name },
      table: { name: table?.name || '' },
    });
  }),
);

export default router;
