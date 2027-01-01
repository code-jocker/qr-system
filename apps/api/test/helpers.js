process.env.NODE_ENV = 'test';
if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 16) {
  process.env.JWT_SECRET = 'restroflow-test-secret-0123456789abcdef';
}

import http from 'node:http';
import bcrypt from 'bcryptjs';

const { env, deriveTestMongoUri } = await import('../src/config/env.js');
const { connectDb, disconnectDb } = await import('../src/config/db.js');
const mongoose = (await import('mongoose')).default;
const models = await import('../src/models/index.js');
const { createApp } = await import('../src/app.js');

export { env, mongoose };
export const {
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
  StaffInvitation,
  PrintJob,
  PrintAgent,
  Printer,
  AuditLog,
} = models;

export const TEST_PASSWORD = 'TestPass123!';
export const PLATFORM_EMAIL = 'admin@platform.test';

const testUri = deriveTestMongoUri('');
export const hasTestDatabase = Boolean(testUri);
export const skipReason = hasTestDatabase
  ? false
  : 'MongoDB is not configured. Set MONGODB_URI (or TEST_MONGODB_URI) in .env to run the API integration tests.';

function dbNameFromUri(uri) {
  const match = String(uri || '').match(/^mongodb(?:\+srv)?:\/\/[^/?]+\/([^?]+)/);
  return match ? decodeURIComponent(match[1]) : '';
}

let server = null;
let baseUrl = '';

export async function setupTestDb() {
  const mainName = dbNameFromUri(env.mongoUri);
  const testName = dbNameFromUri(testUri);
  if (mainName && mainName === testName) {
    throw new Error('Refusing to run tests against the development database: TEST_MONGODB_URI must differ from MONGODB_URI.');
  }
  await connectDb(testUri);
  await resetDb();
  await Promise.all(Object.values(mongoose.models).map((model) => model.createIndexes()));
  server = http.createServer(createApp());
  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  baseUrl = `http://127.0.0.1:${server.address().port}/api`;
  return baseUrl;
}

export async function teardownTestDb() {
  if (server) {
    await new Promise((resolve) => server.close(resolve));
    server = null;
  }
  await disconnectDb().catch(() => {});
}

export async function resetDb() {
  await Promise.all(Object.values(mongoose.connection.collections).map((collection) => collection.deleteMany({})));
}

export async function request(method, path, { token, branchId, body, headers = {} } = {}) {
  const finalHeaders = { ...headers };
  if (token) finalHeaders.Authorization = `Bearer ${token}`;
  if (branchId) finalHeaders['x-branch-id'] = String(branchId);
  let payload;
  if (body !== undefined) {
    finalHeaders['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  }
  const res = await fetch(`${baseUrl}${path}`, { method, headers: finalHeaders, body: payload });
  const text = await res.text();
  let data = null;
  if (text) {
    try {
      data = JSON.parse(text);
    } catch {
      data = text;
    }
  }
  return { status: res.status, body: data };
}

export const api = {
  get: (path, opts) => request('GET', path, opts),
  post: (path, body, opts = {}) => request('POST', path, { ...opts, body }),
  patch: (path, body, opts = {}) => request('PATCH', path, { ...opts, body }),
  del: (path, opts) => request('DELETE', path, opts),
};

export async function login(email, password = TEST_PASSWORD, tenantSlug) {
  const body = { email, password };
  if (tenantSlug) body.tenantSlug = tenantSlug;
  return api.post('/auth/login', body);
}

export async function platformLogin() {
  return api.post('/auth/platform/login', { email: PLATFORM_EMAIL, password: TEST_PASSWORD });
}

let passwordHashCache = null;
export async function hashPassword() {
  if (!passwordHashCache) passwordHashCache = await bcrypt.hash(TEST_PASSWORD, 4);
  return passwordHashCache;
}

export async function createDefaultPlans() {
  await Plan.create([
    {
      name: 'Starter',
      code: 'starter',
      priceMinor: 1900,
      currency: 'USD',
      limits: { branches: 1, staff: 2, products: 2 },
      features: { printing: false, reports: true, multiBranch: false, auditLogs: false },
      sortOrder: 1,
    },
    {
      name: 'Professional',
      code: 'professional',
      priceMinor: 4900,
      currency: 'USD',
      limits: { branches: 5, staff: 25, products: 300 },
      features: { printing: true, reports: true, multiBranch: true, auditLogs: true },
      sortOrder: 2,
    },
  ]);
}

export async function createPlatformAdmin() {
  return User.create({
    tenant: null,
    name: 'Platform Admin',
    email: PLATFORM_EMAIL,
    passwordHash: await hashPassword(),
    role: 'platform_admin',
    isActive: true,
  });
}

const DEFAULT_PRODUCTS = [
  { key: 'burger', name: 'Classic Burger', priceMinor: 1250, station: 'kitchen' },
  { key: 'cola', name: 'House Cola', priceMinor: 450, station: 'bar' },
];

export async function createTenant({
  name = 'Test Bistro',
  slug,
  planCode = 'professional',
  status = 'active',
  taxRateBps = 1000,
  printingEnabled = true,
  orderSettings = { requireCustomerName: false, allowNotes: true },
  staffRoles = ['manager', 'waiter', 'kitchen', 'cashier'],
  secondBranch = false,
  products: productDefs = DEFAULT_PRODUCTS,
} = {}) {
  if (!slug) throw new Error('createTenant requires a slug');
  const plan = await Plan.findOne({ code: planCode });
  if (!plan) throw new Error(`Plan ${planCode} is missing; call createDefaultPlans() first`);

  const tenant = await Tenant.create({
    name,
    slug,
    currency: 'USD',
    timezone: 'UTC',
    taxRateBps,
    printingEnabled,
    orderSettings,
  });
  const subscription = await Subscription.create({
    tenant: tenant._id,
    plan: plan._id,
    status,
    trialEndsAt: status === 'trial' ? new Date(Date.now() + 14 * 86400000) : null,
    currentPeriodStart: new Date(),
    currentPeriodEnd: new Date(Date.now() + 30 * 86400000),
  });

  const mainBranch = await Branch.create({ tenant: tenant._id, name: `${name} Main`, slug: 'main' });
  const branches = [mainBranch];
  if (secondBranch) {
    branches.push(await Branch.create({ tenant: tenant._id, name: `${name} Second`, slug: 'second' }));
  }

  const hash = await hashPassword();
  const users = {};
  for (const role of staffRoles) {
    users[role] = await User.create({
      tenant: tenant._id,
      name: `${role} ${slug}`,
      email: `${role}@${slug}.test`,
      passwordHash: hash,
      role,
      branches: branches.map((b) => b._id),
    });
  }

  const category = await Category.create({ tenant: tenant._id, name: 'Main Menu' });
  const products = {};
  const productList = [];
  for (const def of productDefs) {
    const product = await Product.create({
      tenant: tenant._id,
      category: category._id,
      name: def.name,
      priceMinor: def.priceMinor,
      station: def.station || 'kitchen',
      isActive: def.isActive !== false,
      branches: def.branches || [],
    });
    products[def.key || def.name] = product;
    productList.push(product);
  }

  const table1 = await Table.create({ tenant: tenant._id, branch: mainBranch._id, name: 'T1', seats: 4, sortOrder: 0 });
  const table2 = await Table.create({ tenant: tenant._id, branch: mainBranch._id, name: 'T2', seats: 2, sortOrder: 1 });

  return {
    tenant,
    plan,
    subscription,
    branch: mainBranch,
    branches,
    users,
    category,
    products,
    productList,
    tables: [table1, table2],
    table1,
    table2,
  };
}

export async function loginFixture(fixture, role, tenantSlug) {
  const res = await login(`${role}@${fixture.tenant.slug}.test`, TEST_PASSWORD, tenantSlug ?? fixture.tenant.slug);
  if (res.status !== 200) {
    throw new Error(`Login failed for ${role}@${fixture.tenant.slug}.test: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.token;
}

export async function createTenantViaAdmin(platformToken, overrides = {}) {
  const slug = overrides.slug || 'bella-kitchen';
  const body = {
    name: 'Bella Kitchen',
    slug,
    planCode: 'starter',
    status: 'active',
    currency: 'USD',
    timezone: 'UTC',
    taxRateBps: 1000,
    adminName: 'Bella Owner',
    adminEmail: `owner@${slug}.test`,
    adminPassword: 'OwnerPass123!',
    branchName: 'Downtown',
    ...overrides,
    slug,
  };
  const res = await api.post('/admin/tenants', body, { token: platformToken });
  if (res.status !== 201) {
    throw new Error(`Admin tenant creation failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return { ...res.body, ownerPassword: body.adminPassword };
}

export async function waiterOrder(fixture, waiterToken, { branchId = fixture.branch, table = fixture.table1, items, customerName = 'Walk-in' } = {}) {
  const payload = {
    tableId: String(table._id),
    customerName,
    items: items || [{ productId: String(fixture.products.burger._id), quantity: 2 }],
  };
  const res = await api.post('/orders', payload, { token: waiterToken, branchId });
  if (res.status !== 201) {
    throw new Error(`Waiter order failed: ${res.status} ${JSON.stringify(res.body)}`);
  }
  return res.body.order;
}
