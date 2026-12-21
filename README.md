# 🔗 Atarline

> A multi-tenant B2B SaaS platform for independent cell phone repair shops — CRM, inventory, repairs, subscriptions, and POS in one system.

⚠️ **PROPRIETARY SOFTWARE** — All rights reserved. See [License](#-license) below.

[![TypeScript](https://img.shields.io/badge/TypeScript-3178C6?style=for-the-badge&logo=typescript&logoColor=white)](https://www.typescriptlang.org/)
[![Angular](https://img.shields.io/badge/Angular-DD0031?style=for-the-badge&logo=angular&logoColor=white)](https://angular.io/)
[![Express.js](https://img.shields.io/badge/Express.js-000000?style=for-the-badge&logo=express&logoColor=white)](https://expressjs.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-316192?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Node.js](https://img.shields.io/badge/Node.js-339933?style=for-the-badge&logo=nodedotjs&logoColor=white)](https://nodejs.org/)
[![TailwindCSS](https://img.shields.io/badge/Tailwind_CSS-38B2AC?style=for-the-badge&logo=tailwind-css&logoColor=white)](https://tailwindcss.com/)

## 📋 About

Atarline is a multi-tenant B2B SaaS application built for independent cell phone repair shops. Each store (tenant) gets its own isolated data, custom branding via URL subdomain, and a full suite of business tools — all served from a single codebase.

- 🏪 **Multi-Tenant Architecture** — Strict data isolation per store with UUID-based tenant IDs
- 🎨 **Dynamic White-Labeling** — Custom logo, colors, and branding per subdomain
- 👥 **CRM** — Client management with lifetime value tracking and detailed profiles
- 🔧 **Repair Tracking** — Intake → In Progress → Done → Picked Up workflow
- 📦 **Inventory** — Product catalog with barcode support, stock levels, and JSONB properties
- 💳 **POS & Sales** — Transactional checkout with sale items, stock deduction, and receipts
- 📱 **Subscription Management** — Phone & WiFi plan tracking with payment history
- 🔐 **Custom roles** — each store sets what each role can do (Owner, Manager, Cashier and Technician to start)
- � **Stripe Billing** — Checkout, webhooks, billing portal, and tiered subscription plans
- 🚪 **Feature Gating** — Module access and entity limits enforced per subscription tier
- �🚀 **RESTful API** — Fully tenant-scoped Express API with JWT authentication

## 📊 Progress

### ✅ Completed
- [x] **Database Architecture** — Multi-tenant schema with `tenant_id` on all tables, UUID tenants, `ON DELETE CASCADE`, and tenant-scoped `client_lifetime_value` view
- [x] **Backend Security** — JWT auth with `tenant_id` in payload, `verifyToken` middleware, `AuthRequest` interface, all controllers scoped to `req.user.tenant_id`
- [x] **Tenant Management** — Superadmin-protected CRUD for tenants via `x-super-admin-secret` header
- [x] **User Onboarding Flow** — Superadmin creates tenant + admin; admin registers employees; no public registration
- [x] **CRM Module** — Client CRUD, client summary with lifetime value, balance due, active subscriptions, total repairs
- [x] **Inventory Module** — Product CRUD with barcode validation, JSONB properties, stock management
- [x] **Repairs Module** — Repair ticket CRUD with cost tracking and status workflow
- [x] **Sales Module** — Transactional POS with sale items, stock deduction, and receipt generation
- [x] **Subscriptions Module** — Subscription CRUD with payment history and status tracking
- [x] **Stripe Integration** — Checkout sessions, webhook handling, billing portal, and subscription status sync
- [x] **Feature Gating** — Tier-based module access (`requireFeature`) and entity limits (`requireLimit`) enforced via middleware
- [x] **Frontend** — Angular SPA with auth guards, feature guards, interceptors, responsive layouts, and Tailwind CSS v4
- [x] **Passwords** — "Forgot your password?" by email, My account (change password and email), admins set
  passwords and turn logins off, every change logs out other devices
- [x] **Spreadsheet import** — Products, and customers with their bill-pay accounts, from a CSV or cells pasted
  from Excel: columns matched automatically, a row-by-row preview, nothing duplicated
- [x] **Error alerts** — Server and browser errors go to Sentry when `SENTRY_DSN` is set (no personal data)
- [x] **Redesign** — Light and dark mode, each store's own colors, labeled menu, home dashboard with today's numbers and a 14-day chart, product grid at checkout. See [`docs/DESIGN.md`](docs/DESIGN.md)

### 🔲 Upcoming
- [ ] **Frontend White-Labeling** — Subdomain detection and logo upload (store colors are done: Settings → Store colors)
- [ ] **Branding API** — Public `GET /api/tenants/brand?subdomain=` endpoint for unauthenticated branding fetch
- [ ] **Row-Level Security** — PostgreSQL RLS policies per tenant

> The current MVP plan is in [`docs/MVP_PLAN.md`](docs/MVP_PLAN.md).
- [ ] **Multi-Location Support** — Multiple store locations per tenant with per-location inventory, employees, and analytics
- [ ] **Reporting & Analytics** — Sales reports, inventory alerts, repair metrics
- [ ] **Email Campaigns** — Promotions and other marketing emails (reminders are done: see MVP step 6)

## 🏗️ Project Structure

```
atarline/
├── docker-compose.yml
├── package.json
├── backend/
│   ├── nodemon.json
│   ├── package.json
│   ├── tsconfig.json
│   ├── migrations/              # The database schema, as numbered .sql files
│   │   ├── 001_initial_schema.sql
│   │   ├── 002_mvp_foundation.sql
│   │   ├── 003_repair_workflow.sql
│   │   ├── 004_bill_payments.sql
│   │   ├── 005_checkout.sql
│   │   ├── 006_store_tax_default.sql
│   │   ├── 007_end_of_day.sql
│   │   ├── 008_day_close_preferences.sql
│   │   └── 009_reminders.sql
│   └── src/
│       ├── index.ts
│       ├── config/
│       │   ├── database.ts
│       │   ├── plans.ts
│       │   └── stripe.ts
│       ├── db/
│       │   ├── migrate.ts       # Migration runner
│       │   ├── migrate.cli.ts   # npm run db:migrate
│       │   └── reset.ts         # npm run db:reset (dev only: wipe + migrate + seed)
│       ├── scripts/
│       │   └── createStore.ts   # npm run store:create
│       ├── utils/
│       │   ├── crypto.ts        # Field encryption (device passcodes)
│       │   └── tenantRefs.ts    # Checks that IDs belong to the caller's store
│       ├── controllers/
│       │   ├── auth.controller.ts
│       │   ├── client.controller.ts
│       │   ├── billPayment.controller.ts
│       │   ├── product.controller.ts
│       │   ├── repair.controller.ts
│       │   ├── sale.controller.ts
│       │   ├── stripe.controller.ts
│       │   ├── subscription.controller.ts
│       │   ├── tenants.controller.ts
│       │   └── user.controller.ts
│       ├── middleware/
│       │   ├── auth.middleware.ts
│       │   ├── featureGate.middleware.ts
│       │   └── subscription.middleware.ts
│       ├── models/
│       │   ├── authRequest.interface.ts
│       │   ├── client.interface.ts
│       │   ├── clientSummary.interface.ts
│       │   ├── paymentHistory.interface.ts
│       │   ├── product.interface.ts
│       │   ├── repair.interface.ts
│       │   ├── sale.interface.ts
│       │   ├── subscription.interface.ts
│       │   └── user.interface.ts
│       └── routes/
│           ├── auth.route.ts
│           ├── clients.route.ts
│           ├── index.route.ts
│           ├── billPayment.route.ts
│           ├── product.route.ts
│           ├── repair.route.ts
│           ├── sale.route.ts
│           ├── stripe.route.ts
│           ├── subscription.route.ts
│           ├── tenants.route.ts
│           └── user.route.ts
├── frontend/
│   ├── angular.json
│   ├── package.json
│   ├── tsconfig.json
│   ├── tsconfig.app.json
│   ├── tsconfig.spec.json
│   ├── public/
│   └── src/
│       ├── index.html
│       ├── main.ts
│       ├── styles.css
│       ├── environments/
│       │   ├── environment.ts
│       │   └── environment.development.ts
│       └── app/
│           ├── app.ts
│           ├── app.html
│           ├── app.config.ts
│           ├── app.routes.ts
│           ├── core/
│           │   ├── guards/
│           │   │   ├── permission-guard.ts
│           │   │   ├── auth-guard.ts
│           │   │   ├── feature-guard.ts
│           │   │   ├── leave-guard.ts
│           │   │   └── login-guard.ts
│           │   ├── interceptors/
│           │   │   └── auth.interceptor.ts
│           │   ├── layouts/
│           │   │   └── main-layout/
│           │   └── services/
│           │       ├── auth.ts
│           │       ├── client.ts
│           │       ├── employee.ts
│           │       ├── plan.ts
│           │       ├── stripe.ts
│           │       ├── subscription.ts
│           │       └── theme.ts
│           ├── features/
│           │   ├── auth/
│           │   │   ├── layout/
│           │   │   └── pages/
│           │   ├── crm/
│           │   │   ├── components/
│           │   │   └── pages/
│           │   ├── employees/
│           │   ├── inventory/
│           │   │   ├── components/
│           │   │   └── pages/
│           │   └── repairs/
│           │       └── pages/
│           └── shared/
│               ├── components/
│               │   ├── confirm-modal/
│               │   ├── footer/
│               │   ├── header/
│               │   └── sidebar/
│               └── models/
│                   ├── authResponse.interface.ts
│                   ├── client.interface.ts
│                   ├── clientSummary.interface.ts
│                   ├── billPayment.interface.ts
│                   ├── product.interface.ts
│                   ├── repair.interface.ts
│                   ├── sale.interface.ts
│                   ├── subscription.interface.ts
│                   └── user.interface.ts
```

## 🛠️ Tech Stack

### Frontend
- **Angular 22** - Modern web framework with Signals
- **TypeScript** - Type-safe JavaScript
- **Tailwind CSS v4** - Utility-first CSS with dynamic theming
- **RxJS** - Reactive programming

### Backend
- **Express.js 5** - Web framework
- **TypeScript** - Type-safe development
- **PostgreSQL** - Relational database with multi-tenant schema
- **Stripe** - Billing, subscriptions, and checkout
- **node-pg** - PostgreSQL client
- **JWT** - JSON Web Token authentication
- **bcrypt** - Password hashing
- **dotenv** - Environment management

### DevOps & Tools
- **Docker** - PostgreSQL & pgAdmin containers
- **Nodemon** - Auto-reload dev server
- **tsx** - TypeScript executor

## 🔐 Authentication & Authorization

### Roles and permissions
Each store decides what each login can do. A **role** is a name and a set of permissions; every login has one role.
Stores start with four they can edit, delete or add to (Employees → Roles):

| Role | Can do |
|------|-------------|
| **Owner** | Everything, always. Can't be changed or deleted, and a store always keeps at least one active Owner |
| **Manager** | Everything except logins and roles, and billing |
| **Cashier** | Check out, take and work on repairs, add and edit customers, take bill payments, close the day |
| **Technician** | Take and work on repairs, add and edit customers |

The **superadmin** (Atarline itself) manages stores with the `x-super-admin-secret` header.

The permissions (`backend/src/config/permissions.ts`): check out, change prices at checkout, refund sales; work on
repairs, refund repair payments; add and edit customers, delete customers; take bill payments, void them, set up
carriers and payment services; add and edit products and prices, change stock and receive phones, import from a
spreadsheet; see costs, profit and commissions; close the day, change a closed day, see totals and history; store
settings, logins and roles, billing, send reminders. Looking things up is open to every login.

The server checks the permission on every request (`requirePermission`), reading the role from the database each
time, so a change to a role applies at once, to everyone who has it. What the store pays and earns (product and phone
costs, repair parts cost and profit, carrier commissions) is only sent to roles with "See costs": the server takes
those fields out of every other answer (`withoutCosts` in `utils/transaction.ts`), not just the app's screens.

Safeguards, so a store can't lock itself out or someone give themselves more than they have:
- Nobody changes their own role, and nobody takes "Logins and roles" away from their own role
- You can only give out, make or change a role whose permissions your own role has, and you can't change the login
  (password, turning it off) of someone whose role can do more than yours. So only Owners make Owners
- A role that logins have can only be deleted by moving them to another role

`users.role` is kept in step for older code and scripts: `admin` for Owners, `employee` for everyone else (a
database trigger, migration 015). `test/api/customRoles.api.mjs` checks the presets, that a role allows what it
lists and nothing else, that changes apply at once, and every safeguard; `test/api/roles.api.mjs` checks what the
Cashier preset can't do.

**Cost PIN (optional):** for a counter computer staff or customers can see. Someone whose role can see costs sets a
4-8 digit PIN in My account (needs their password; stored as a bcrypt hash). With one, their login gets no costs,
commissions or profit, and the commission report is refused, until they type the PIN (the lock in the top bar or any
"••••"). `POST /api/auth/unlock-costs { pin }` answers a 15-minute unlock token, which the app sends as
`X-Cost-Unlock`. It's signed with a separate key, so it can't log in, and changing or removing the PIN ends it.
5 wrong PINs in a row lock the PIN for 15 minutes. While locked, saves leave costs and commission rates as they are.
Locked answers carry `X-Costs-Locked: 1`. API answers are never cached by the browser (`Cache-Control: no-store`).
`test/api/costPin.api.mjs` checks all of this.

### Keeping stores apart
Every query is limited to the logged-in store (`tenant_id` comes from the signed login token, never from the
request). `test/api/tenants.api.mjs` has one store try every route with another store's IDs (reading, changing,
searching, and pointing its own new records at them) and checks that nothing is found and nothing changes. It also
checks that forged or edited tokens are refused, and that a login's role is read from the database on each request,
so a login moved to a smaller role loses those rights at once.

### Logging in
Every login names its store with a **Store ID** (the tenant's `subdomain` value, e.g. `mainstreet`).
Usernames are only unique within a store. The login page remembers the Store ID on each device.

### Flow
1. **Superadmin** creates a new tenant and its first Owner (protected by `x-super-admin-secret` header), or a store is created with `npm run store:create`
2. **Owner** logs in, adds logins and sets up roles (protected by `verifyToken` + `requirePermission('store.logins')`)
3. **Everyone else** logs in and works within their store's data, as far as their role allows
4. No public registration — accounts are created by authorized users only
5. **Forgot password:** "Forgot your password?" on the login page emails a link to the login's email. No email on
   file: someone with "Logins and roles" sets a new password under Employees. The only Owner is locked out: run
   `npm run user:reset-password -- --store-id ... --username ...` (on Render: `user:reset-password:prod` in the Shell)

## 💳 Stripe Integration & Subscription Tiers

### Billing Flow
1. **New tenant** selects a plan on the pricing page → redirected to Stripe Checkout
2. **Stripe webhook** (`checkout.session.completed`) creates the tenant + admin user in the database
3. **Subscription lifecycle** events (`invoice.paid`, `invoice.payment_failed`, `customer.subscription.updated`, `customer.subscription.deleted`) keep the tenant's `subscription_status` and `subscription_tier` in sync
4. **Admins** can manage billing via Stripe's Billing Portal (upgrade, downgrade, cancel, update payment method)

### Subscription Tiers

| Feature | 🟢 Starter ($19/mo) | 🔵 Pro ($59/mo) | 🟣 Enterprise ($99/mo) |
|---|:---:|:---:|:---:|
| **Employees** | 3 | 15 | Unlimited |
| **Locations** | 1 | 3 | Unlimited |
| **Clients** | 250 | 2,000 | Unlimited |
| **Products** | 500 | 5,000 | Unlimited |
| **Inventory & POS** | ✅ | ✅ | ✅ |
| **Client CRM** | ✅ | ✅ | ✅ |
| **Repair Tracking** | — | ✅ | ✅ |
| **Subscription Tracking** | — | ✅ | ✅ |
| **Custom Branding** | — | ✅ | ✅ |
| **Reports** | — | ✅ | ✅ |
| **Analytics** | — | — | ✅ |
| **Multi-Location Hub** | — | — | ✅ |
| **Email Campaigns** | — | — | ✅ |
| **API Access** | — | — | ✅ |

> All tiers support both **monthly** and **yearly** billing cycles. Yearly plans offer a discounted rate.

### Feature Gating

Feature access is enforced at **two layers**:

- **Backend** — `requireFeature(module)` middleware blocks API routes for modules not included in the tenant's tier. `requireLimit(key)` middleware blocks entity creation when the tenant has reached their plan's cap (employees, clients, products).
- **Frontend** — `featureGuard(module)` Angular route guard prevents navigation to gated pages. `PlanService` exposes the tenant's features via signals for conditional UI rendering.

| Middleware | Purpose | Example |
|---|---|---|
| `requireActiveSubscription` | Blocks all access if subscription is inactive | Applied to all protected routes |
| `requireFeature('repairs')` | Blocks repair endpoints for Starter tenants | Applied to `/api/repairs` |
| `requireLimit('maxClients')` | Blocks client creation at plan cap | Applied to `POST /api/clients` |

## 🚢 Deploying

CI runs on every push (GitHub Actions); Render deploys `main` once CI passes. Setup and day-to-day
steps: [`docs/DEPLOY.md`](docs/DEPLOY.md).

## 🚀 Getting Started

### Prerequisites

- **Node.js** >= 18.x
- **PostgreSQL** >= 14.x (or Docker)
- **npm** >= 9.x

### Installation

1. **Clone the repository**
   ```bash
   git clone <your-repo-url>
   cd atarline
   ```

2. **Install dependencies**
   ```bash
   # Install backend dependencies
   cd backend
   npm install

   # Install frontend dependencies
   cd ../frontend
   npm install
   ```

3. **Set up PostgreSQL Database (Docker)**

   This project runs PostgreSQL inside Docker (see `docker-compose.yml`).

   - Ensure the repository root `.env` contains the DB settings:
     ```env
     PGHOST=localhost
     PGPORT=5432
     PGDATABASE=tether_db
     PGUSER=david
     PGPASSWORD=password
     ```

   - Start the database container:
     ```bash
     docker compose up -d
     docker compose ps
     ```

   The schema is created by the migrations in step 5; there is nothing to import by hand.

4. **Configure Environment Variables**

   Copy `backend/.env.example` to `backend/.env` (not committed) and fill it in. Required:
   `PG*` (or `DATABASE_URL`), `JWT_SECRET`, `DATA_ENCRYPTION_KEY` and, for development, `ADMIN_PASSWORD`.
   Stripe is optional.

5. **Reset & Seed Database**
   ```bash
   cd backend
   npm run db:reset
   ```
   This wipes the database, runs every migration in `backend/migrations/`, and adds test data.
   Logins are in `SEED_USERS.txt` (Store ID `atarline`, user `atarlineAdmin`, password = `ADMIN_PASSWORD`).

6. **Run the Application**

   **Backend** (Terminal 1):
   ```bash
   cd backend
   npm run dev
   ```
   Server runs on `http://localhost:3000`

   **Frontend** (Terminal 2):
   ```bash
   cd frontend
   npm start
   ```
   App runs on `http://localhost:4200`

## 📡 API Endpoints

All data endpoints (except login and health) require a valid JWT token via `Authorization: Bearer <token>` header. All data is scoped to the authenticated user's `tenant_id`.

### Auth
- `POST /api/auth/login` - User login (returns JWT). A turned-off login gets 403 (only after the right password)
- `POST /api/auth/register` - Add a login ("Logins and roles": `{ username, password, full_name, email?, role_id }`;
  no `role_id`: Cashier. The older `role: employee | admin` still works. Enforces the plan's employee limit)
- `POST /api/auth/forgot-password` - `{ store_id, login }` (username or email). Emails a reset link that works once,
  for 1 hour. Always answers `{ ok: true }`, so it doesn't reveal which logins exist
- `POST /api/auth/reset-password/check` - `{ token }`: which store and login a link is for
- `POST /api/auth/reset-password` - `{ token, password }`
- `GET /api/auth/me` - My login, with `role_name` and `permissions` (the login answer has `roleName` and `permissions` too). `POST /api/auth/change-password` `{ current_password, new_password }` returns a
  fresh token. `PUT /api/auth/me/email` `{ email, current_password }`

Passwords are at least 8 characters. Any password change (reset, change, or set under Employees) logs that person out
on every other device: tokens issued before `users.password_changed_at` are refused.

### Users (logins; "Logins and roles")
- `GET /api/users` - The store's logins with `role_id`, `role_name` and `is_owner` (turned-off ones last, with `disabled_at`)
- `PUT /api/users/:id` - `{ full_name, email, role_id }`. Nobody changes their own role
- `POST /api/users/:id/password` - `{ password }`: set a new password for someone who forgot theirs
- `POST /api/users/:id/disable` and `/enable` - Turn a login off (they left) or back on. History stays.
  A store always keeps at least one Owner who can log in

### Roles ("Logins and roles")
- `GET /api/roles` - `{ roles: [{ id, name, is_owner, permissions, user_count }], groups }` (`groups`: every permission, by area)
- `POST /api/roles` - `{ name, permissions: [] }`
- `PUT /api/roles/:id` - `{ name?, permissions? }`. Not the Owner role
- `DELETE /api/roles/:id?move_to=` - `move_to`: the role its logins get (needed when anyone has it). Not the Owner role

### Stripe
- `POST /api/stripe/checkout` - Create Stripe Checkout session (public)
- `POST /api/stripe/webhook` - Stripe webhook handler (public, raw body)
- `POST /api/stripe/billing-portal` - Create billing portal session (Admin only)
- `GET /api/stripe/subscription-status` - Get tenant subscription status, tier, and features

### Tenants (Superadmin only — requires `x-super-admin-secret` header)
- `GET /api/tenants` - Get all tenants
- `POST /api/tenants` - Create new tenant
- `PUT /api/tenants/:id` - Update tenant
- `DELETE /api/tenants/:id` - Delete tenant

### Clients
- `GET /api/clients` - Get all clients
- `GET /api/clients/:id` - Get client by ID
- `GET /api/clients/:id/summary` - Get client lifetime value & summary
- `POST /api/clients` - Create new client *(enforces client limit)*
- `PUT /api/clients/:id` - Update client (admins; also takes `email_opt_in`, `sms_opt_in`)
- `PATCH /api/clients/:id/consent` - Record reminder consent, any staff: `{ email_opt_in?, sms_opt_in?, email? }`
- `DELETE /api/clients/:id` - Delete client

### Products (inventory)
Everyone can look things up; changes are admin-only. Products are counted (cases, parts) or tracked one by
one by IMEI/serial (`track_imei`, phones).
- `GET /api/products` - Products (`?q=` name/barcode, `?category=`, `?low_stock=true`, `?include_inactive=true`)
- `GET /api/products/lookup?code=` - What a scanned code is: a phone in stock (`unit`), a sold or removed
  phone (with a message), a phone model's box barcode (`product_units`), a product, or `not_found`
- `GET /api/products/:id` - One product
- `POST /api/products` - Add a product *(enforces product limit; barcode unique per store)*
- `PUT /api/products/:id` - Edit (not stock)
- `DELETE /api/products/:id` - Archive (hidden from lists and checkout; old sales keep it)
- `POST /api/products/:id/barcode` - Make the store's own barcode for a product that has none *(admin)*.
  Store codes are EAN-13 starting with `20` (the range GS1 keeps for in-store use), counted per store and
  never repeated. `POST`/`PUT /api/products` also take `generate_barcode: true` to make one when no
  barcode is typed.
- `POST /api/products/:id/stock` - Counted products: `{ add }` a delivery or `{ set_quantity }` after a count
- `GET /api/products/:id/units?status=in_stock|sold|removed` - The phones of an IMEI product
- `POST /api/products/:id/units` - Receive phones: `{ imeis: [], condition, carrier_lock, color, storage, cost, price,
  battery_health, activation_lock, imei_status, source, notes }`. `battery_health` is 0-100 (%), `activation_lock`
  (iCloud / Google) is `Off` or `On`, `imei_status` (blacklist check) is `Clean`, `Blacklisted` or `Unpaid balance`;
  empty means not checked. Checkout warns about a locked, blacklisted or unpaid phone but doesn't block the sale.
- `PUT /api/products/units/:unitId` - Edit one phone in stock (fields not sent keep their value)
- `POST /api/products/units/:unitId/remove` - Take a phone out of stock `{ reason }`

### Repairs *(Pro+ only)*
- `GET /api/repairs` - List tickets (`?status=`, `?active=true`, `?client_id=`, `?q=` search)
- `GET /api/repairs/technicians` - Staff who can be assigned
- `GET /api/repairs/:id` - Ticket with parts, payments and history
- `POST /api/repairs` - Check in a repair (existing or new customer/device, optional deposit)
- `PUT /api/repairs/:id` - Edit details, price, technician, ready-by date
- `POST /api/repairs/:id/status` - Change status (pickup has its own endpoint)
- `POST /api/repairs/:id/parts` / `DELETE /api/repairs/:id/parts/:partId` - Use or return a part (updates stock)
- `POST /api/repairs/:id/payments` - Take a payment
- `POST /api/repairs/:id/refunds` - Refund a payment (admins)
- `POST /api/repairs/:id/pickup` - Final payment and mark picked up

### Sales (checkout)
- `POST /api/sales` - Checkout: `{ client_id?, payment_method, note?, items }` where each item is
  `{ product_id, quantity, price? }`, `{ product_unit_id, price? }` (a phone by IMEI) or
  `{ repair_ticket_id, amount }`. Tax is added per taxable line at the store's rate; all or nothing.
  Only admins can send a `price` different from the listed one (403 otherwise).
- `GET /api/sales` - Sales (`?from=&to=` days in the store's time zone, `?q=` receipt #, IMEI, customer,
  phone or item, `?client_id=`)
- `GET /api/sales/:id` - Receipt with lines (IMEIs) and its refunds
- `POST /api/sales/:id/refund` - Refund lines (admins): `{ items: [{ sale_item_id, quantity }], payment_method, reason }`.
  Puts phones and stock back and takes repair payments off the ticket.
- `PUT /api/settings` also takes `tax_rate` (a fraction, e.g. `0.08`), admins only. New stores start at 0.

### End of day
- `GET /api/end-of-day?day=YYYY-MM-DD` - The day (default today, store's time zone): store money / carrier
  money / commission / sales tax, money by payment method, sales and bill payment breakdowns, cash drawer
  (expected), the close if there is one, the store's `preferences` and `can_close`. Commission and
  per-employee totals are only returned to admins. With a blind count, staff get `blind: true` and only the
  starting cash and their own count (no totals, expected cash or over/short).
- `POST /api/end-of-day/close` - Close the day: `{ day?, counted_cash, opening_cash?, cash_out?, deposit?, note? }`
  (a note is required with cash paid out; the deposit can't be more than the count). Staff can close once
  (unless the store lets only admins close); admins can change a closed day.
- `GET /api/end-of-day/history?from=&to=` - Closed days with over/short (admins, last 31 days by default)
- `PUT /api/settings` (admins) takes `drawer_starting_cash` (the cash to start each day, or before the first
  close when carrying over), `drawer_start_mode` (`fixed` | `carry_over`), `day_close_by` (`anyone` |
  `admins`) and `blind_close` (true/false)
- `PUT /api/settings` (admins) also takes `label_format` (`roll_2x1` | `roll_225x125` | `sheet_5160`) and
  `label_show_price` (true/false) for product labels

### Home dashboard
- `GET /api/dashboard` - Today's store money and sales (with the same day last week), bill payments, repairs
  ready for pickup and late, bills overdue and due soon, low stock, best sellers (30 days), and the last 14 days.
  Commission this month for admins only. With `blind_close` on, staff get `null` for every money amount.
- `PUT /api/settings` (admins) also takes `brand_primary`, `brand_accent`, `brand_alert` (`#RRGGBB`): the store's colors

### Customer reminders (email)
Bill due soon, bill overdue and repair ready, only to customers who agreed (`clients.email_opt_in`).
The server checks every few minutes and sends inside each store's send hours; each reminder goes out once.
- `GET /api/reminders?client_id=&repair_ticket_id=&subscription_id=&status=&kind=` - Sent and failed reminders (all staff)
- `GET /api/reminders/outlook` - What's due today: going out, already sent, and customers who can't be reminded (admins)
- `POST /api/reminders/run` - Send what's due now, even outside the send hours (admins)
- `GET /api/reminders/templates` - Default wording and fill-ins; `POST /api/reminders/preview` `{ kind, subject?, body? }` (admins)
- `POST /api/reminders/test` - `{ to, kind? }` send an example to an address (admins)
- `GET|POST /api/public/unsubscribe?token=` - The customer's unsubscribe link (no login; GET only reads)
- `PUT /api/settings` (admins) takes `reminders_enabled`, `reminder_bill_due`, `reminder_bill_due_days`,
  `reminder_bill_overdue`, `reminder_bill_overdue_days`, `reminder_repair_ready`, `reminder_send_from`,
  `reminder_send_until` (hours in the store's time zone), `reminder_reply_to` and `reminder_templates`
  (`{ bill_due: { subject, body } }`, empty = default wording)

### Carrier accounts (a customer's phone line, internet...)
- `GET /api/subscriptions?client_id=&q=&status=overdue,due_soon` - Accounts with their bill status and next due date
- `GET /api/subscriptions/:id` - One account
- `GET /api/subscriptions/:id/pin` - The account PIN (stored encrypted, shown only on request)
- `POST /api/subscriptions` - Add an account (`client_id`, `carrier_id`, number, PIN, usual amount, due day)
- `PUT /api/subscriptions/:id` - Edit an account

### Bill payments
- `GET /api/bill-payments?from=&to=&q=&client_id=&missing_confirmation=true` - Payments (dates in the store's time zone)
- `GET /api/bill-payments/:id` - One payment (receipt)
- `POST /api/bill-payments` - Take a payment for a saved account (`subscription_id`) or a typed carrier + number
- `PATCH /api/bill-payments/:id/confirmation` - Add the carrier's confirmation number (changing one is admin-only)
- `POST /api/bill-payments/:id/void` - Void with a reason (admins)
- `GET /api/bill-payments/due` - Accounts overdue or due soon
- `GET /api/bill-payments/report?from=&to=` - Commission report by carrier and payment service (admins)
- `GET|POST|PUT /api/bill-payments/carriers` - The store's carriers with commission and fee (changes: admins)
- `GET|POST|PUT /api/bill-payments/services` - Where payments are sent (changes: admins)

### Import (admins)
- `POST /api/import/products` - `{ rows: [{ name, price, barcode, category, cost, stock_quantity, min_stock_level,
  is_taxable, track_imei }], update_existing, make_barcodes, dry_run }`
- `POST /api/import/customers` - `{ rows: [{ full_name | first_name + last_name, phone_number, email, zip_code, notes,
  email_opt_in, carrier, account_number, account_name, account_pin, plan_amount, payment_due_day }], dry_run }`
- Values are spreadsheet text (`$1,299.00`, `yes`, `15th`). `dry_run` defaults to true: the same work, rolled back, so
  the preview matches the import. Returns `{ counts: { new, updated, skipped, error }, rows: [{ row, status, message }],
  unknown_carriers }`. At most 5000 rows.

### Error reports
- `POST /api/client-errors` - An error in the browser (`{ message, stack, page }`), sent on to Sentry. Public, rate-limited.

### Health Check
- `GET /api/health` - API health status (and the database)

## 🗄️ Database Schema

### Tenants Table
```sql
- id (UUID PRIMARY KEY, auto-generated)
- store_name, subdomain (UNIQUE)
- logo_url, theme_primary_color, theme_secondary_color
- contact_email, contact_phone, address fields
- stripe_customer_id, stripe_subscription_id
- subscription_status, subscription_tier
- tax_rate, currency
- created_at, updated_at
```

### Users Table
```sql
- id (SERIAL PRIMARY KEY)
- tenant_id (UUID, FK → tenants)
- username, email (each UNIQUE per store), full_name
- password_hash, role ('admin' | 'employee')
- password_changed_at (logins issued before it are refused), disabled_at (login turned off)
- created_at
```

### Password reset tokens
```sql
- user_id, tenant_id, token_hash (SHA-256 of the emailed token), expires_at (1 hour), used_at
```

### Clients Table
```sql
- id (SERIAL PRIMARY KEY)
- tenant_id (UUID, FK → tenants)
- full_name, phone_number, email, zip_code
- status ('Active' | 'Inactive' | 'Debt')
- notes, last_visit, created_at
```

### Products Table
```sql
- id (SERIAL PRIMARY KEY)
- tenant_id (UUID, FK → tenants)
- name, barcode (UNIQUE), category, is_generic
- price, cost, stock_quantity, min_stock_level
- properties (JSONB), created_at
```

### Sales & Sale Items Tables
```sql
Sales: id, tenant_id, user_id, client_id, total_amount, payment_method, created_at
Sale Items: id, sale_id, product_id, quantity, price_at_sale
```

### Repair Tickets Table
```sql
- id (SERIAL PRIMARY KEY)
- tenant_id (UUID, FK → tenants)
- client_id, device_model, issue_description
- status ('Intake' | 'In Progress' | 'Done' | 'Picked Up')
- estimated_cost, parts_cost, labor_cost, charge_amount
- created_at, completed_at
```

### Subscriptions & Payment History Tables
```sql
Subscriptions: id, tenant_id, client_id, service_type, carrier, plan_amount, payment_due_day, status, is_active
Payment History: id, tenant_id, subscription_id, amount_paid, status, created_at
```

### Views
- **client_lifetime_value** — Aggregates sales, repairs, and subscription payments per client per tenant

## 🔒 Environment Variables

All backend variables, with explanations, are in [`backend/.env.example`](backend/.env.example).

| Variable | Description | Required |
|----------|-------------|---------|
| `DATABASE_URL` or `PG*` | Database connection (`PGSSL=true` for hosted databases) | ✅ |
| `JWT_SECRET` | Secret key for JWT signing | ✅ |
| `JWT_EXPIRES_IN` | How long a login lasts (default `12h`) | |
| `DATA_ENCRYPTION_KEY` | 32-byte base64 key that encrypts device passcodes. **Back it up** | ✅ |
| `SUPER_ADMIN_SECRET` | Secret for `/api/tenants`. Unset = those routes are closed | |
| `CORS_ORIGINS` | Allowed browser origins in development (default `http://localhost:4200`) | |
| `FRONTEND_DIST` | Built Angular app to serve (default `../frontend/dist/frontend/browser`) | |
| `ADMIN_PASSWORD` | Password for seeded users (`db:reset`, development only) | |
| `STRIPE_*`, `FRONTEND_URL` | Online signup and billing. Unset = those routes answer 503 | |
| `SMTP_HOST`, `SMTP_PORT`, `SMTP_USER`, `SMTP_PASS`, `EMAIL_FROM` | Sending customer reminders (any SMTP email service). Unset = printed to the log in development, not sent in production | |
| `APP_URL` | Public address for links in emails (unsubscribe). Defaults to `FRONTEND_URL` | |
| `REMINDERS_SCHEDULER`, `REMINDER_INTERVAL_MINUTES` | `off` to run `npm run reminders:run` from cron instead; check interval (default 5) | |

## 📝 Development Scripts

### Backend
```bash
npm run dev           # Start development server with auto-reload
npm test              # Run backend tests
npm run build         # Compile TypeScript to dist/
npm start             # Run the compiled server (dist/index.js)
npm run db:migrate    # Apply new migrations (safe on production, never drops data)
npm run db:reset      # DEVELOPMENT ONLY: wipe, migrate and seed the database
npm run store:create  # Create a store and its admin without Stripe (see below)
npm run reminders:run # Send any reminders due now, for every store, and exit (for cron)
```

### Frontend
```bash
npm start        # Start dev server (http://localhost:4200)
npm run build    # Build for production
npm run watch    # Build with watch mode
npm test         # Run tests
```

## 🗃️ Database Changes (Migrations)

The schema lives only in `backend/migrations/` as numbered `.sql` files. To change it, add a new file
(e.g. `004_bill_payments.sql`) and run `npm run db:migrate`. Never edit a migration that has already run
on a real database: once a store has live data, the database can't be wiped and rebuilt.

## 🏪 Creating a Store Without Stripe

Pilot or comped stores are created from the command line. `--exempt` means the store is never billed:
it always has access, and Stripe webhooks never change it.

```bash
cd backend
npm run store:create -- --name "Main Street Wireless" --store-id mainstreet --admin-username owner --admin-email owner@example.com --exempt
```

The admin password is asked for in the terminal. `--tier` defaults to `enterprise` (all features).

## 📦 Build for Production

In production the backend also serves the built frontend, so the whole app is one service on one domain.

```bash
cd frontend && npm ci && npm run build
cd ../backend && npm ci && npm run build
npm run db:migrate:prod   # apply migrations with the compiled code
npm start
```

## 📄 License

Copyright © 2025–2026 David Salas C. All rights reserved.

This is proprietary software. No part of this codebase may be reproduced, distributed, modified, reverse-engineered, or used in any form without prior written permission from the copyright holder.

Unauthorized use, copying, or distribution of this software is strictly prohibited and may result in legal action.

## 👤 Author

**David Salas C.**
