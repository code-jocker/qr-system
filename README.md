# RESTROFLOW

Multi-tenant restaurant QR ordering & management SaaS. Guests scan a table QR code, order from the live menu, and track their order. Staff run the floor, kitchen display, cashier POS, printing and reports; restaurant owners manage their menu, tables, staff and branches; platform admins manage every restaurant, plan and subscription from a separate console.

Built as an npm workspaces monorepo:

| Workspace | Path | Stack |
| --- | --- | --- |
| API | `apps/api` | Node.js, Express, MongoDB (Mongoose), Socket.IO, JWT, bcrypt, Zod |
| Web app | `apps/web` | Vite, Tailwind CSS, Vanilla JS (history router), Socket.IO client, Lucide icons |
| Print agent | `apps/print-agent` | Node.js polling agent that prints tickets through the OS print command |
| Shared | `packages/shared` | Shared constants/helpers used by API and web |

There is **no Docker dependency**. The database is MongoDB Atlas (managed), which you can inspect with MongoDB Compass.

---

## 1. Prerequisites

- Node.js **20 or newer** (tested on Node 24) and npm.
- A free **MongoDB Atlas** account (or any MongoDB connection string).
- **MongoDB Compass** (optional, to view data).
- Windows PowerShell or any terminal.

---

## 2. Create the MongoDB Atlas database

1. Sign in at <https://cloud.mongodb.com> and create a free (M0) cluster.
2. **Database Access** → add a database user with *Read and write to any database* (remember username/password).
3. **Network Access** → add your current IP address. For a quick start while testing, you can allow `0.0.0.0/0` (not recommended for production).
4. **Database** → **Connect** → **Drivers** → copy the connection string. It looks like:

   ```
   mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/?retryWrites=true&w=majority
   ```

5. Insert a database name before the query string, e.g. `...mongodb.net/restroflow?retryWrites=true&w=majority`.
   The app creates collections and indexes automatically — you do not need to create anything by hand.
6. To browse the data with **Compass**, open Compass → *New Connection* → paste the same connection string → Connect.

---

## 3. Configure the environment

From the repository root (`qr code system`):

```powershell
Copy-Item .env.example .env
node -e "console.log(require('crypto').randomBytes(48).toString('hex'))"
```

Edit `.env`:

```ini
NODE_ENV=development
PORT=4000
MONGODB_URI=mongodb+srv://USER:PASSWORD@cluster0.xxxxx.mongodb.net/restroflow?retryWrites=true&w=majority
JWT_SECRET=<paste the generated 96-character secret>
JWT_EXPIRES_IN=12h
WEB_ORIGIN=http://localhost:5173
PUBLIC_WEB_ORIGIN=http://localhost:5173
```

Notes:

- `.env` is git-ignored. Never commit it or share its secrets.
- `PUBLIC_WEB_ORIGIN` is written into table QR codes. In production set it to your public HTTPS domain (for example `https://order.yourdomain.com`).
- `TEST_MONGODB_URI` is optional. When empty, the API tests derive a separate database named `<your-db>_test` (e.g. `restroflow_test`) and never touch your development data.

---

## 4. Install, seed and run

```powershell
npm install
npm run seed      # creates plans, platform admin, and demo restaurant with sample data
npm run dev       # starts API on http://localhost:4000 and web on http://localhost:5173
```

The seed script is idempotent and production-safe:

- It always upserts the three plans (`starter`, `professional`, `enterprise`).
- It creates the platform admin from `PLATFORM_ADMIN_EMAIL` / `PLATFORM_ADMIN_PASSWORD` (defaults `admin@restroflow.local` / `ChangeMe123!`).
- **When `NODE_ENV=production` it stops there** — no demo restaurant, staff or sample orders are seeded.
- In development it creates the `demo-bistro` restaurant (branches `Main Branch` and `Riverside`), menu items with generated artwork, tables `T1`–`T6` and `R1`–`R4`, sample order history, and these logins (password is `DEMO_PASSWORD`, default `ChangeMe123!`):

  | Role | Email |
  | --- | --- |
  | Manager | `manager@restroflow.local` |
  | Waiter | `waiter@restroflow.local` |
  | Kitchen | `kitchen@restroflow.local` |
  | Cashier | `cashier@restroflow.local` |
  | Platform admin | `admin@restroflow.local` |

  Change `DEMO_PASSWORD`, `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` in `.env` **before** running the seed for the first time.

`npm run seed` prints the table QR links (for example `http://localhost:5173/m/<qrCode>`).

---

## 5. Using the app

| URL | Purpose |
| --- | --- |
| `/login` | Staff sign in (Manager, Waiter, Kitchen, Cashier). Switch the segmented control to **Platform admin** for the platform console. |
| `/invite/:token` | Staff accept an invitation link created by a manager. |
| `/m/:qrCode` | Public menu for a table (guest QR ordering, no account needed). |
| `/track/:publicToken` | Public live order status page for a guest. |
| `/waiter` | Floor & orders: create walk-in orders, serve, request bill, cancel. |
| `/kitchen` | Kitchen display: items grouped by order, per-station progress (`preparing` / `ready`). |
| `/cashier` | POS: open/close cash session, take cash payments (full or partial), print receipts. |
| `/manager` | Manager overview, plus sections `orders`, `payments`, `reports`, `printing`, `menu`, `tables`, `staff`, `branches`, `settings`, `audit`. |
| `/admin` | Platform console: `tenants`, `branches`, `users`, `plans`, `audit`. |

### End-to-end walkthrough (development)

1. Sign in as **manager** → **Tables & QR** → open a table's QR → scan the link shown in the modal (`/m/<qrCode>`).
2. On the guest menu, add items to the cart and place the order. You are redirected to the live tracking page.
3. Open `/kitchen` in another window (kitchen user) — the new order appears; mark items *preparing* then *ready*.
4. As **waiter** (`/waiter`), mark the order *served*, or request the bill if the guest asks.
5. As **cashier** (`/cashier`), open a cash session with an opening float, take a full or partial cash payment, print the receipt, then close the session counting the drawer. The session shows expected vs counted cash and any difference.
6. As **manager** → **Reports** for sales, product, category, payment and branch breakdowns; **Audit logs** for the activity trail.
7. To test the platform console: sign out, sign in as **Platform admin**, create/edit restaurants and plans, change a restaurant's plan or subscription status, and suspend/reactivate a restaurant. Suspended or expired accounts are blocked from staff endpoints and QR ordering immediately.

### Testing QR ordering from a phone on the same Wi-Fi

`localhost` on the QR code only works on the PC. For a phone test:

1. Find the PC's LAN IP (`ipconfig`).
2. Set `PUBLIC_WEB_ORIGIN=http://<PC-LAN-IP>:5173` in `.env` and restart the API.
3. Run the web dev server exposed on the LAN: `npm run dev:web -- --host`.
4. Re-open a table QR in the manager UI to get the updated link.

The web dev server proxies `/api` and `/socket.io` to the API, so no CORS changes are needed.

---

## 6. Printing

Printing is a **plan feature** (`printing`) and is also controlled by the manager's **Settings → Printing enabled** switch.

1. As manager → **Printing**: add printers (name, station `kitchen` / `bar` / `dessert` / `other` / `receipt` / `qr`, optional system printer name) and create a **print agent**. The agent token (`rfpa_...`) is shown **once** — copy it.
2. Configure the print agent in `.env` (or `apps/print-agent/.env`):

   ```ini
   PRINT_API_URL=http://localhost:4000
   PRINT_TOKEN=rfpa_...
   PRINT_AGENT_ID=agent-main-pc
   PRINT_STATIONS=kitchen,bar,dessert,other,receipt,qr
   PRINT_COMMAND=simulate
   PRINT_ARGS_JSON=["{file}"]
   PRINT_SHELL=false
   ```

   `PRINT_COMMAND=simulate` only logs the ticket content to the console (useful for testing). To print on a real Windows printer:

   ```ini
   PRINT_COMMAND=powershell
   PRINT_ARGS_JSON=["-NoProfile","-Command","Get-Content -Raw -Encoding UTF8 '{file}' | Out-Printer -Name 'Kitchen Printer'"]
   PRINT_SHELL=true
   ```

   On Linux/macOS use `PRINT_COMMAND=lp` and `PRINT_ARGS_JSON=["-d","Kitchen_Printer","{file}"]`. `{type}` and `{station}` placeholders are also available in `PRINT_ARGS_JSON` if your script needs them.
3. Start the agent: `npm run dev:print-agent` (or `npm run start -w @restroflow/print-agent`).
4. New orders queue one kitchen ticket per station; cash payments queue a payment receipt and a final receipt when the order is fully paid; **Tables & QR → Print QR sheets** queues a `qr_codes` job. Jobs appear in **Printing** with statuses `queued`, `printing`, `printed`, `failed`, `cancelled`; failed jobs can be retried and queued jobs cancelled.

Revoking an agent token in the manager UI immediately blocks that agent.

---

## 7. Tests and checks

```powershell
npm run check     # syntax check of every source file (API, web, print agent, shared, scripts)
npm run build     # production build of the web app (Vite)
npm test          # API integration tests (node:test)
```

The API test suite lives in `apps/api/test/` and runs against a real MongoDB database:

- `auth.test.js` — login, disabled accounts, multi-tenant email disambiguation, `/auth/me`, role guards, staff invitations, branch resolution/access, platform console isolation.
- `orders.test.js` — public menu scoping, server-side pricing and tax rounding, order settings, subscription gating, public order tracking, waiter/kitchen flow, item/order cancellation rules, branch-scoped listing and pagination, tenant isolation.
- `payments.test.js` — cash-only payment validation, partial payments and overpayment protection, cash sessions (open/current/close/history), paid-order protections, bill requests, branch scoping.
- `printing.test.js` — per-station ticket queueing, printer selection, print agent claim/complete protocol, retries/failures/cancel, agent tokens and revocation, plan feature and printing switch gating, receipts and QR sheets.
- `admin.test.js` — platform tenant creation with owner/branch/trial, listing/filtering/detail/edit, suspend & reactivate, plan and subscription changes gating features and expired trials, product/staff plan limits, plan CRUD with duplicate/in-use protection, branch/user safety rails, platform audit logs.

How the tests behave:

- Without a configured `MONGODB_URI` (or `TEST_MONGODB_URI`), suites are **skipped** with a clear message, so `npm test` still exits successfully.
- With a configured URI, tests use `<db>_test` (or `TEST_MONGODB_URI`) and **wipe that database** before every test. The harness refuses to run if the test database name equals your development database name.
- Test files run sequentially (`--test-concurrency=1`) because they share one test database.
- If your Atlas user can read/write data but cannot create indexes, test setup may fail at index creation — grant the user *Read and write to any database* or use a dedicated test cluster.

CI (`.github/workflows/ci.yml`) runs the syntax check, web build, and the API tests against a MongoDB service container, or against an Atlas test cluster when the `TEST_MONGODB_URI` repository secret is set.

---

## 8. Production deployment

```powershell
npm run build
$env:NODE_ENV="production"; npm run start       # API (PORT from .env)
$env:API_URL="http://localhost:4000"; $env:WEB_PORT="3000"; npm run start:web
```

- `apps/web/server.js` serves the built `dist/` folder and proxies `/api`, `/uploads` and `/socket.io` to `API_URL`, so a single public port works behind Nginx/Caddy/your platform's HTTPS reverse proxy.
- Set `WEB_ORIGIN` and `PUBLIC_WEB_ORIGIN` to the public HTTPS origin before building/seeding so QR codes point to the right domain.
- Run `npm run seed` with `NODE_ENV=production` to create plans and the platform admin only; create restaurants from the platform console (`/admin`).
- `.env` must exist on the server with a strong `JWT_SECRET` and the Atlas URI. Never commit it.

---

## 9. Security model (summary)

- **Tenant & branch isolation**: every tenant-scoped query filters by the authenticated user's tenant; branch access is resolved from `x-branch-id`/`branchId` and checked against the user's assigned branches (managers may access any active branch of their tenant).
- **Server-side pricing**: clients only send product IDs and quantities. Item names, unit prices, tax, totals and statuses are always computed on the server from the database.
- **RBAC**: roles `manager`, `waiter`, `kitchen`, `cashier` are enforced per endpoint with `requireRole`; `platform_admin` accounts can only use `/api/admin` and cannot access restaurant endpoints.
- **Plan entitlements**: plan limits (branches, staff, products) and features (printing, reports, multiBranch, auditLogs) are checked server-side. Suspended, cancelled, past-due, or expired-trial subscriptions block staff APIs and public QR endpoints.
- **Passwords & tokens**: bcrypt password hashes (never serialized); JWT session tokens; staff invitations, print agent tokens and QR codes are stored hashed (or single-purpose) and never leaked through list endpoints.
- **Rate limiting** on API, auth and public endpoints (disabled only in `NODE_ENV=test`), Helmet security headers, CORS restricted to `WEB_ORIGIN`.
- **Audit logs** record logins and key staff/platform actions with actor, tenant, branch and metadata.

---

## 10. Current limitations (honest scope)

- **Cash payments only.** No card, mobile-money or online payment gateway is integrated, and the UI states this. Recording a payment requires an open cash session for the branch.
- **Billing is manual.** Platform admins assign plans, start/activate trials and set subscription status; there is no automated recurring charge or invoice generation.
- **Printing is pull-based.** The print agent polls the API for jobs; it needs network access to the API and a working OS print command for physical output. `simulate` mode only logs tickets.
- **Uploads are stored on local disk** (`apps/api/uploads`), which is fine for a single server; multi-instance deployments should move uploads to shared storage.
- **One currency label per restaurant** (`tenant.currency`) — amounts are stored as integer minor units and displayed with the restaurant's currency setting; there is no FX conversion.
- **Realtime updates** use Socket.IO for kitchen/waiter views, with normal refetching when actions are performed; there is no offline mode.

---

## 11. Project layout

```
apps/
  api/            Express API + MongoDB models + Socket.IO + seed + tests
    src/
      config/     env, db connection
      middleware/ auth, validation, rate limits
      models/     Tenant, Branch, User, StaffInvitation, Category, Product, Table,
                  Order, Payment, CashSession, PrintJob, PrintAgent, Printer, AuditLog,
                  Plan, Subscription
      routes/     auth, public, orders, payments, printing, printAgent, products,
                  tables, categories, staff, branches, reports, settings, admin
      services/   orders, printing, audit
      utils/      money, tokens, errors
    test/         node:test integration suites + helpers
  web/            Vite + Tailwind SPA (customer, waiter, kitchen, cashier, manager, admin)
    server.js     production static server with API proxy
  print-agent/    polling print agent
packages/shared/  shared constants & formatting helpers
scripts/          check-syntax.js
```
