import { describe, it, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import {
  api,
  setupTestDb,
  teardownTestDb,
  resetDb,
  createDefaultPlans,
  createPlatformAdmin,
  createTenantViaAdmin,
  login,
  platformLogin,
  skipReason,
  hashPassword,
  Branch,
  User,
  Table,
} from './helpers.js';

function tenantBody(overrides = {}) {
  const slug = overrides.slug || 'bella-kitchen';
  return {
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
}

describe('Platform admin console, plans and subscription entitlements', { skip: skipReason }, () => {
  let platformToken = '';

  before(async () => {
    await setupTestDb();
  });

  after(async () => {
    await teardownTestDb();
  });

  beforeEach(async () => {
    await resetDb();
    await createDefaultPlans();
    await createPlatformAdmin();
    const res = await platformLogin();
    assert.equal(res.status, 200);
    platformToken = res.body.token;
  });

  const postTenant = (body) => api.post('/admin/tenants', body, { token: platformToken });

  it('creates a restaurant with owner, branch and trial subscription', async () => {
    const res = await postTenant(
      tenantBody({
        name: 'Bella Kitchen',
        slug: 'bella-kitchen',
        status: 'trial',
        trialDays: 14,
        taxRateBps: 1000,
      }),
    );
    assert.equal(res.status, 201);
    const { tenant, owner, branch } = res.body;
    assert.equal(tenant.slug, 'bella-kitchen');
    assert.equal(tenant.name, 'Bella Kitchen');
    assert.equal(tenant.status, 'active');
    assert.equal(tenant.taxRateBps, 1000);
    assert.equal(tenant.subscription.status, 'trial');
    assert.equal(tenant.subscription.effectiveStatus, 'trial');
    assert.equal(tenant.subscription.plan.code, 'starter');
    assert.ok(tenant.subscription.trialEndsAt);
    assert.deepEqual(tenant.counts, { branches: 1, users: 1, orders: 0 });

    assert.equal(owner.email, 'owner@bella-kitchen.test');
    assert.equal(owner.role, 'manager');
    assert.equal(owner.passwordHash, undefined);
    assert.equal(owner.branches.length, 1);

    assert.equal(branch.name, 'Downtown');
    assert.equal(branch.slug, 'downtown');
    assert.equal(branch.isActive, true);

    const ownerLogin = await login('owner@bella-kitchen.test', 'OwnerPass123!');
    assert.equal(ownerLogin.status, 200);
    assert.equal(ownerLogin.body.tenant.slug, 'bella-kitchen');
    assert.equal(ownerLogin.body.blocked, false);
    assert.equal(ownerLogin.body.subscription.status, 'trial');
    assert.equal(ownerLogin.body.subscription.effectiveStatus, 'trial');
    assert.equal(ownerLogin.body.subscription.plan.code, 'starter');
    assert.deepEqual(ownerLogin.body.entitlements.limits, { branches: 1, staff: 2, products: 2 });
    assert.deepEqual(ownerLogin.body.entitlements.features, {
      printing: false,
      reports: true,
      multiBranch: false,
      auditLogs: false,
    });
    assert.equal(ownerLogin.body.branches.length, 1);
    assert.equal(ownerLogin.body.branches[0].name, 'Downtown');

    const duplicateSlug = await postTenant(tenantBody({ slug: 'bella-kitchen' }));
    assert.equal(duplicateSlug.status, 409);
    assert.equal(duplicateSlug.body.error.code, 'SLUG_TAKEN');

    const badTimezone = await postTenant(tenantBody({ slug: 'tz-co', timezone: 'Mars/Olympus' }));
    assert.equal(badTimezone.status, 422);
    assert.equal(badTimezone.body.error.code, 'INVALID_TIMEZONE');

    const badPlan = await postTenant(tenantBody({ slug: 'gold-co', planCode: 'gold' }));
    assert.equal(badPlan.status, 422);
    assert.equal(badPlan.body.error.code, 'PLAN_NOT_FOUND');

    const badSlug = await postTenant(tenantBody({ slug: 'Bad Slug!' }));
    assert.equal(badSlug.status, 422);
    assert.equal(badSlug.body.error.code, 'VALIDATION_ERROR');

    const badTrialDays = await postTenant(tenantBody({ slug: 'trial-co', status: 'trial', trialDays: 0 }));
    assert.equal(badTrialDays.status, 422);
    assert.equal(badTrialDays.body.error.code, 'VALIDATION_ERROR');

    const missingEmail = await postTenant(tenantBody({ slug: 'no-email', adminEmail: '' }));
    assert.equal(missingEmail.status, 422);
    assert.equal(missingEmail.body.error.code, 'VALIDATION_ERROR');
  });

  it('lists, filters, inspects and edits restaurants', async () => {
    const bella = await createTenantViaAdmin(platformToken, { slug: 'bella-kitchen' });
    const cove = await createTenantViaAdmin(platformToken, {
      slug: 'cove',
      name: 'Cove Cafe',
      planCode: 'professional',
      branchName: 'Beachfront',
    });

    const list = await api.get('/admin/tenants', { token: platformToken });
    assert.equal(list.status, 200);
    assert.equal(list.body.total, 2);
    assert.equal(list.body.tenants.length, 2);
    assert.ok(list.body.tenants.every((t) => t.subscription && t.counts));

    const search = await api.get('/admin/tenants?search=bella', { token: platformToken });
    assert.equal(search.body.total, 1);
    assert.equal(search.body.tenants[0].slug, 'bella-kitchen');

    const caseInsensitive = await api.get('/admin/tenants?search=COVE', { token: platformToken });
    assert.equal(caseInsensitive.body.total, 1);

    const active = await api.get('/admin/tenants?status=active', { token: platformToken });
    assert.equal(active.body.total, 2);
    const suspended = await api.get('/admin/tenants?status=suspended', { token: platformToken });
    assert.equal(suspended.body.total, 0);

    const paged = await api.get('/admin/tenants?limit=1&page=1', { token: platformToken });
    assert.equal(paged.body.total, 2);
    assert.equal(paged.body.pages, 2);
    assert.equal(paged.body.tenants.length, 1);

    const detail = await api.get(`/admin/tenants/${bella.tenant.id}`, { token: platformToken });
    assert.equal(detail.status, 200);
    assert.equal(detail.body.tenant.slug, 'bella-kitchen');
    assert.equal(detail.body.subscription.plan.code, 'starter');
    assert.equal(detail.body.branches.length, 1);
    assert.equal(detail.body.staff.length, 1);
    assert.equal(detail.body.staff[0].email, 'owner@bella-kitchen.test');
    assert.deepEqual(detail.body.counts, { branches: 1, users: 1, products: 0, orders: 0, tables: 0 });

    const updated = await api.patch(
      `/admin/tenants/${bella.tenant.id}`,
      { name: 'Bella Bistro', taxRateBps: 750, brandColor: '#123456', currency: 'rwf' },
      { token: platformToken },
    );
    assert.equal(updated.status, 200);
    assert.equal(updated.body.tenant.name, 'Bella Bistro');
    assert.equal(updated.body.tenant.taxRateBps, 750);
    assert.equal(updated.body.tenant.brandColor, '#123456');
    assert.equal(updated.body.tenant.currency, 'RWF');

    const afterUpdate = await api.get(`/admin/tenants/${bella.tenant.id}`, { token: platformToken });
    assert.equal(afterUpdate.body.tenant.name, 'Bella Bistro');
    assert.equal(afterUpdate.body.tenant.taxRateBps, 750);

    const badTax = await api.patch(`/admin/tenants/${bella.tenant.id}`, { taxRateBps: 9999 }, { token: platformToken });
    assert.equal(badTax.status, 422);
    const badColor = await api.patch(`/admin/tenants/${bella.tenant.id}`, { brandColor: 'red' }, { token: platformToken });
    assert.equal(badColor.status, 422);
    const badTimezone = await api.patch(`/admin/tenants/${bella.tenant.id}`, { timezone: 'Nope/Nope' }, { token: platformToken });
    assert.equal(badTimezone.status, 422);
    assert.equal(badTimezone.body.error.code, 'INVALID_TIMEZONE');

    const badId = await api.get('/admin/tenants/not-an-id', { token: platformToken });
    assert.equal(badId.status, 400);
    assert.equal(badId.body.error.code, 'BAD_ID');
    const missingId = await api.get('/admin/tenants/64b000000000000000000000', { token: platformToken });
    assert.equal(missingId.status, 404);
    assert.equal(missingId.body.error.code, 'TENANT_NOT_FOUND');
    const missingPatch = await api.patch(
      '/admin/tenants/64b000000000000000000000',
      { name: 'Ghost' },
      { token: platformToken },
    );
    assert.equal(missingPatch.status, 404);
    assert.equal(missingPatch.body.error.code, 'TENANT_NOT_FOUND');

    const overview = await api.get('/admin/overview', { token: platformToken });
    assert.equal(overview.status, 200);
    assert.equal(overview.body.counts.tenants, 2);
    assert.equal(overview.body.counts.branches, 2);
    assert.equal(overview.body.counts.users, 2);
    assert.equal(overview.body.counts.activeSubscriptions, 2);
    assert.equal(overview.body.recentTenants.length, 2);
    assert.deepEqual(
      overview.body.planDistribution.sort((a, b) => a.plan.localeCompare(b.plan)),
      [
        { plan: 'Professional', count: 1 },
        { plan: 'Starter', count: 1 },
      ],
    );
    assert.ok(overview.body.recentAudit.length > 0);

    const ownerLogin = await login(cove.owner.email, cove.ownerPassword);
    assert.equal(ownerLogin.status, 200);
    const staffOnAdmin = await api.get('/admin/tenants', { token: ownerLogin.body.token });
    assert.equal(staffOnAdmin.status, 403);
    assert.equal(staffOnAdmin.body.error.code, 'FORBIDDEN');
  });

  it('suspending a restaurant blocks staff and QR ordering until reactivated', async () => {
    const bella = await createTenantViaAdmin(platformToken, { slug: 'bella-kitchen' });
    const ownerLogin = await login(bella.owner.email, bella.ownerPassword);
    assert.equal(ownerLogin.status, 200);
    const token = ownerLogin.body.token;
    const branchId = bella.branch.id;

    const table = await Table.create({
      tenant: bella.tenant.id,
      branch: bella.branch.id,
      name: 'T1',
      seats: 4,
    });

    assert.equal((await api.get('/orders', { token, branchId })).status, 200);
    assert.equal((await api.get(`/public/table/${table.qrCode}`)).status, 200);

    const suspended = await api.post(`/admin/tenants/${bella.tenant.id}/suspend`, {}, { token: platformToken });
    assert.equal(suspended.status, 200);
    assert.equal(suspended.body.tenant.status, 'suspended');
    assert.equal(suspended.body.tenant.subscription.status, 'suspended');

    const ordersBlocked = await api.get('/orders', { token, branchId });
    assert.equal(ordersBlocked.status, 403);
    assert.equal(ordersBlocked.body.error.code, 'SUBSCRIPTION_INACTIVE');

    const me = await api.get('/auth/me', { token });
    assert.equal(me.status, 200);
    assert.equal(me.body.blocked, true);
    assert.equal(me.body.blockedReason, 'Restaurant account is suspended');
    assert.equal(me.body.subscription.effectiveStatus, 'suspended');

    const qrBlocked = await api.get(`/public/table/${table.qrCode}`);
    assert.equal(qrBlocked.status, 403);
    assert.equal(qrBlocked.body.error.code, 'SUBSCRIPTION_INACTIVE');

    const relogin = await login(bella.owner.email, bella.ownerPassword);
    assert.equal(relogin.status, 200);
    assert.equal(relogin.body.blocked, true);

    const activated = await api.post(`/admin/tenants/${bella.tenant.id}/activate`, {}, { token: platformToken });
    assert.equal(activated.status, 200);
    assert.equal(activated.body.tenant.status, 'active');
    assert.equal(activated.body.tenant.subscription.status, 'active');

    assert.equal((await api.get('/orders', { token, branchId })).status, 200);
    assert.equal((await api.get(`/public/table/${table.qrCode}`)).status, 200);

    const detail = await api.get(`/admin/tenants/${bella.tenant.id}`, { token: platformToken });
    assert.equal(detail.body.subscription.status, 'active');
    assert.ok(detail.body.subscription.currentPeriodEnd);

    const missing = await api.post('/admin/tenants/64b000000000000000000000/suspend', {}, { token: platformToken });
    assert.equal(missing.status, 404);
    assert.equal(missing.body.error.code, 'TENANT_NOT_FOUND');
  });

  it('subscription changes gate features and expired trials become past due', async () => {
    const bella = await createTenantViaAdmin(platformToken, { slug: 'bella-kitchen' });
    const ownerLogin = await login(bella.owner.email, bella.ownerPassword);
    const token = ownerLogin.body.token;
    const branchId = bella.branch.id;
    const tenantId = bella.tenant.id;

    assert.equal((await api.get('/reports/dashboard', { token, branchId })).status, 200);
    const printJobs = await api.get('/print-jobs', { token, branchId });
    assert.equal(printJobs.status, 403);
    assert.equal(printJobs.body.error.code, 'PLAN_FEATURE');
    const auditStarter = await api.get('/settings/audit-logs', { token, branchId });
    assert.equal(auditStarter.status, 403);
    assert.equal(auditStarter.body.error.code, 'PLAN_FEATURE');
    const secondBranchStarter = await api.post('/branches', { name: 'Second' }, { token, branchId });
    assert.equal(secondBranchStarter.status, 403);
    assert.equal(secondBranchStarter.body.error.code, 'PLAN_LIMIT');

    const upgrade = await api.patch(
      `/admin/tenants/${tenantId}/subscription`,
      { planCode: 'professional' },
      { token: platformToken },
    );
    assert.equal(upgrade.status, 200);
    assert.equal(upgrade.body.subscription.plan.code, 'professional');

    const meUpgraded = await api.get('/auth/me', { token });
    assert.equal(meUpgraded.body.entitlements.features.printing, true);
    assert.equal(meUpgraded.body.entitlements.features.auditLogs, true);
    assert.equal(meUpgraded.body.entitlements.limits.staff, 25);
    assert.equal(meUpgraded.body.subscription.plan.code, 'professional');

    assert.equal((await api.get('/print-jobs', { token, branchId })).status, 200);
    const auditPro = await api.get('/settings/audit-logs', { token, branchId });
    assert.equal(auditPro.status, 200);
    assert.ok(auditPro.body.logs.length >= 1);
    assert.equal(typeof auditPro.body.logs[0].action, 'string');
    const secondBranchPro = await api.post('/branches', { name: 'Second' }, { token, branchId });
    assert.equal(secondBranchPro.status, 201);
    assert.equal(secondBranchPro.body.branch.slug, 'second');

    const pastDue = await api.patch(`/admin/tenants/${tenantId}/subscription`, { status: 'past_due' }, { token: platformToken });
    assert.equal(pastDue.status, 200);
    const blockedPastDue = await api.get('/orders', { token, branchId });
    assert.equal(blockedPastDue.status, 403);
    assert.equal(blockedPastDue.body.error.code, 'SUBSCRIPTION_INACTIVE');

    await api.patch(`/admin/tenants/${tenantId}/subscription`, { status: 'active' }, { token: platformToken });
    assert.equal((await api.get('/orders', { token, branchId })).status, 200);

    const expiredIso = new Date(Date.now() - 86400000).toISOString();
    const futureIso = new Date(Date.now() + 7 * 86400000).toISOString();
    await api.patch(
      `/admin/tenants/${tenantId}/subscription`,
      { status: 'trial', trialEndsAt: expiredIso },
      { token: platformToken },
    );
    const meExpired = await api.get('/auth/me', { token });
    assert.equal(meExpired.body.subscription.status, 'trial');
    assert.equal(meExpired.body.subscription.effectiveStatus, 'past_due');
    assert.equal(meExpired.body.blocked, true);
    assert.equal((await api.get('/orders', { token, branchId })).status, 403);

    await api.patch(
      `/admin/tenants/${tenantId}/subscription`,
      { status: 'trial', trialEndsAt: futureIso },
      { token: platformToken },
    );
    const meTrial = await api.get('/auth/me', { token });
    assert.equal(meTrial.body.subscription.effectiveStatus, 'trial');
    assert.equal(meTrial.body.blocked, false);
    assert.equal((await api.get('/orders', { token, branchId })).status, 200);

    await api.patch(`/admin/tenants/${tenantId}/subscription`, { status: 'cancelled' }, { token: platformToken });
    assert.equal((await api.get('/orders', { token, branchId })).status, 403);

    const restored = await api.patch(
      `/admin/tenants/${tenantId}/subscription`,
      { status: 'active', trialEndsAt: null },
      { token: platformToken },
    );
    assert.equal(restored.status, 200);
    assert.equal(restored.body.subscription.trialEndsAt, null);
    assert.equal((await api.get('/orders', { token, branchId })).status, 200);

    const unknownPlan = await api.patch(
      `/admin/tenants/${tenantId}/subscription`,
      { planCode: 'does-not-exist' },
      { token: platformToken },
    );
    assert.equal(unknownPlan.status, 422);
    assert.equal(unknownPlan.body.error.code, 'PLAN_NOT_FOUND');

    const badStatus = await api.patch(`/admin/tenants/${tenantId}/subscription`, { status: 'weird' }, { token: platformToken });
    assert.equal(badStatus.status, 422);
    const badDate = await api.patch(
      `/admin/tenants/${tenantId}/subscription`,
      { trialEndsAt: 'not-a-date' },
      { token: platformToken },
    );
    assert.equal(badDate.status, 422);
    const missingTenant = await api.patch(
      '/admin/tenants/64b000000000000000000000/subscription',
      { status: 'active' },
      { token: platformToken },
    );
    assert.equal(missingTenant.status, 404);
  });

  it('enforces plan limits for products and staff seats', async () => {
    const cove = await createTenantViaAdmin(platformToken, { slug: 'cove', name: 'Cove Cafe' });
    const ownerLogin = await login(cove.owner.email, cove.ownerPassword);
    const token = ownerLogin.body.token;
    const branchId = cove.branch.id;

    const category = await api.post('/categories', { name: 'Food' }, { token, branchId });
    assert.equal(category.status, 201);
    const categoryId = category.body.category.id;

    const p1 = await api.post('/products', { name: 'P1', categoryId, priceMinor: 100 }, { token, branchId });
    assert.equal(p1.status, 201);
    const p2 = await api.post('/products', { name: 'P2', categoryId, priceMinor: 200 }, { token, branchId });
    assert.equal(p2.status, 201);
    const p3 = await api.post('/products', { name: 'P3', categoryId, priceMinor: 300 }, { token, branchId });
    assert.equal(p3.status, 403);
    assert.equal(p3.body.error.code, 'PLAN_LIMIT');
    assert.equal(p3.body.error.details.limit, 2);

    const disableP2 = await api.patch(`/products/${p2.body.product.id}`, { isActive: false }, { token, branchId });
    assert.equal(disableP2.status, 200);
    const p3Again = await api.post('/products', { name: 'P3', categoryId, priceMinor: 300 }, { token, branchId });
    assert.equal(p3Again.status, 403);
    assert.equal(p3Again.body.error.code, 'PLAN_LIMIT');

    const invite1 = await api.post(
      '/staff/invitations',
      { name: 'Waiter One', email: 'waiter1@cove.test', role: 'waiter', branches: [branchId] },
      { token },
    );
    assert.equal(invite1.status, 201);
    const invite2 = await api.post(
      '/staff/invitations',
      { name: 'Kitchen Two', email: 'kitchen2@cove.test', role: 'kitchen', branches: [branchId] },
      { token },
    );
    assert.equal(invite2.status, 403);
    assert.equal(invite2.body.error.code, 'PLAN_LIMIT');
    assert.equal(invite2.body.error.details.limit, 2);

    const accepted = await api.post('/auth/invitations/accept', {
      token: invite1.body.token,
      name: 'Waiter One',
      password: 'StaffPass123!',
    });
    assert.equal(accepted.status, 201);
    assert.equal(accepted.body.user.role, 'waiter');

    const invite3 = await api.post(
      '/staff/invitations',
      { name: 'Kitchen Two', email: 'kitchen2@cove.test', role: 'kitchen', branches: [branchId] },
      { token },
    );
    assert.equal(invite3.status, 403);
    assert.equal(invite3.body.error.code, 'PLAN_LIMIT');

    const selfDisable = await api.patch(`/staff/${cove.owner.id}`, { isActive: false }, { token });
    assert.equal(selfDisable.status, 409);
    assert.equal(selfDisable.body.error.code, 'CANNOT_MODIFY_SELF');

    const disableWaiter = await api.patch(`/staff/${accepted.body.user.id}`, { isActive: false }, { token });
    assert.equal(disableWaiter.status, 200);
    assert.equal(disableWaiter.body.staff.isActive, false);

    const invite4 = await api.post(
      '/staff/invitations',
      { name: 'Kitchen Two', email: 'kitchen2@cove.test', role: 'kitchen', branches: [branchId] },
      { token },
    );
    assert.equal(invite4.status, 201);
  });

  it('gates multi-branch and reports features for plans without them', async () => {
    const plan = await api.post(
      '/admin/plans',
      {
        name: 'Solo',
        code: 'solo',
        priceMinor: 900,
        currency: 'USD',
        limits: { branches: 3, staff: 10, products: 10 },
        features: { printing: false, reports: false, multiBranch: false, auditLogs: false },
        isActive: true,
        sortOrder: 0,
      },
      { token: platformToken },
    );
    assert.equal(plan.status, 201);

    const solo = await createTenantViaAdmin(platformToken, {
      slug: 'solo-co',
      name: 'Solo Diner',
      planCode: 'solo',
    });
    const ownerLogin = await login(solo.owner.email, solo.ownerPassword);
    const token = ownerLogin.body.token;
    const branchId = solo.branch.id;

    const secondBranch = await api.post('/branches', { name: 'Second' }, { token, branchId });
    assert.equal(secondBranch.status, 403);
    assert.equal(secondBranch.body.error.code, 'PLAN_FEATURE');

    const reports = await api.get('/reports/dashboard', { token, branchId });
    assert.equal(reports.status, 403);
    assert.equal(reports.body.error.code, 'PLAN_FEATURE');

    const audit = await api.get('/settings/audit-logs', { token, branchId });
    assert.equal(audit.status, 403);
    assert.equal(audit.body.error.code, 'PLAN_FEATURE');

    const jobs = await api.get('/print-jobs', { token, branchId });
    assert.equal(jobs.status, 403);
    assert.equal(jobs.body.error.code, 'PLAN_FEATURE');
  });

  it('manages plans with duplicate and in-use protection', async () => {
    const initial = await api.get('/admin/plans', { token: platformToken });
    assert.equal(initial.status, 200);
    assert.equal(initial.body.plans.length, 2);
    assert.ok(initial.body.plans.every((p) => p.tenants === 0));
    assert.deepEqual(
      initial.body.plans.map((p) => p.code),
      ['starter', 'professional'],
    );

    const growth = await api.post(
      '/admin/plans',
      {
        name: 'Growth',
        code: 'growth',
        description: 'Growing teams',
        priceMinor: 2900,
        currency: 'USD',
        limits: { branches: 2, staff: 10, products: 100 },
        features: { printing: true },
        isActive: true,
        sortOrder: 5,
      },
      { token: platformToken },
    );
    assert.equal(growth.status, 201);
    assert.equal(growth.body.plan.code, 'growth');
    assert.equal(growth.body.plan.priceMinor, 2900);
    assert.deepEqual(growth.body.plan.limits, { branches: 2, staff: 10, products: 100 });
    assert.deepEqual(growth.body.plan.features, {
      printing: true,
      reports: false,
      multiBranch: false,
      auditLogs: false,
    });
    const growthId = growth.body.plan.id;

    const duplicate = await api.post(
      '/admin/plans',
      {
        name: 'Growth Again',
        code: 'growth',
        limits: { branches: 1, staff: 1, products: 1 },
        features: {},
      },
      { token: platformToken },
    );
    assert.equal(duplicate.status, 409);
    assert.equal(duplicate.body.error.code, 'PLAN_EXISTS');

    const badLimits = await api.post(
      '/admin/plans',
      {
        name: 'Bad',
        code: 'bad-limits',
        limits: { branches: 0, staff: 1, products: 1 },
        features: {},
      },
      { token: platformToken },
    );
    assert.equal(badLimits.status, 422);
    const badPrice = await api.post(
      '/admin/plans',
      {
        name: 'Bad Price',
        code: 'bad-price',
        priceMinor: -1,
        limits: { branches: 1, staff: 1, products: 1 },
        features: {},
      },
      { token: platformToken },
    );
    assert.equal(badPrice.status, 422);
    const badCode = await api.post(
      '/admin/plans',
      {
        name: 'Bad Code',
        code: 'Bad Code',
        limits: { branches: 1, staff: 1, products: 1 },
        features: {},
      },
      { token: platformToken },
    );
    assert.equal(badCode.status, 422);

    const pricePatch = await api.patch(`/admin/plans/${growthId}`, { priceMinor: 3900 }, { token: platformToken });
    assert.equal(pricePatch.status, 200);
    assert.equal(pricePatch.body.plan.priceMinor, 3900);
    assert.deepEqual(pricePatch.body.plan.limits, { branches: 2, staff: 10, products: 100 });

    const fullPatch = await api.patch(
      `/admin/plans/${growthId}`,
      {
        limits: { branches: 3, staff: 12, products: 150 },
        features: { printing: true, reports: true, multiBranch: true, auditLogs: false },
        description: 'Updated growth plan',
      },
      { token: platformToken },
    );
    assert.equal(fullPatch.status, 200);
    assert.deepEqual(fullPatch.body.plan.limits, { branches: 3, staff: 12, products: 150 });
    assert.deepEqual(fullPatch.body.plan.features, {
      printing: true,
      reports: true,
      multiBranch: true,
      auditLogs: false,
    });

    const codeConflict = await api.patch(`/admin/plans/${growthId}`, { code: 'starter' }, { token: platformToken });
    assert.equal(codeConflict.status, 409);
    assert.equal(codeConflict.body.error.code, 'PLAN_EXISTS');

    const missingPlan = await api.patch('/admin/plans/64b000000000000000000000', { name: 'Ghost' }, { token: platformToken });
    assert.equal(missingPlan.status, 404);
    assert.equal(missingPlan.body.error.code, 'PLAN_NOT_FOUND');

    const deleted = await api.del(`/admin/plans/${growthId}`, { token: platformToken });
    assert.equal(deleted.status, 200);
    assert.equal(deleted.body.ok, true);

    const afterDelete = await api.get('/admin/plans', { token: platformToken });
    assert.equal(afterDelete.body.plans.length, 2);

    await createTenantViaAdmin(platformToken, { slug: 'pro-co', name: 'Pro Co', planCode: 'professional' });
    const afterTenant = await api.get('/admin/plans', { token: platformToken });
    const pro = afterTenant.body.plans.find((p) => p.code === 'professional');
    assert.equal(pro.tenants, 1);

    const deleteInUse = await api.del(`/admin/plans/${pro.id}`, { token: platformToken });
    assert.equal(deleteInUse.status, 409);
    assert.equal(deleteInUse.body.error.code, 'PLAN_IN_USE');

    const deleteMissing = await api.del('/admin/plans/64b000000000000000000000', { token: platformToken });
    assert.equal(deleteMissing.status, 404);
    assert.equal(deleteMissing.body.error.code, 'PLAN_NOT_FOUND');
  });

  it('manages branches and users across restaurants with safety rails', async () => {
    const bella = await createTenantViaAdmin(platformToken, { slug: 'bella-kitchen' });
    const tenantId = bella.tenant.id;
    const branchId = bella.branch.id;
    const ownerId = bella.owner.id;

    const branches = await api.get('/admin/branches', { token: platformToken });
    assert.equal(branches.status, 200);
    assert.equal(branches.body.total, 1);
    assert.equal(branches.body.branches[0].name, 'Downtown');
    assert.equal(branches.body.branches[0].tenantName, 'Bella Kitchen');
    assert.equal(branches.body.branches[0].tenantSlug, 'bella-kitchen');

    const branchSearch = await api.get('/admin/branches?search=downtown', { token: platformToken });
    assert.equal(branchSearch.body.total, 1);
    const branchSearchNone = await api.get('/admin/branches?search=nomatch', { token: platformToken });
    assert.equal(branchSearchNone.body.total, 0);
    const byTenant = await api.get(`/admin/branches?tenantId=${tenantId}`, { token: platformToken });
    assert.equal(byTenant.body.total, 1);

    const renameBranch = await api.patch(`/admin/branches/${branchId}`, { name: 'Downtown HQ' }, { token: platformToken });
    assert.equal(renameBranch.status, 200);
    assert.equal(renameBranch.body.branch.name, 'Downtown HQ');
    assert.equal(renameBranch.body.branch.slug, 'downtown');

    const lastBranch = await api.patch(`/admin/branches/${branchId}`, { isActive: false }, { token: platformToken });
    assert.equal(lastBranch.status, 409);
    assert.equal(lastBranch.body.error.code, 'LAST_BRANCH');

    const uptown = await Branch.create({ tenant: tenantId, name: 'Uptown', slug: 'uptown' });
    const disableFirst = await api.patch(`/admin/branches/${branchId}`, { isActive: false }, { token: platformToken });
    assert.equal(disableFirst.status, 200);
    assert.equal(disableFirst.body.branch.isActive, false);
    const disableLast = await api.patch(`/admin/branches/${uptown._id}`, { isActive: false }, { token: platformToken });
    assert.equal(disableLast.status, 409);
    assert.equal(disableLast.body.error.code, 'LAST_BRANCH');

    const missingBranch = await api.patch('/admin/branches/64b000000000000000000000', { name: 'X' }, { token: platformToken });
    assert.equal(missingBranch.status, 404);
    assert.equal(missingBranch.body.error.code, 'BRANCH_NOT_FOUND');

    const users = await api.get('/admin/users', { token: platformToken });
    assert.equal(users.status, 200);
    assert.equal(users.body.total, 1);
    assert.equal(users.body.users[0].email, 'owner@bella-kitchen.test');
    assert.equal(users.body.users[0].tenantName, 'Bella Kitchen');
    assert.equal(users.body.users[0].tenantSlug, 'bella-kitchen');
    assert.equal(users.body.users[0].role, 'manager');
    assert.equal(users.body.users[0].passwordHash, undefined);

    const managersOnly = await api.get('/admin/users?role=manager', { token: platformToken });
    assert.equal(managersOnly.body.total, 1);
    const waitersOnly = await api.get('/admin/users?role=waiter', { token: platformToken });
    assert.equal(waitersOnly.body.total, 0);
    const userSearch = await api.get('/admin/users?search=owner', { token: platformToken });
    assert.equal(userSearch.body.total, 1);
    const usersByTenant = await api.get(`/admin/users?tenantId=${tenantId}`, { token: platformToken });
    assert.equal(usersByTenant.body.total, 1);

    const lastManager = await api.patch(`/admin/users/${ownerId}`, { isActive: false }, { token: platformToken });
    assert.equal(lastManager.status, 409);
    assert.equal(lastManager.body.error.code, 'LAST_MANAGER');

    const renamed = await api.patch(`/admin/users/${ownerId}`, { name: 'Renamed Owner' }, { token: platformToken });
    assert.equal(renamed.status, 200);
    assert.equal(renamed.body.user.name, 'Renamed Owner');

    await User.create({
      tenant: tenantId,
      name: 'Second Manager',
      email: 'manager2@bella-kitchen.test',
      passwordHash: await hashPassword(),
      role: 'manager',
      branches: [branchId],
    });
    const disableOwner = await api.patch(`/admin/users/${ownerId}`, { isActive: false }, { token: platformToken });
    assert.equal(disableOwner.status, 200);
    assert.equal(disableOwner.body.user.isActive, false);

    const missingUser = await api.patch('/admin/users/64b000000000000000000000', { name: 'Ghost' }, { token: platformToken });
    assert.equal(missingUser.status, 404);
    assert.equal(missingUser.body.error.code, 'USER_NOT_FOUND');

    const platformAdmin = await User.findOne({ role: 'platform_admin' });
    const touchPlatformAdmin = await api.patch(`/admin/users/${platformAdmin._id}`, { isActive: false }, { token: platformToken });
    assert.equal(touchPlatformAdmin.status, 404);
    assert.equal(touchPlatformAdmin.body.error.code, 'USER_NOT_FOUND');

    const badUserId = await api.patch('/admin/users/not-an-id', { name: 'X' }, { token: platformToken });
    assert.equal(badUserId.status, 400);
    assert.equal(badUserId.body.error.code, 'BAD_ID');
  });

  it('records and filters platform audit logs', async () => {
    const bella = await createTenantViaAdmin(platformToken, { slug: 'bella-kitchen', name: 'Bella Kitchen' });
    await api.post(`/admin/tenants/${bella.tenant.id}/suspend`, {}, { token: platformToken });

    const growth = await api.post(
      '/admin/plans',
      {
        name: 'Temp Plan',
        code: 'temp-plan',
        limits: { branches: 1, staff: 1, products: 1 },
        features: {},
      },
      { token: platformToken },
    );
    assert.equal(growth.status, 201);
    const deleted = await api.del(`/admin/plans/${growth.body.plan.id}`, { token: platformToken });
    assert.equal(deleted.status, 200);

    const all = await api.get('/admin/audit-logs', { token: platformToken });
    assert.equal(all.status, 200);
    assert.ok(all.body.total >= 5);
    assert.ok(all.body.logs.every((log) => typeof log.action === 'string'));
    assert.ok(all.body.logs.some((log) => log.action === 'auth.platform_login'));
    const created = all.body.logs.find((log) => log.action === 'tenant.created');
    assert.ok(created);
    assert.equal(created.tenantName, 'Bella Kitchen');
    assert.equal(created.actorEmail, 'admin@platform.test');
    assert.equal(created.actorRole, 'platform_admin');
    assert.equal(String(created.tenant), bella.tenant.id);

    const tenantLogs = await api.get('/admin/audit-logs?action=tenant.', { token: platformToken });
    assert.equal(tenantLogs.status, 200);
    assert.ok(tenantLogs.body.logs.length >= 2);
    assert.ok(tenantLogs.body.logs.every((log) => log.action.startsWith('tenant.')));
    assert.ok(tenantLogs.body.logs.some((log) => log.action === 'tenant.created'));
    assert.ok(tenantLogs.body.logs.some((log) => log.action === 'tenant.suspended'));
    assert.ok(!tenantLogs.body.logs.some((log) => log.action === 'plan.deleted'));

    const planLogs = await api.get('/admin/audit-logs?action=plan.', { token: platformToken });
    assert.ok(planLogs.body.logs.some((log) => log.action === 'plan.created'));
    assert.ok(planLogs.body.logs.some((log) => log.action === 'plan.deleted'));

    const byTenant = await api.get(`/admin/audit-logs?tenantId=${bella.tenant.id}`, { token: platformToken });
    assert.ok(byTenant.body.total >= 2);
    assert.ok(byTenant.body.logs.every((log) => String(log.tenant) === bella.tenant.id));
    assert.ok(byTenant.body.logs.some((log) => log.action === 'tenant.suspended'));
    assert.ok(!byTenant.body.logs.some((log) => log.action === 'plan.deleted'));

    const combined = await api.get(`/admin/audit-logs?tenantId=${bella.tenant.id}&action=tenant.created`, {
      token: platformToken,
    });
    assert.equal(combined.body.total, 1);

    const invalidTenant = await api.get('/admin/audit-logs?tenantId=xyz', { token: platformToken });
    assert.equal(invalidTenant.status, 422);
    assert.equal(invalidTenant.body.error.code, 'VALIDATION_ERROR');

    const paged = await api.get('/admin/audit-logs?limit=2&page=1', { token: platformToken });
    assert.equal(paged.body.logs.length, 2);
    assert.ok(paged.body.pages >= 2);
  });
});
