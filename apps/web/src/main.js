import './styles/app.css';
import { store } from './lib/store.js';
import { defineRoutes, startRouter } from './lib/router.js';
import { homeForRole } from './lib/format.js';

import loginPage from './pages/auth/login.js';
import invitePage from './pages/auth/invite.js';
import menuPage from './pages/customer/menu.js';
import trackPage from './pages/customer/track.js';
import waiterFloorPage from './pages/waiter/floor.js';
import kitchenDisplayPage from './pages/kitchen/display.js';
import cashierPosPage from './pages/cashier/pos.js';

import managerOverviewPage from './pages/manager/overview.js';
import managerOrdersPage from './pages/manager/orders.js';
import managerPaymentsPage from './pages/manager/payments.js';
import managerReportsPage from './pages/manager/reports.js';
import managerPrintingPage from './pages/manager/printing.js';
import managerMenuPage from './pages/manager/menu.js';
import managerTablesPage from './pages/manager/tables.js';
import managerStaffPage from './pages/manager/staff.js';
import managerBranchesPage from './pages/manager/branches.js';
import managerSettingsPage from './pages/manager/settings.js';
import managerAuditPage from './pages/manager/audit.js';

import adminOverviewPage from './pages/admin/overview.js';
import adminTenantsPage from './pages/admin/tenants.js';
import adminBranchesPage from './pages/admin/branches.js';
import adminUsersPage from './pages/admin/users.js';
import adminPlansPage from './pages/admin/plans.js';
import adminAuditPage from './pages/admin/audit.js';

const MANAGER_SECTIONS = {
  orders: { title: 'Orders', page: managerOrdersPage },
  payments: { title: 'Payments & cash', page: managerPaymentsPage },
  reports: { title: 'Reports', page: managerReportsPage },
  printing: { title: 'Printing', page: managerPrintingPage },
  menu: { title: 'Menu', page: managerMenuPage },
  tables: { title: 'Tables & QR', page: managerTablesPage },
  staff: { title: 'Staff', page: managerStaffPage },
  branches: { title: 'Branches', page: managerBranchesPage },
  settings: { title: 'Settings', page: managerSettingsPage },
  audit: { title: 'Audit logs', page: managerAuditPage },
};

const ADMIN_SECTIONS = {
  tenants: { title: 'Restaurants', page: adminTenantsPage },
  branches: { title: 'Branches', page: adminBranchesPage },
  users: { title: 'Users', page: adminUsersPage },
  plans: { title: 'Plans & billing', page: adminPlansPage },
  audit: { title: 'Audit logs', page: adminAuditPage },
};

function managerSectionPage(ctx) {
  const entry = MANAGER_SECTIONS[ctx.params.section];
  if (!entry) {
    ctx.navigate('/manager', { replace: true });
    return undefined;
  }
  document.title = `${entry.title} · RESTROFLOW`;
  return entry.page(ctx);
}

function adminSectionPage(ctx) {
  const entry = ADMIN_SECTIONS[ctx.params.section];
  if (!entry) {
    ctx.navigate('/admin', { replace: true });
    return undefined;
  }
  document.title = `${entry.title} · RESTROFLOW`;
  return entry.page(ctx);
}

store.init();

defineRoutes([
  {
    path: '/',
    redirect: () => (store.isAuthenticated() ? homeForRole(store.user.role) : '/login'),
  },
  {
    path: '/login',
    layout: 'blank',
    guestOnly: true,
    title: 'Sign in',
    page: loginPage,
  },
  {
    path: '/invite/:token',
    layout: 'blank',
    auth: false,
    title: 'Accept invitation',
    page: invitePage,
  },
  {
    path: '/m/:qrCode',
    layout: 'blank',
    auth: false,
    title: 'Menu',
    page: menuPage,
  },
  {
    path: '/track/:publicToken',
    layout: 'blank',
    auth: false,
    title: 'Order status',
    page: trackPage,
  },
  {
    path: '/waiter',
    layout: 'app',
    roles: ['waiter', 'manager'],
    title: 'Floor & orders',
    page: waiterFloorPage,
  },
  {
    path: '/kitchen',
    layout: 'app',
    roles: ['kitchen', 'manager'],
    title: 'Kitchen display',
    page: kitchenDisplayPage,
  },
  {
    path: '/cashier',
    layout: 'app',
    roles: ['cashier', 'manager'],
    title: 'POS & cash',
    page: cashierPosPage,
  },
  {
    path: '/manager',
    layout: 'app',
    roles: ['manager'],
    title: 'Overview',
    page: managerOverviewPage,
  },
  {
    path: '/manager/:section',
    layout: 'app',
    roles: ['manager'],
    title: 'Manager',
    page: managerSectionPage,
  },
  {
    path: '/admin',
    layout: 'platform',
    roles: ['platform_admin'],
    title: 'Platform overview',
    page: adminOverviewPage,
  },
  {
    path: '/admin/:section',
    layout: 'platform',
    roles: ['platform_admin'],
    title: 'Platform Console',
    page: adminSectionPage,
  },
]);

startRouter();
