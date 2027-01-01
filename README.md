# QR System

Multi-tenant restaurant ordering and operations platform built with Node.js, Express, MongoDB/Mongoose, Socket.IO, Vite, Tailwind CSS and vanilla JavaScript.

## Workspace

- `apps/api`: REST API, authentication, tenant/branch-scoped restaurant operations and live order events.
- `apps/web`: customer QR menu and role-aware staff workspace.
- `apps/print-agent`: local printing agent scaffold; hardware adapters and secure cloud registration are not yet production-ready.

## Local setup

1. Install Node.js 20+ and MongoDB.
2. Copy `.env.example` to `.env` and set a long random `JWT_SECRET`.
3. Run `npm install` at the repository root.
4. Run `npm run seed` to create the demo tenant, branch, sample menu and development staff accounts.
5. Run `npm run dev` to start the API and Vite web app.
6. Open `http://localhost:5173`.

The seed script's demo passwords are for local development only. Change them before exposing any environment to a network. Never commit `.env`.

## Current functionality

- Public restaurant menu and QR customer ordering with server-calculated prices.
- Customer order tracking endpoint.
- Role-based Platform Admin, Manager, Kitchen, Waiter and Cashier access.
- Platform Admin console for tenant lifecycle, branch creation, staff provisioning, platform order visibility and subscription plan/status administration.
- Tenant-aware login supports a restaurant slug when an email is shared across multiple tenants.
- Branch-scoped order board, waiter order entry, kitchen item progress and cash recording.
- Cash drawer sessions with opening float, payment-linked expected balance, closing count and variance reconciliation.
- Manager category/product management, table creation with downloadable/printable QR codes, staff listing and daily reports.
- Customer order tracking page with status refresh.
- Secure one-time staff invitations with 24-hour expiry.
- Subscription plan quotas for branch and staff provisioning.
- Socket.IO branch rooms for live order events.
- Branch audit history for operational and cash actions.
- Station-aware print-job queues with a local Node.js agent that polls securely and sends text tickets to a configured OS print command.
- Multi-tenant MongoDB data model and server-side branch membership checks.

## Important implementation status

This repository is an active MVP, not a production-certified SaaS release. Before production use, complete and test: automated billing-provider integration, more granular feature entitlements, secure staff invitation/password reset, transactional payment and order workflows, audit logging, automated integration tests, rate limiting and abuse controls for public order endpoints, CSP/XSS hardening, QR image generation, print-agent authentication and hardware adapters, backups, monitoring, and deployment secrets. Use MongoDB replica sets if transactions are introduced.

## Cloud deployment with Docker Compose

1. Copy `.env.example` to `.env` and set unique, long `JWT_SECRET`, `MONGO_ROOT_PASSWORD`, and `PRINT_AGENT_SECRET` values. Keep `.env` private.
2. Set `WEB_ORIGIN` to the public HTTPS origin that customers and staff will use.
3. For first-time production bootstrap, set `SEED_TENANT_NAME`, `SEED_TENANT_SLUG`, `SEED_BRANCH_NAME`, `SEED_BRANCH_SLUG`, `DEMO_EMAIL` and a unique `DEMO_PASSWORD` in `.env`; optionally set `PLATFORM_ADMIN_EMAIL` and `PLATFORM_ADMIN_PASSWORD` (at least 12 characters) to create the platform administrator. The seed command does not create sample kitchen/waiter/cashier accounts in production.
4. Run `docker compose up --build -d` from the repository root.
5. Run `docker compose exec api npm run seed -w @qr-system/api` once to create the first tenant, branch and manager, plus the optional platform administrator.
6. Put a TLS-enabled reverse proxy or managed HTTPS load balancer in front of port `8080`. Do not expose MongoDB publicly.
7. Configure each restaurant's local print agent separately with its branch ID, API URL and the same `PRINT_AGENT_SECRET`.

The Compose file is a single-host deployment baseline, not a complete high-availability setup. Production operations still require TLS, managed backups and restore tests, monitoring/alerting, secret rotation, firewall rules, a replica-set or managed MongoDB deployment for transaction-based extensions, and a tested printer/driver for each location.

## Local print agent

A platform administrator must rotate a branch-specific printer credential from the tenant console and copy the secret when it is shown (it is stored only as a hash and cannot be viewed again). On the restaurant computer, configure `PRINT_API_URL`, that branch's `PRINT_AGENT_SECRET`, `PRINT_BRANCH_ID`, and optionally `PRINT_KEY` (defaults to `kitchen`; use `bar` or `dessert` for separate stations), `PRINT_DEVICE`, `PRINT_COMMAND` (defaults to `lp`) and `PRINT_ARGS_JSON` (JSON array of command arguments). Start it with `npm run start -w @qr-system/print-agent`. The agent claims queued kitchen tickets and reports print success or failure. Install and configure the operating-system printer command on the restaurant computer first; validate the exact printer and paper format before unattended use.

## Commands

- `npm run dev` — API and web development servers.
- `npm run seed` — create/update demo data.
- `npm test` — API unit tests.
- `npm run build -w @qr-system/web` — production web build.
