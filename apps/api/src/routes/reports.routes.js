import { Router } from 'express';
import { z } from 'zod';
import { Order, Payment, Product, Category, Table, Branch } from '../models/index.js';
import {
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole,
  requireFeature,
  resolveBranch,
} from '../middleware/auth.js';
import { validateQuery } from '../middleware/validate.js';
import { asyncHandler } from '../utils/errors.js';
import {
  startOfDayInTz,
  addDays,
  dayKey,
  bucketKey,
  enumerateBuckets,
  resolveDateRange,
} from '../utils/dates.js';
import { orderJson } from '../services/orders.js';

const router = Router();

const isValidDate = (value) => !Number.isNaN(Date.parse(value));
const dateQuery = z.object({
  from: z.string().refine(isValidDate, 'Invalid date').optional(),
  to: z.string().refine(isValidDate, 'Invalid date').optional(),
});

router.use(
  authenticate,
  tenantOnly,
  tenantContext,
  requireActiveSubscription,
  requireRole('manager'),
  requireFeature('reports'),
);

router.get(
  '/dashboard',
  resolveBranch,
  asyncHandler(async (req, res) => {
    const tenantId = req.ctx.tenant._id;
    const branchId = req.branch._id;
    const tz = req.ctx.tenant.timezone || 'UTC';
    const now = new Date();
    const todayStart = startOfDayInTz(now, tz);
    const tomorrowStart = addDays(todayStart, 1);
    const yesterdayStart = addDays(todayStart, -1);
    const chartStart = addDays(todayStart, -6);

    const [windowOrders, statusRows, unpaidRows, recentOrders, tables, products, categories] = await Promise.all([
      Order.find({ tenant: tenantId, branch: branchId, status: { $ne: 'cancelled' }, createdAt: { $gte: yesterdayStart, $lt: tomorrowStart } }).lean(),
      Order.aggregate([
        { $match: { tenant: tenantId, branch: branchId, status: { $in: ['pending', 'preparing', 'ready'] } } },
        { $group: { _id: '$status', count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { tenant: tenantId, branch: branchId, status: { $ne: 'cancelled' }, paymentStatus: { $ne: 'paid' } } },
        { $group: { _id: null, count: { $sum: 1 }, amountMinor: { $sum: { $subtract: ['$totalMinor', '$paidMinor'] } } } },
      ]),
      Order.find({ tenant: tenantId, branch: branchId }).sort({ createdAt: -1 }).limit(6),
      Table.find({ tenant: tenantId, branch: branchId }).select('name'),
      Product.find({ tenant: tenantId }).select('category'),
      Category.find({ tenant: tenantId }).select('name'),
    ]);

    const tableMap = new Map(tables.map((t) => [String(t._id), t.name]));
    const categoryMap = new Map(categories.map((c) => [String(c._id), c.name]));
    const productCategory = new Map(products.map((p) => [String(p._id), categoryMap.get(String(p.category)) || 'Uncategorised']));

    const todayOrders = windowOrders.filter((o) => new Date(o.createdAt) >= todayStart && new Date(o.createdAt) < tomorrowStart);
    const yesterdayOrders = windowOrders.filter((o) => new Date(o.createdAt) >= yesterdayStart && new Date(o.createdAt) < todayStart);
    const todaySalesMinor = todayOrders.reduce((sum, o) => sum + o.totalMinor, 0);
    const yesterdaySalesMinor = yesterdayOrders.reduce((sum, o) => sum + o.totalMinor, 0);
    const changePct = yesterdaySalesMinor > 0 ? Math.round(((todaySalesMinor - yesterdaySalesMinor) / yesterdaySalesMinor) * 100) : null;

    const productStats = new Map();
    const categoryStats = new Map();
    for (const order of todayOrders) {
      for (const item of order.items) {
        if (item.status === 'cancelled') continue;
        const revenue = item.priceMinor * item.quantity;
        const productEntry = productStats.get(item.name) || { name: item.name, quantity: 0, revenueMinor: 0 };
        productEntry.quantity += item.quantity;
        productEntry.revenueMinor += revenue;
        productStats.set(item.name, productEntry);
        const categoryName = productCategory.get(String(item.product)) || 'Uncategorised';
        const categoryEntry = categoryStats.get(categoryName) || { name: categoryName, revenueMinor: 0, quantity: 0 };
        categoryEntry.revenueMinor += revenue;
        categoryEntry.quantity += item.quantity;
        categoryStats.set(categoryName, categoryEntry);
      }
    }

    const popularProducts = [...productStats.values()].sort((a, b) => b.quantity - a.quantity || b.revenueMinor - a.revenueMinor).slice(0, 6);
    const categorySales = [...categoryStats.values()].sort((a, b) => b.revenueMinor - a.revenueMinor);

    const series = [];
    for (let i = 0; i < 7; i += 1) {
      const day = addDays(chartStart, i);
      series.push({ key: dayKey(day, tz), salesMinor: 0, orders: 0 });
    }
    const seriesMap = new Map(series.map((entry) => [entry.key, entry]));
    for (const order of windowOrders) {
      const created = new Date(order.createdAt);
      if (created < chartStart) continue;
      const entry = seriesMap.get(dayKey(created, tz));
      if (entry) {
        entry.salesMinor += order.totalMinor;
        entry.orders += 1;
      }
    }

    const statusMap = Object.fromEntries(statusRows.map((row) => [row._id, row.count]));
    const unpaid = unpaidRows[0] || { count: 0, amountMinor: 0 };

    res.json({
      currency: req.ctx.tenant.currency,
      timezone: tz,
      range: { from: todayStart, to: tomorrowStart },
      metrics: {
        todaySalesMinor,
        yesterdaySalesMinor,
        changePct,
        todayOrders: todayOrders.length,
        averageOrderValueMinor: todayOrders.length ? Math.round(todaySalesMinor / todayOrders.length) : 0,
        pendingOrders: statusMap.pending || 0,
        preparingOrders: statusMap.preparing || 0,
        readyOrders: statusMap.ready || 0,
        unpaidOrders: unpaid.count,
        unpaidAmountMinor: unpaid.amountMinor,
      },
      popularProducts,
      categorySales,
      salesSeries: series,
      recentOrders: recentOrders.map((o) => orderJson(o, { tableName: tableMap.get(String(o.table)) || '' })),
    });
  }),
);

router.get(
  '/sales',
  resolveBranch,
  validateQuery(
    z.object({
      granularity: z.enum(['daily', 'weekly', 'monthly']).optional().default('daily'),
      from: z.string().refine(isValidDate, 'Invalid date').optional(),
      to: z.string().refine(isValidDate, 'Invalid date').optional(),
    }),
  ),
  asyncHandler(async (req, res) => {
    const { granularity } = req.validatedQuery;
    const tz = req.ctx.tenant.timezone || 'UTC';
    const defaults = granularity === 'monthly' ? 365 : granularity === 'weekly' ? 84 : 14;
    const { from, to } = resolveDateRange(req.validatedQuery, tz, defaults);

    const filter = {
      tenant: req.ctx.tenant._id,
      branch: req.branch._id,
      status: { $ne: 'cancelled' },
      createdAt: { $gte: from, $lt: to },
    };
    const [orders, payments] = await Promise.all([
      Order.find(filter).select('totalMinor createdAt').lean(),
      Payment.find({ tenant: req.ctx.tenant._id, branch: req.branch._id, createdAt: { $gte: from, $lt: to } }).select('amountMinor createdAt').lean(),
    ]);

    const buckets = enumerateBuckets(from, to, granularity, tz);
    const map = new Map(buckets.map((b) => [b.key, b]));
    for (const order of orders) {
      const bucket = map.get(bucketKey(new Date(order.createdAt), granularity, tz));
      if (bucket) {
        bucket.salesMinor += order.totalMinor;
        bucket.orders += 1;
      }
    }
    for (const payment of payments) {
      const bucket = map.get(bucketKey(new Date(payment.createdAt), granularity, tz));
      if (bucket) bucket.collectedMinor += payment.amountMinor;
    }

    res.json({
      granularity,
      from,
      to,
      currency: req.ctx.tenant.currency,
      buckets,
      totals: {
        salesMinor: buckets.reduce((sum, b) => sum + b.salesMinor, 0),
        orders: buckets.reduce((sum, b) => sum + b.orders, 0),
        collectedMinor: buckets.reduce((sum, b) => sum + b.collectedMinor, 0),
      },
    });
  }),
);

router.get(
  '/products',
  resolveBranch,
  validateQuery(dateQuery),
  asyncHandler(async (req, res) => {
    const tz = req.ctx.tenant.timezone || 'UTC';
    const { from, to } = resolveDateRange(req.validatedQuery, tz, 30);
    const orders = await Order.find({
      tenant: req.ctx.tenant._id,
      branch: req.branch._id,
      status: { $ne: 'cancelled' },
      createdAt: { $gte: from, $lt: to },
    })
      .select('items')
      .lean();

    const [products, categories] = await Promise.all([
      Product.find({ tenant: req.ctx.tenant._id }).select('category'),
      Category.find({ tenant: req.ctx.tenant._id }).select('name'),
    ]);
    const categoryMap = new Map(categories.map((c) => [String(c._id), c.name]));
    const productCategory = new Map(products.map((p) => [String(p._id), categoryMap.get(String(p.category)) || 'Uncategorised']));

    const stats = new Map();
    for (const order of orders) {
      for (const item of order.items) {
        if (item.status === 'cancelled') continue;
        const key = String(item.product);
        const entry = stats.get(key) || {
          productId: key,
          name: item.name,
          category: productCategory.get(key) || 'Uncategorised',
          quantity: 0,
          revenueMinor: 0,
        };
        entry.quantity += item.quantity;
        entry.revenueMinor += item.priceMinor * item.quantity;
        stats.set(key, entry);
      }
    }
    res.json({
      from,
      to,
      currency: req.ctx.tenant.currency,
      products: [...stats.values()].sort((a, b) => b.revenueMinor - a.revenueMinor).slice(0, 50),
    });
  }),
);

router.get(
  '/categories',
  resolveBranch,
  validateQuery(dateQuery),
  asyncHandler(async (req, res) => {
    const tz = req.ctx.tenant.timezone || 'UTC';
    const { from, to } = resolveDateRange(req.validatedQuery, tz, 30);
    const [orders, products, categories] = await Promise.all([
      Order.find({
        tenant: req.ctx.tenant._id,
        branch: req.branch._id,
        status: { $ne: 'cancelled' },
        createdAt: { $gte: from, $lt: to },
      })
        .select('items')
        .lean(),
      Product.find({ tenant: req.ctx.tenant._id }).select('category'),
      Category.find({ tenant: req.ctx.tenant._id }).select('name'),
    ]);
    const categoryMap = new Map(categories.map((c) => [String(c._id), c.name]));
    const productCategory = new Map(products.map((p) => [String(p._id), categoryMap.get(String(p.category)) || 'Uncategorised']));

    const stats = new Map();
    for (const order of orders) {
      for (const item of order.items) {
        if (item.status === 'cancelled') continue;
        const name = productCategory.get(String(item.product)) || 'Uncategorised';
        const entry = stats.get(name) || { name, quantity: 0, revenueMinor: 0 };
        entry.quantity += item.quantity;
        entry.revenueMinor += item.priceMinor * item.quantity;
        stats.set(name, entry);
      }
    }
    res.json({
      from,
      to,
      currency: req.ctx.tenant.currency,
      categories: [...stats.values()].sort((a, b) => b.revenueMinor - a.revenueMinor),
    });
  }),
);

router.get(
  '/payments',
  resolveBranch,
  validateQuery(dateQuery),
  asyncHandler(async (req, res) => {
    const tz = req.ctx.tenant.timezone || 'UTC';
    const { from, to } = resolveDateRange(req.validatedQuery, tz, 30);
    const [methodRows, statusRows] = await Promise.all([
      Payment.aggregate([
        { $match: { tenant: req.ctx.tenant._id, branch: req.branch._id, createdAt: { $gte: from, $lt: to } } },
        { $group: { _id: '$method', totalMinor: { $sum: '$amountMinor' }, count: { $sum: 1 } } },
      ]),
      Order.aggregate([
        { $match: { tenant: req.ctx.tenant._id, branch: req.branch._id, status: { $ne: 'cancelled' }, createdAt: { $gte: from, $lt: to } } },
        {
          $group: {
            _id: '$paymentStatus',
            count: { $sum: 1 },
            totalMinor: { $sum: '$totalMinor' },
            paidMinor: { $sum: '$paidMinor' },
            outstandingMinor: { $sum: { $subtract: ['$totalMinor', '$paidMinor'] } },
          },
        },
      ]),
    ]);
    res.json({
      from,
      to,
      currency: req.ctx.tenant.currency,
      byMethod: methodRows.map((row) => ({ method: row._id, totalMinor: row.totalMinor, count: row.count })),
      orderPaymentStatus: statusRows.map((row) => ({
        status: row._id,
        count: row.count,
        totalMinor: row.totalMinor,
        paidMinor: row.paidMinor,
        outstandingMinor: row.outstandingMinor,
      })),
    });
  }),
);

router.get(
  '/branches',
  validateQuery(dateQuery),
  asyncHandler(async (req, res) => {
    const tz = req.ctx.tenant.timezone || 'UTC';
    const { from, to } = resolveDateRange(req.validatedQuery, tz, 30);
    const [branches, orderRows, paymentRows] = await Promise.all([
      Branch.find({ tenant: req.ctx.tenant._id }).sort({ createdAt: 1 }),
      Order.aggregate([
        { $match: { tenant: req.ctx.tenant._id, status: { $ne: 'cancelled' }, createdAt: { $gte: from, $lt: to } } },
        { $group: { _id: '$branch', orders: { $sum: 1 }, salesMinor: { $sum: '$totalMinor' } } },
      ]),
      Payment.aggregate([
        { $match: { tenant: req.ctx.tenant._id, createdAt: { $gte: from, $lt: to } } },
        { $group: { _id: '$branch', collectedMinor: { $sum: '$amountMinor' }, payments: { $sum: 1 } } },
      ]),
    ]);
    const orderMap = new Map(orderRows.map((r) => [String(r._id), r]));
    const paymentMap = new Map(paymentRows.map((r) => [String(r._id), r]));
    res.json({
      from,
      to,
      currency: req.ctx.tenant.currency,
      branches: branches.map((branch) => {
        const o = orderMap.get(String(branch._id)) || { orders: 0, salesMinor: 0 };
        const p = paymentMap.get(String(branch._id)) || { collectedMinor: 0, payments: 0 };
        return {
          branchId: branch.id,
          name: branch.name,
          isActive: branch.isActive,
          orders: o.orders,
          salesMinor: o.salesMinor,
          collectedMinor: p.collectedMinor,
          payments: p.payments,
          averageOrderValueMinor: o.orders ? Math.round(o.salesMinor / o.orders) : 0,
        };
      }),
    });
  }),
);

export default router;
