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
- Manager category/product management, table creation, staff listing and daily reports.
- Socket.IO branch rooms for order events.
- Multi-tenant MongoDB data model and server-side branch membership checks.

## Important implementation status

This repository is an active MVP, not a production-certified SaaS release. Before production use, complete and test: automated billing-provider integration and subscription entitlement enforcement, secure staff invitation/password reset, transactional payment and order workflows, audit logging, automated integration tests, rate limiting and abuse controls for public order endpoints, CSP/XSS hardening, QR image generation, print-agent authentication and hardware adapters, backups, monitoring, and deployment secrets. Use MongoDB replica sets if transactions are introduced.

## Commands

- `npm run dev` — API and web development servers.
- `npm run seed` — create/update demo data.
- `npm test` — API unit tests.
- `npm run build -w @qr-system/web` — production web build.
