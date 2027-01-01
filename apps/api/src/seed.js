import fs from 'node:fs';
import path from 'node:path';
import bcrypt from 'bcryptjs';
import { env, assertRuntimeConfig } from './config/env.js';
import { connectDb, disconnectDb } from './config/db.js';
import {
  Tenant,
  Plan,
  Subscription,
  Branch,
  User,
  Category,
  Product,
  Table,
  Order,
  Payment,
  CashSession,
} from './models/index.js';
import { generateOrderNumber, generatePublicToken } from './utils/tokens.js';
import { computeOrderTotals } from './utils/money.js';

const PLANS = [
  {
    name: 'Starter',
    code: 'starter',
    description: 'For independent cafés and single-location restaurants.',
    priceMinor: 1900,
    currency: 'USD',
    limits: { branches: 1, staff: 5, products: 40 },
    features: { printing: false, reports: true, multiBranch: false, auditLogs: false },
    sortOrder: 1,
  },
  {
    name: 'Professional',
    code: 'professional',
    description: 'For growing restaurants and small chains with cloud printing.',
    priceMinor: 4900,
    currency: 'USD',
    limits: { branches: 5, staff: 25, products: 300 },
    features: { printing: true, reports: true, multiBranch: true, auditLogs: true },
    sortOrder: 2,
  },
  {
    name: 'Enterprise',
    code: 'enterprise',
    description: 'For large restaurant groups with unlimited scale.',
    priceMinor: 19900,
    currency: 'USD',
    limits: { branches: 50, staff: 500, products: 5000 },
    features: { printing: true, reports: true, multiBranch: true, auditLogs: true },
    sortOrder: 3,
  },
];

const MENU = [
  {
    name: 'Starters',
    description: 'Small plates to open the table',
    products: [
      { name: 'Truffle Arancini', description: 'Crisp saffron risotto spheres, black truffle aioli, parmesan snow.', priceMinor: 850, station: 'kitchen', emoji: 'arancini', palette: ['#FDE68A', '#F59E0B'] },
      { name: 'Roasted Tomato Soup', description: 'Slow-roasted vine tomatoes, basil oil, sourdough croutons.', priceMinor: 650, station: 'kitchen', emoji: 'soup', palette: ['#FECACA', '#EF4444'] },
      { name: 'Burrata & Heirloom', description: 'Creamy burrata, heirloom tomatoes, aged balsamic, pistachio crumb.', priceMinor: 1100, station: 'kitchen', emoji: 'salad', palette: ['#BBF7D0', '#10B981'] },
    ],
  },
  {
    name: 'Mains',
    description: 'Signature plates from the kitchen',
    products: [
      { name: 'Herb Butter Salmon', description: 'Pan-seared salmon fillet, lemon herb butter, crushed baby potatoes.', priceMinor: 1850, station: 'kitchen', emoji: 'fish', palette: ['#FBCFE8', '#F472B6'] },
      { name: 'Wild Mushroom Risotto', description: 'Carnaroli rice, forest mushrooms, white wine, aged parmesan.', priceMinor: 1500, station: 'kitchen', emoji: 'risotto', palette: ['#E7E5E4', '#A8A29E'] },
      { name: 'Slow-Braised Short Rib', description: '12-hour red wine short rib, truffle mash, glazed carrots.', priceMinor: 2200, station: 'kitchen', emoji: 'rib', palette: ['#FED7AA', '#EA580C'] },
    ],
  },
  {
    name: 'Grill',
    description: 'Flame-grilled favourites',
    products: [
      { name: 'Classic Smash Burger', description: 'Double beef patty, aged cheddar, house pickles, brioche bun.', priceMinor: 1250, station: 'kitchen', emoji: 'burger', palette: ['#FDE68A', '#D97706'] },
      { name: 'Grilled Ribeye 300g', description: 'Dry-aged ribeye, chimichurri, charcoal-grilled tomato.', priceMinor: 3200, station: 'kitchen', emoji: 'steak', palette: ['#FCA5A5', '#B91C1C'] },
      { name: 'Peri-Peri Half Chicken', description: 'Flame-roasted chicken, house peri-peri glaze, slaw.', priceMinor: 1700, station: 'kitchen', emoji: 'chicken', palette: ['#FCD34D', '#B45309'] },
    ],
  },
  {
    name: 'Desserts',
    description: 'Sweet finishes made in-house',
    products: [
      { name: 'Molten Chocolate Cake', description: 'Warm dark chocolate fondant, vanilla gelato, salted caramel.', priceMinor: 750, station: 'dessert', emoji: 'cake', palette: ['#DDD6FE', '#7C3AED'] },
      { name: 'Vanilla Bean Panna Cotta', description: 'Silky set cream, macerated berries, mint.', priceMinor: 650, station: 'dessert', emoji: 'pannacotta', palette: ['#FBCFE8', '#DB2777'] },
      { name: 'Tiramisu Classico', description: 'Espresso-soaked savoiardi, mascarpone cream, cocoa dust.', priceMinor: 700, station: 'dessert', emoji: 'tiramisu', palette: ['#E7E5E4', '#57534E'] },
    ],
  },
  {
    name: 'Drinks',
    description: 'Bar-crafted drinks and classics',
    products: [
      { name: 'Freshly Squeezed Lemonade', description: 'Hand-pressed lemons, cane sugar, crushed ice, mint.', priceMinor: 450, station: 'bar', emoji: 'lemonade', palette: ['#FEF08A', '#EAB308'] },
      { name: 'Signature Mojito', description: 'Aged rum, lime, garden mint, soda, brown sugar rim.', priceMinor: 800, station: 'bar', emoji: 'mojito', palette: ['#BBF7D0', '#16A34A'] },
      { name: 'Espresso', description: 'Double shot of single-origin espresso, rich crema.', priceMinor: 300, station: 'bar', emoji: 'coffee', palette: ['#D6D3D1', '#44403C'] },
      { name: 'House Red Wine', description: 'Medium-bodied house red, served by the glass.', priceMinor: 650, station: 'bar', emoji: 'wine', palette: ['#FCA5A5', '#7F1D1D'] },
    ],
  },
];

function dishArtwork(label, [light, dark], shape) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 600 450" width="600" height="450" role="img" aria-label="${label}">
  <defs>
    <linearGradient id="bg" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0" stop-color="${light}"/>
      <stop offset="1" stop-color="${dark}"/>
    </linearGradient>
    <radialGradient id="plate" cx="50%" cy="45%" r="55%">
      <stop offset="0" stop-color="#ffffff"/>
      <stop offset="0.82" stop-color="#f8fafc"/>
      <stop offset="1" stop-color="#e2e8f0"/>
    </radialGradient>
    <radialGradient id="food" cx="45%" cy="40%" r="65%">
      <stop offset="0" stop-color="${light}"/>
      <stop offset="1" stop-color="${dark}"/>
    </radialGradient>
  </defs>
  <rect width="600" height="450" fill="url(#bg)"/>
  <circle cx="500" cy="70" r="120" fill="#ffffff" opacity="0.12"/>
  <circle cx="80" cy="400" r="150" fill="#000000" opacity="0.08"/>
  <ellipse cx="300" cy="380" rx="170" ry="22" fill="#0f172a" opacity="0.16"/>
  <circle cx="300" cy="235" r="150" fill="url(#plate)"/>
  <circle cx="300" cy="235" r="118" fill="none" stroke="#ffffff" stroke-width="10" opacity="0.7"/>
  <circle cx="282" cy="225" r="74" fill="url(#food)"/>
  <circle cx="352" cy="262" r="34" fill="${dark}" opacity="0.85"/>
  <circle cx="244" cy="270" r="28" fill="${light}" opacity="0.95"/>
  <circle cx="316" cy="180" r="20" fill="#ffffff" opacity="0.65"/>
  <path d="M250 300 q50 26 100 0" stroke="#ffffff" stroke-width="7" fill="none" stroke-linecap="round" opacity="0.65"/>
  <circle cx="330" cy="212" r="6" fill="#ffffff" opacity="0.8"/>
  <circle cx="244" cy="206" r="5" fill="#ffffff" opacity="0.75"/>
  <circle cx="286" cy="292" r="5" fill="#ffffff" opacity="0.7"/>
  <text x="300" y="52" text-anchor="middle" font-family="Inter,Segoe UI,Arial,sans-serif" font-size="20" font-weight="700" fill="#0f172a" opacity="0.55">${shape}</text>
</svg>`;
}

function slugFile(name) {
  return `demo-${name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')}.svg`;
}

function writeDishArtwork() {
  fs.mkdirSync(env.uploadDir, { recursive: true });
  for (const category of MENU) {
    for (const product of category.products) {
      const file = path.join(env.uploadDir, slugFile(product.name));
      fs.writeFileSync(file, dishArtwork(product.name, product.palette, category.name));
    }
  }
}

async function upsertPlans() {
  for (const plan of PLANS) {
    await Plan.findOneAndUpdate({ code: plan.code }, { $set: plan }, { upsert: true, new: true, setDefaultsOnInsert: true });
  }
}

async function ensurePlatformAdmin() {
  const email = env.demo.platformEmail;
  const password = process.env.PLATFORM_ADMIN_PASSWORD || (!env.isProduction ? env.demo.platformPassword : '');
  if (!process.env.PLATFORM_ADMIN_EMAIL && env.isProduction) return null;
  if (!password) {
    console.log('[seed] Platform admin skipped (set PLATFORM_ADMIN_EMAIL and PLATFORM_ADMIN_PASSWORD).');
    return null;
  }
  let user = await User.findOne({ tenant: null, email });
  if (!user) {
    user = await User.create({
      tenant: null,
      name: 'Platform Admin',
      email,
      passwordHash: await bcrypt.hash(password, 10),
      role: 'platform_admin',
      isActive: true,
    });
    console.log(`[seed] Created platform admin: ${email}`);
  } else {
    console.log(`[seed] Platform admin already exists: ${email}`);
  }
  return user;
}

async function uniqueOrderNumber(tenantId, branchId) {
  for (let i = 0; i < 10; i += 1) {
    const orderNumber = generateOrderNumber();
    const exists = await Order.exists({ tenant: tenantId, branch: branchId, orderNumber });
    if (!exists) return orderNumber;
  }
  return generateOrderNumber();
}

async function patchOrderTime(orderId, date) {
  await Order.collection.updateOne({ _id: orderId }, { $set: { createdAt: date, updatedAt: date } });
}

async function seedHistory({ tenant, branch, tables, products, staff, days = 6 }) {
  const taxRateBps = tenant.taxRateBps;
  const rng = (() => {
    let seed = 42;
    return () => {
      seed = (seed * 1664525 + 1013904223) % 4294967296;
      return seed / 4294967296;
    };
  })();

  const pick = (list) => list[Math.floor(rng() * list.length)];
  const now = new Date();

  for (let dayOffset = days; dayOffset >= 1; dayOffset -= 1) {
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - dayOffset, 0, 0, 0);
    const session = await CashSession.create({
      tenant: tenant._id,
      branch: branch._id,
      openedBy: staff.cashier._id,
      openedAt: new Date(dayStart.getTime() + 9 * 3600000),
      openingFloatMinor: 5000,
      status: 'open',
    });

    let cashTotal = 0;
    const ordersCount = 3 + Math.floor(rng() * 3);
    for (let n = 0; n < ordersCount; n += 1) {
      const chosen = [];
      const lineCount = 1 + Math.floor(rng() * 3);
      for (let l = 0; l < lineCount; l += 1) {
        const product = pick(products);
        if (chosen.some((c) => String(c.productId) === String(product._id))) continue;
        chosen.push({
          productId: product._id,
          name: product.name,
          priceMinor: product.priceMinor,
          quantity: 1 + Math.floor(rng() * 2),
          notes: '',
          station: product.station,
          status: 'ready',
        });
      }
      if (!chosen.length) continue;
      const totals = computeOrderTotals(chosen, taxRateBps);
      const createdAt = new Date(dayStart.getTime() + (11 + n * 2) * 3600000 + Math.floor(rng() * 45) * 60000);
      const order = await Order.create({
        tenant: tenant._id,
        branch: branch._id,
        table: pick(tables)._id,
        orderNumber: await uniqueOrderNumber(tenant._id, branch._id),
        publicToken: generatePublicToken(),
        source: rng() > 0.5 ? 'qr' : 'waiter',
        customerName: rng() > 0.5 ? pick(['Amina', 'Eric', 'Grace', 'Daniel', 'Lundi', 'Sarah', '']) : '',
        createdBy: null,
        items: chosen,
        status: 'served',
        subtotalMinor: totals.subtotalMinor,
        taxRateBps,
        taxMinor: totals.taxMinor,
        totalMinor: totals.totalMinor,
        paidMinor: totals.totalMinor,
        paymentStatus: 'paid',
        servedAt: new Date(createdAt.getTime() + 25 * 60000),
      });
      await patchOrderTime(order._id, createdAt);

      const payment = await Payment.create({
        tenant: tenant._id,
        branch: branch._id,
        order: order._id,
        cashSession: session._id,
        amountMinor: totals.totalMinor,
        method: 'cash',
        receivedBy: staff.cashier._id,
        note: '',
      });
      await Payment.collection.updateOne({ _id: payment._id }, { $set: { createdAt: createdAt, updatedAt: createdAt } });
      cashTotal += totals.totalMinor;
    }

    const expected = 5000 + cashTotal;
    const diff = [0, 0, 0, -100, 100][Math.floor(rng() * 5)];
    session.status = 'closed';
    session.closedBy = staff.cashier._id;
    session.closedAt = new Date(dayStart.getTime() + 22 * 3600000);
    session.expectedCashMinor = expected;
    session.countedCashMinor = expected + diff;
    session.differenceMinor = diff;
    await session.save();
  }

  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayScenarios = [
    { status: 'pending', source: 'qr', offsetMin: 6, items: [products[0], products[3]] },
    { status: 'preparing', source: 'waiter', offsetMin: 18, items: [products[2], products[6], products[11]] },
    { status: 'ready', source: 'qr', offsetMin: 32, items: [products[4], products[9]] },
    { status: 'served', source: 'waiter', offsetMin: 75, items: [products[5], products[10]], paid: true },
  ];

  for (const scenario of todayScenarios) {
    const items = scenario.items.map((product, index) => ({
      product: product._id,
      name: product.name,
      priceMinor: product.priceMinor,
      quantity: index === 0 ? 1 : 2,
      notes: index === 0 ? 'No onions, please' : '',
      station: product.station,
      status: scenario.status === 'pending' ? 'pending' : scenario.status === 'preparing' && index === 0 ? 'preparing' : 'ready',
    }));
    const totals = computeOrderTotals(items, taxRateBps);
    const createdAt = new Date(Date.now() - scenario.offsetMin * 60000);
    const order = await Order.create({
      tenant: tenant._id,
      branch: branch._id,
      table: pick(tables)._id,
      orderNumber: await uniqueOrderNumber(tenant._id, branch._id),
      publicToken: generatePublicToken(),
      source: scenario.source,
      customerName: scenario.source === 'qr' ? 'Walk-in guest' : '',
      createdBy: scenario.source === 'waiter' ? staff.waiter._id : null,
      items,
      status: scenario.status,
      subtotalMinor: totals.subtotalMinor,
      taxRateBps,
      taxMinor: totals.taxMinor,
      totalMinor: totals.totalMinor,
      paidMinor: scenario.paid ? totals.totalMinor : 0,
      paymentStatus: scenario.paid ? 'paid' : 'unpaid',
      servedAt: scenario.status === 'served' ? new Date(createdAt.getTime() + 20 * 60000) : null,
    });
    await patchOrderTime(order._id, createdAt);
    if (scenario.paid) {
      const session = await CashSession.create({
        tenant: tenant._id,
        branch: branch._id,
        openedBy: staff.cashier._id,
        openedAt: new Date(createdAt.getTime() + 5 * 60000),
        openingFloatMinor: 5000,
      });
      await Payment.create({
        tenant: tenant._id,
        branch: branch._id,
        order: order._id,
        cashSession: session._id,
        amountMinor: totals.totalMinor,
        method: 'cash',
        receivedBy: staff.cashier._id,
      });
    }
  }
}

async function main() {
  assertRuntimeConfig();
  await connectDb(env.mongoUri);
  console.log('[seed] Connected to MongoDB');

  await upsertPlans();
  console.log('[seed] Plans ready: starter, professional, enterprise');

  await ensurePlatformAdmin();

  if (env.isProduction) {
    console.log('[seed] Production mode: demo restaurant, staff and sample orders are not created.');
    await disconnectDb();
    return;
  }

  writeDishArtwork();

  const plan = await Plan.findOne({ code: 'professional' });
  const tenantSlug = env.demo.tenantSlug;
  let tenant = await Tenant.findOne({ slug: tenantSlug });
  if (tenant) {
    console.log(`[seed] Demo restaurant already exists (${tenantSlug}); skipping menu/staff/order creation.`);
    console.log('[seed] Existing manager login uses the password set when it was first created.');
    await disconnectDb();
    return;
  }

  tenant = await Tenant.create({
    name: env.demo.tenantName,
    slug: tenantSlug,
    currency: env.demo.currency,
    timezone: env.demo.timezone,
    taxRateBps: 1000,
    brandColor: '#10B981',
    receiptHeader: 'Fresh kitchen · Good times',
    receiptFooter: 'Thank you for dining with us!',
    orderSettings: { requireCustomerName: true, allowNotes: true },
    printingEnabled: true,
  });
  await Subscription.create({
    tenant: tenant._id,
    plan: plan._id,
    status: 'active',
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 365 * 86400000),
  });

  const mainBranch = await Branch.create({
    tenant: tenant._id,
    name: env.demo.branchName,
    slug: env.demo.branchSlug,
    address: '12 Market Street, City Centre',
    phone: '+1 555 0100',
  });
  const riverside = await Branch.create({
    tenant: tenant._id,
    name: 'Riverside',
    slug: 'riverside',
    address: '8 Riverside Walk',
    phone: '+1 555 0101',
  });

  const hash = await bcrypt.hash(env.demo.password, 10);
  const manager = await User.create({
    tenant: tenant._id,
    name: 'Demo Manager',
    email: env.demo.email,
    passwordHash: hash,
    role: 'manager',
    branches: [mainBranch._id, riverside._id],
  });
  const waiter = await User.create({
    tenant: tenant._id,
    name: 'Demo Waiter',
    email: 'waiter@restroflow.local',
    passwordHash: hash,
    role: 'waiter',
    branches: [mainBranch._id, riverside._id],
  });
  const kitchen = await User.create({
    tenant: tenant._id,
    name: 'Demo Kitchen',
    email: 'kitchen@restroflow.local',
    passwordHash: hash,
    role: 'kitchen',
    branches: [mainBranch._id, riverside._id],
  });
  const cashier = await User.create({
    tenant: tenant._id,
    name: 'Demo Cashier',
    email: 'cashier@restroflow.local',
    passwordHash: hash,
    role: 'cashier',
    branches: [mainBranch._id, riverside._id],
  });

  const products = [];
  let categoryOrder = 0;
  for (const categoryData of MENU) {
    const category = await Category.create({
      tenant: tenant._id,
      name: categoryData.name,
      description: categoryData.description,
      sortOrder: categoryOrder,
    });
    categoryOrder += 1;
    let productOrder = 0;
    for (const item of categoryData.products) {
      const product = await Product.create({
        tenant: tenant._id,
        category: category._id,
        name: item.name,
        description: item.description,
        priceMinor: item.priceMinor,
        imageUrl: `/uploads/${slugFile(item.name)}`,
        station: item.station,
        sortOrder: productOrder,
      });
      productOrder += 1;
      products.push(product);
    }
  }

  const mainTables = [];
  const tableDefs = [
    ['T1', 2],
    ['T2', 2],
    ['T3', 4],
    ['T4', 4],
    ['T5', 6],
    ['T6', 8],
  ];
  let tableOrder = 0;
  for (const [name, seats] of tableDefs) {
    mainTables.push(await Table.create({ tenant: tenant._id, branch: mainBranch._id, name, seats, sortOrder: tableOrder }));
    tableOrder += 1;
  }
  const riversideTables = [];
  tableOrder = 0;
  for (const [name, seats] of [['R1', 2], ['R2', 4], ['R3', 4], ['R4', 6]]) {
    riversideTables.push(await Table.create({ tenant: tenant._id, branch: riverside._id, name, seats, sortOrder: tableOrder }));
    tableOrder += 1;
  }

  await seedHistory({
    tenant,
    branch: mainBranch,
    tables: mainTables,
    products,
    staff: { manager, waiter, kitchen, cashier },
  });

  const qrBase = `${env.publicWebOrigin}/m/`;
  console.log('\n[seed] Demo data created successfully.\n');
  console.log('  Manager login   :', env.demo.email, '/', env.demo.password);
  console.log('  Waiter login    : waiter@restroflow.local /', env.demo.password);
  console.log('  Kitchen login   : kitchen@restroflow.local /', env.demo.password);
  console.log('  Cashier login   : cashier@restroflow.local /', env.demo.password);
  console.log('  Platform admin  :', env.demo.platformEmail, '/', process.env.PLATFORM_ADMIN_PASSWORD || env.demo.platformPassword);
  console.log('  Web app         :', env.webOrigin);
  console.log(`  Branches        : ${mainBranch.name}, ${riverside.name}`);
  console.log('  Sample table QR links:');
  for (const table of mainTables.slice(0, 3)) {
    console.log(`    ${table.name}: ${qrBase}${table.qrCode}`);
  }
  console.log('');
  await disconnectDb();
}

main().catch(async (err) => {
  console.error('[seed] failed:', err);
  await disconnectDb().catch(() => {});
  process.exit(1);
});
