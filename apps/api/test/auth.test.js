import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  setupTestDb,
  teardownTestDb,
  resetDb,
  createDefaultPlans,
  createPlatformAdmin,
  createTenant,
  login,
  platformLogin,
  loginFixture,
  hashPassword,
  skipReason,
  TEST_PASSWORD,
  PLATFORM_EMAIL,
  User,
  Branch,
} from './helpers.js';

describe('Auth, roles and branch access', { skip: skipReason }, () => {
  before(async () => {
    await setupTestDb();
  });

  after(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await resetDb();
    await createDefaultPlans();
  });

  it('serves a health check without authentication', async () => {
    const res = await api.get('/health');
    assert.equal(res.status, 200);
    assert.equal(res.body.ok, true);
    assert.equal(res.body.name, 'RESTROFLOW API');
  });

  it('logs in staff with a full session payload and rejects bad credentials', async () => {
    const fixture = await createTenant({ slug: 'alpha' });

    const ok = await login('manager@alpha.test', TEST_PASSWORD);
    assert.equal(ok.status, 200);
    assert.equal(typeof ok.body.token, 'string');
    assert.equal(ok.body.user.role, 'manager');
    assert.equal(ok.body.user.email, 'manager@alpha.test');
    assert.equal(ok.body.tenant.slug, 'alpha');
    assert.equal(ok.body.branches.length, 1);
    assert.equal(ok.body.branches[0].id, String(fixture.branch._id));
    assert.equal(ok.body.subscription.plan.code, 'professional');
    assert.equal(ok.body.subscription.effectiveStatus, 'active');
    assert.equal(ok.body.entitlements.features.printing, true);
    assert.equal(ok.body.entitlements.limits.products, 300);
    assert.equal(ok.body.blocked, false);

    const wrongPassword = await login('manager@alpha.test', 'WrongPassword1!');
    assert.equal(wrongPassword.status, 401);
    assert.equal(wrongPassword.body.error.code, 'INVALID_CREDENTIALS');

    const unknownEmail = await login('nobody@alpha.test', TEST_PASSWORD);
    assert.equal(unknownEmail.status, 401);
    assert.equal(unknownEmail.body.error.code, 'INVALID_CREDENTIALS');

    const invalid = await login('not-an-email', TEST_PASSWORD);
    assert.equal(invalid.status, 422);
    assert.equal(invalid.body.error.code, 'VALIDATION_ERROR');
  });

  it('rejects disabled accounts on login and on existing tokens', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const token = await loginFixture(fixture, 'manager');

    await User.updateOne({ _id: fixture.users.manager._id }, { $set: { isActive: false } });

    const relogin = await login('manager@alpha.test', TEST_PASSWORD, 'alpha');
    assert.equal(relogin.status, 403);
    assert.equal(relogin.body.error.code, 'ACCOUNT_DISABLED');

    const me = await api.get('/auth/me', { token });
    assert.equal(me.status, 401);
    assert.equal(me.body.error.code, 'ACCOUNT_DISABLED');
  });

  it('requires a tenant slug when the same email exists in two restaurants', async () => {
    await createTenant({ slug: 'alpha' });
    const beta = await createTenant({ slug: 'beta' });
    await User.create({
      tenant: beta.tenant._id,
      name: 'Shared Manager',
      email: 'manager@alpha.test',
      passwordHash: await hashPassword(),
      role: 'manager',
      branches: beta.branches.map((b) => b._id),
    });

    const ambiguous = await login('manager@alpha.test', TEST_PASSWORD);
    assert.equal(ambiguous.status, 409);
    assert.equal(ambiguous.body.error.code, 'TENANT_REQUIRED');

    const alpha = await login('manager@alpha.test', TEST_PASSWORD, 'alpha');
    assert.equal(alpha.status, 200);
    assert.equal(alpha.body.tenant.slug, 'alpha');

    const betaRes = await login('manager@alpha.test', TEST_PASSWORD, 'beta');
    assert.equal(betaRes.status, 200);
    assert.equal(betaRes.body.tenant.slug, 'beta');

    const wrongSlug = await login('manager@alpha.test', TEST_PASSWORD, 'missing');
    assert.equal(wrongSlug.status, 401);
    assert.equal(wrongSlug.body.error.code, 'INVALID_CREDENTIALS');
  });

  it('returns /auth/me for staff and rejects missing or invalid tokens', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const token = await loginFixture(fixture, 'manager');

    const me = await api.get('/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.scope, 'staff');
    assert.equal(me.body.user.email, 'manager@alpha.test');
    assert.equal(me.body.tenant.slug, 'alpha');
    assert.equal(me.body.entitlements.features.reports, true);

    const missing = await api.get('/auth/me');
    assert.equal(missing.status, 401);
    assert.equal(missing.body.error.code, 'UNAUTHENTICATED');

    const bad = await api.get('/auth/me', { token: 'not-a-real-token' });
    assert.equal(bad.status, 401);
    assert.equal(bad.body.error.code, 'INVALID_TOKEN');
  });

  it('enforces role permissions on staff endpoints', async () => {
    const fixture = await createTenant({ slug: 'alpha' });
    const waiterToken = await loginFixture(fixture, 'waiter');
    const kitchenToken = await loginFixture(fixture, 'kitchen');
    const cashierToken = await loginFixture(fixture, 'cashier');
    const branchId = fixture.branch._id;

    const waiterCreateProduct = await api.post(
      '/products',
      { name: 'Nope', categoryId: String(fixture.category._id), priceMinor: 100 },
      { token: waiterToken, branchId },
    );
    assert.equal(waiterCreateProduct.status, 403);
    assert.equal(waiterCreateProduct.body.error.code, 'FORBIDDEN');

    const waiterStaff = await api.get('/staff', { token: waiterToken, branchId });
    assert.equal(waiterStaff.status, 403);
    assert.equal(waiterStaff.body.error.code, 'FORBIDDEN');

    const waiterProducts = await api.get('/products', { token: waiterToken, branchId });
    assert.equal(waiterProducts.status, 200);

    const kitchenCreateOrder = await api.post(
      '/orders',
      { tableId: String(fixture.table1._id), items: [{ productId: String(fixture.products.burger._id), quantity: 1 }] },
      { token: kitchenToken, branchId },
    );
    assert.equal(kitchenCreateOrder.status, 403);
    assert.equal(kitchenCreateOrder.body.error.code, 'FORBIDDEN');

    const cashierSettings = await api.get('/settings', { token: cashierToken, branchId });
    assert.equal(cashierSettings.status, 403);
    assert.equal(cashierSettings.body.error.code, 'FORBIDDEN');

    const cashierOrders = await api.get('/orders', { token: cashierToken, branchId });
    assert.equal(cashierOrders.status, 200);
  });

  it('runs the staff invitation flow end to end', async () => {
    const fixture = await createTenant({ slug: 'alpha', staffRoles: ['manager'] });
    const managerToken = await loginFixture(fixture, 'manager');

    const missingBranch = await api.post(
      '/staff/invitations',
      { name: 'New Waiter', email: 'newwaiter@alpha.test', role: 'waiter', branches: [] },
      { token: managerToken },
    );
    assert.equal(missingBranch.status, 422);
    assert.equal(missingBranch.body.error.code, 'BRANCH_REQUIRED');

    const invited = await api.post(
      '/staff/invitations',
      { name: 'New Waiter', email: 'newwaiter@alpha.test', role: 'waiter', branches: [String(fixture.branch._id)] },
      { token: managerToken },
    );
    assert.equal(invited.status, 201);
    assert.equal(invited.body.invitation.email, 'newwaiter@alpha.test');
    assert.equal(invited.body.invitation.status, 'pending');
    assert.ok(invited.body.token.length >= 20);
    assert.ok(invited.body.inviteUrl.includes('/invite/'));

    const duplicateInvite = await api.post(
      '/staff/invitations',
      { name: 'New Waiter', email: 'newwaiter@alpha.test', role: 'waiter', branches: [String(fixture.branch._id)] },
      { token: managerToken },
    );
    assert.equal(duplicateInvite.status, 409);
    assert.equal(duplicateInvite.body.error.code, 'STAFF_EXISTS');

    const badToken = await api.post('/auth/invitations/accept', {
      token: 'x'.repeat(30),
      name: 'New Waiter',
      password: 'NewPassw0rd!',
    });
    assert.equal(badToken.status, 410);
    assert.equal(badToken.body.error.code, 'INVITATION_INVALID');

    const weakPassword = await api.post('/auth/invitations/accept', {
      token: invited.body.token,
      name: 'New Waiter',
      password: 'short',
    });
    assert.equal(weakPassword.status, 422);
    assert.equal(weakPassword.body.error.code, 'VALIDATION_ERROR');

    const accepted = await api.post('/auth/invitations/accept', {
      token: invited.body.token,
      name: 'New Waiter',
      password: 'NewPassw0rd!',
    });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.body.user.role, 'waiter');
    assert.equal(accepted.body.user.email, 'newwaiter@alpha.test');
    assert.equal(accepted.body.tenant.slug, 'alpha');
    assert.equal(accepted.body.branches.length, 1);
    assert.equal(accepted.body.branches[0].id, String(fixture.branch._id));

    const reused = await api.post('/auth/invitations/accept', {
      token: invited.body.token,
      name: 'New Waiter',
      password: 'NewPassw0rd!',
    });
    assert.equal(reused.status, 410);
    assert.equal(reused.body.error.code, 'INVITATION_INVALID');

    const loginNew = await login('newwaiter@alpha.test', 'NewPassw0rd!', 'alpha');
    assert.equal(loginNew.status, 200);
    assert.equal(loginNew.body.user.role, 'waiter');

    const orders = await api.get('/orders', { token: accepted.body.token, branchId: fixture.branch._id });
    assert.equal(orders.status, 200);

    const staffList = await api.get('/staff', { token: managerToken });
    assert.equal(staffList.status, 200);
    assert.equal(staffList.body.staff.length, 2);
    assert.equal(staffList.body.invitations.length, 0);
  });

  it('resolves branches from header or query and enforces branch access', async () => {
    const fixture = await createTenant({ slug: 'alpha', secondBranch: true });
    const other = await createTenant({ slug: 'beta' });
    const mainBranch = fixture.branches[0];
    const secondBranch = fixture.branches[1];

    await User.updateOne({ _id: fixture.users.waiter._id }, { $set: { branches: [mainBranch._id] } });

    const waiterToken = await loginFixture(fixture, 'waiter');
    const managerToken = await loginFixture(fixture, 'manager');

    const noBranch = await api.get('/orders', { token: waiterToken });
    assert.equal(noBranch.status, 400);
    assert.equal(noBranch.body.error.code, 'BRANCH_REQUIRED');

    const forbidden = await api.get('/orders', { token: waiterToken, branchId: secondBranch._id });
    assert.equal(forbidden.status, 403);
    assert.equal(forbidden.body.error.code, 'BRANCH_FORBIDDEN');

    const missing = await api.get('/orders', { token: waiterToken, branchId: '64b000000000000000000000' });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'BRANCH_NOT_FOUND');

    const foreign = await api.get('/orders', { token: waiterToken, branchId: other.branch._id });
    assert.equal(foreign.status, 404);
    assert.equal(foreign.body.error.code, 'BRANCH_NOT_FOUND');

    const managerSecond = await api.get('/orders', { token: managerToken, branchId: secondBranch._id });
    assert.equal(managerSecond.status, 200);

    const viaQuery = await api.get(`/orders?branchId=${mainBranch._id}`, { token: waiterToken });
    assert.equal(viaQuery.status, 200);

    await Branch.updateOne({ _id: secondBranch._id }, { $set: { isActive: false } });
    const inactive = await api.get('/orders', { token: managerToken, branchId: secondBranch._id });
    assert.equal(inactive.status, 409);
    assert.equal(inactive.body.error.code, 'BRANCH_INACTIVE');
  });

  it('isolates the platform console from restaurant accounts', async () => {
    await createPlatformAdmin();
    const fixture = await createTenant({ slug: 'alpha' });
    const managerToken = await loginFixture(fixture, 'manager');

    const platform = await platformLogin();
    assert.equal(platform.status, 200);
    assert.equal(platform.body.scope, 'platform');
    assert.equal(platform.body.user.role, 'platform_admin');
    assert.equal(typeof platform.body.token, 'string');

    const platformMe = await api.get('/auth/me', { token: platform.body.token });
    assert.equal(platformMe.status, 200);
    assert.equal(platformMe.body.scope, 'platform');

    const overview = await api.get('/admin/overview', { token: platform.body.token });
    assert.equal(overview.status, 200);
    assert.equal(overview.body.counts.tenants, 1);

    const platformOnTenantApi = await api.get('/orders', { token: platform.body.token, branchId: fixture.branch._id });
    assert.equal(platformOnTenantApi.status, 403);
    assert.equal(platformOnTenantApi.body.error.code, 'FORBIDDEN');

    const managerOnAdminApi = await api.get('/admin/overview', { token: managerToken });
    assert.equal(managerOnAdminApi.status, 403);
    assert.equal(managerOnAdminApi.body.error.code, 'FORBIDDEN');

    const wrongPlatformPassword = await api.post('/auth/platform/login', { email: PLATFORM_EMAIL, password: 'nope-nope' });
    assert.equal(wrongPlatformPassword.status, 401);
    assert.equal(wrongPlatformPassword.body.error.code, 'INVALID_CREDENTIALS');

    const staffOnPlatformLogin = await api.post('/auth/platform/login', { email: 'manager@alpha.test', password: TEST_PASSWORD });
    assert.equal(staffOnPlatformLogin.status, 401);
    assert.equal(staffOnPlatformLogin.body.error.code, 'INVALID_CREDENTIALS');
  });
});
