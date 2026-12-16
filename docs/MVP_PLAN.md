# Atarline MVP Plan

Atarline is a multi-tenant SaaS for independent cell phone stores. The first store using it is a
family-owned phone and repair store that also takes carrier bill payments. Its experience is the base
knowledge for the design, but **every store-specific behaviour is a store setting, not hard-coded**.

## Goal

Get the first store running on Atarline day to day, then use its feedback to shape the product before
selling it to other stores.

## Design rules

1. **Settings with sensible defaults.** Each store chooses how it works. New stores start with common
   defaults; no store's way of working is baked into the code.
2. **Two layers decide what a store sees.** The subscription **plan** decides what a store is allowed to use
   (`backend/src/config/plans.ts`). The store's own **settings** decide what it actually shows
   (`store_settings.enabled_modules`).
3. **Keep the store's card terminal.** Atarline records how a customer paid ("Card (Square)", "Cash"...).
   Card payments run on the store's existing terminal. Built-in card processing (Stripe Terminal) is post-MVP.
4. **Money is counted honestly.** Carrier bill money collected at the counter is not store revenue; the
   commission is earned later. Reports keep store revenue, carrier money and expected commission apart.
5. **Every ID from the browser is checked against the caller's store** (`utils/tenantRefs.ts`), and prices
   always come from the database.

## Store settings

| Area | What each store can set | Default |
|---|---|---|
| Carriers | Its own carriers list | Common US carriers (AT&T, T-Mobile, Verizon, Metro, Cricket, Boost, Spectrum, Xfinity…) |
| Bill-payment earnings | Per carrier: commission paid by the carrier (% or flat), and/or a fee charged to the customer | Commission, no customer fee |
| Payment services | Where bill payments are made: carrier dealer site, or a named service covering several carriers | Carrier dealer site |
| Payment methods | The list offered at checkout | Cash, Card |
| Tax | Store tax rate; taxable yes/no per product or service (carrier bill payments are usually not taxed) | Store rate, taxable |
| Receipts | Paper width (58 or 80mm), footer text, logo | 80mm |
| Modules | Repairs, bill payments, IMEI phones, trade-ins on or off | Trade-ins off, rest on |
| Look | Main, highlight and warning colors (presets or custom); light/dark is per person | Blue #1E8BF0, lime #DEF01D, red #F0281D |
| Reminders | On/off; which ones (bill due, overdue, repair ready) and how many days; send hours; reply-to; wording | Off; when on: all three, 2 days before / 1 day after, 9 AM–8 PM |

## MVP steps

### 1. Foundation ✅
- Security fixes: superadmin check fails closed; checkout prices and employee come from the server; IDs
  checked against the store; login requires a Store ID; CORS allow-list; security headers; login rate limit.
- Stripe signup price check fixed; Stripe is optional (stores can be created with `npm run store:create`).
- One schema, as migrations in `backend/migrations/` (`npm run db:migrate`).
- `billing_exempt` stores: free, full access, never touched by Stripe.
- Store ID login, remembered on each device.
- Device passcodes encrypted (`DATA_ENCRYPTION_KEY`).
- `store_settings` table and `GET/PUT /api/settings`.
- The backend serves the built frontend (one service, one domain).

### 2. Repair tickets end to end ✅
Intake (customer, device, problem, passcode, estimate, deposit) → status board → parts used come out of
inventory → printed claim slip → pay and mark picked up. "Ready for pickup" notification (step 6).

Done:
- Migration `003_repair_workflow.sql`: per-store ticket numbers (#1, #2, …), condition notes, internal notes,
  ready-by date, technician, picked-up time, the status list below, and a `repair_ticket_events` history.
- Statuses: Checked in → In progress → Waiting for parts → Ready for pickup → Picked up (or Cancelled).
  Pickup is its own action so it can take the final payment. A ticket can't be cancelled while money is
  paid on it (refund first), and a picked-up ticket is locked.
- Intake in one screen: find a customer by name/phone or add one, pick or add a device (passcode stored
  encrypted, never printed), problem, condition, quote, ready-by, technician, optional deposit.
- Board ("In the shop") with overdue tickets in red; "All tickets" list with search by ticket number, name,
  phone, model, IMEI or problem.
- Ticket page: status buttons, parts by scanning a barcode or searching (stock goes down, comes back when
  removed), payments, refunds (admins), pickup with "leave a balance" option, history, job cost/profit
  (admins).
- Claim slip + device tag printed on the store's receipt width (58/80mm), with the store's repair terms
  (editable in settings, `repair_terms`).
- Payments go through the shared sale service (`services/sale.service.ts`), which step 4 (checkout) reuses.
- API checks: `npm run test:api` against a dev server on a freshly reset database.

The Inventory page came with step 4.

### 3. Carrier bill payments ✅
- Carriers per store, with commission settings (step 1 defaults).
- Payment entry: customer, carrier, account phone/number, amount (varies monthly; the plan amount is only a
  default), payment service used, **carrier confirmation number**, employee, time.
- Account PINs encrypted like device passcodes.
- Printed receipt.
- Monthly commission report by carrier and payment service, so the store can check what the carrier paid.

Done:
- Migration `004_bill_payments.sql`: `carriers` (commission as % / $ per payment / none, and the store's
  default customer fee), `bill_payment_services` (every store starts with "Carrier dealer site"), customer
  accounts gain carrier, account number, name on account and an encrypted PIN, and `payment_history` became
  the bill payment record (receipt number per store, fee, method, where it was sent, confirmation number,
  expected commission, employee, void reason). Voided payments are kept.
- Bill money is **not** store revenue, so it is kept out of `sales`; only the fee and the commission are the
  store's. Carrier bills no longer count in "balance due" (that's money owed to the store).
- Due status per account, in the store's time zone (new setting `timezone`): paid / due soon / overdue /
  not due yet. A payment after the last due date covers the next one. "Due soon" window is a setting
  (`bill_due_soon_days`). Unit tested in `utils/billCycle.test.ts`. This is what step 6 reminders will use.
- Bill pay page: take a payment (find a saved account by phone/name/number, or type a carrier + number for a
  walk-in and optionally save it to a customer), the day's payments with totals, add missing confirmation
  numbers later, reprint, void (admins), "Due" list, commission report with CSV download (admins), and
  setup for carriers, payment services and bill settings (admins). Common US carriers are one-click
  suggestions, nothing is pre-loaded, so stores elsewhere aren't stuck with them.
- The usual payment service is remembered per carrier on each device.
- Customer page: accounts with status, "Pay bill", recent bill payments.
- Only admins add carriers; staff pick from the list (accounts can't create carriers from a typed name).

### 4. Checkout (POS) ✅
- Cart with barcode scanning (scanners type into the search box like a keyboard).
- **Phones tracked by IMEI**: a `product_units` table, one row per phone (IMEI unique per store, condition,
  carrier lock, cost, status). Scanning an IMEI sells that exact phone and adds it to the customer's devices.
- Repair balances, tax per line, payment method from the store's list.
- Receipts sized to the store's paper width; void/refund that puts stock back.

Done:
- Migration `005_checkout.sql`: products gain `track_imei`, `is_taxable`, `is_active` (archive instead of
  delete; barcodes are unique per store, they were unique across all stores before); `product_units` (one
  row per phone: IMEI or serial, condition, carrier lock, color, storage, its own cost and price, status in
  stock / sold / removed); sales gain a receipt number per store, subtotal, tax, a note and a link to the
  sale they refund; sale lines keep a description, the IMEI sold, the shelf price (to show discounts), their
  tax and how much of them was refunded.
- IMEIs are checked when typed or scanned: 15-digit IMEIs must pass the check digit (catches typos);
  serials and MEIDs are accepted as-is (`utils/imei.ts`, unit tested).
- Checkout page (`/checkout`, where staff land after login): one scan box for IMEIs, barcodes and product
  names. Scanning a phone's IMEI adds that phone; scanning the box barcode of a phone model asks which
  phone; a sold or unknown code says so ("already sold on receipt #12"). Admins can change a line's price
  (discounts show on the receipt; staff sell at the listed price, enforced by the server), quantity for
  counted items. Optional customer: shows their repairs with
  a balance to pay in the same sale, and a phone they buy is saved to their devices. Tax per taxable line
  at the store's rate (repair payments are not taxed). Cash received, quick amounts and change due.
  The receipt prints automatically (can be turned off per device).
- Sales tab: the day's sales with totals by payment method and tax, search all sales by receipt #, IMEI,
  customer, phone or item. Receipt detail, reprint, and refunds (admins): pick lines and quantities, the
  refund method and a reason. A refund is its own receipt (negative amounts) linked to the original;
  phones and products go back in stock and repair payments come off the ticket.
- Setup tab (admins): the sales tax rate, set by each store. New stores start at 0% (migration
  `006_store_tax_default.sql`) and admins see a reminder at the register until they set one.
- Inventory page (`/inventory`): products with search, category and low-stock filters; add/edit/archive,
  "received more" / "counted the shelf" for counted items, and for phones: receive by scanning IMEIs (one
  per line, details apply to the batch; nothing is saved if one IMEI is wrong), list in stock / sold /
  removed, and take a phone out of stock with a reason. Costs are only shown to admins.
- Phones tracked by IMEI can't be used up as repair parts (their stock is their units).
- API checks: `test/api/checkout.api.mjs`, part of `npm run test:api`.

Not yet: trade-ins (after the MVP), gift cards / split payments (one payment method per sale; ring up two sales to split).

### 5. End-of-day report ✅
Sales by payment method and cash expected in the drawer, split three ways:
store revenue · carrier money collected (not the store's) · commission expected.

Done:
- End of day page (`/end-of-day`, all plans): one business day in the store's time zone, with the day
  picker for past days.
  - The split: **store money** (sales after refunds, before tax, plus bill pay fees), **carrier money**
    (customers' bills collected; not the store's), **commission expected** from the carriers (admins only),
    and **sales tax** collected, kept apart.
  - Money by payment method, sales and bill payments side by side (card totals to check against the card
    terminal's batch).
  - Sales by kind (phones, products, repair payments), refunds, tax, discounts given; bill payments by
    carrier with fees and commission; voided payments listed but not counted; a warning for bill payments
    still missing a confirmation number; totals per employee (admins).
- Cash drawer: starting cash (a store setting, `drawer_starting_cash`, editable per day) + cash sales + cash
  bill payments − cash paid out / taken to the safe (needs a note) = expected. Count the drawer (optionally
  by bills and coins, for US dollars) and see over/short as you type.
- Closing the day (migration `007_end_of_day.sql`, `day_closes`): saves the count, over/short, who closed it
  and a snapshot of the day's totals. Anyone on staff can close the day once; only admins can change it
  after (who changed it is kept). If something on a closed day changes later (e.g. a bill payment is voided),
  the page says so.
- Each store chooses how it closes (End of day → Setup, admins; migration `008_day_close_preferences.sql`):
  - How each day starts: the same amount every day (`fixed`, the float) or whatever was left at the last
    close (`carry_over`: counted minus the deposit).
  - Who can close: anyone on staff, or admins only.
  - Blind count: staff count the drawer without seeing the expected amount or the day's totals; admins see
    how it came out (over/short).
  - A deposit (bank or safe) at closing, so the page shows what's left in the drawer.
  The defaults (fixed amount, anyone closes, no blind count) keep the simplest setup.
- History (admins): the last 31 closed days with store money, carrier money, expected vs counted and
  over/short, plus the starting cash setting.
- Printable end-of-day report on the receipt printer, with a signature line.
- API checks: `test/api/endOfDay.api.mjs`, part of `npm run test:api`.

Not yet: logging paid outs during the day (one total with a note at closing for now), more than one drawer
or shift per day, and month/date-range reports (the Pro "reports" module).

### 6. Reminders and notifications (email first) ✅
Done:
- Three reminders, each switched on or off per store (Reminders → Setup, admins; migration `009_reminders.sql`):
  - **Bill due soon**: N days before a saved carrier account's due day (default 2), if not paid yet.
  - **Bill overdue**: N days after a missed due date (default 1). Only within a week of it, so old debts
    aren't emailed when a store first turns reminders on.
  - **Repair ready**: when a repair is marked ready for pickup, with the balance due. If it goes back to work
    and is ready again, the customer gets a new email.
- Sent from the platform with the store's name in the From; replies go to the store (its contact email or a
  reply-to address it sets). Any SMTP email service works (`SMTP_HOST`, `EMAIL_FROM`); in development emails
  are only printed. Every email ends with the store's details and an unsubscribe link (also the one-click
  unsubscribe email apps show).
- Each store sets the send hours (store time zone, default 9 AM–8 PM) and can rewrite each email's subject
  and text with fill-ins like `{customer_first_name}`, `{carrier}`, `{due_date}`, `{device}`, with a preview
  and a test email.
- Consent on the customer: `email_opt_in` with when and how (staff, or the customer's unsubscribe link). Any
  staff member can record it from the customer page or the repair page, or tick it at repair intake. Text
  consent is recorded too, ready for texting later.
- The server checks every 5 minutes (or `npm run reminders:run` from cron). Each reminder is claimed in the
  `notifications` log before sending, so nobody gets the same message twice, even with two servers; failed
  sends are retried up to 3 times.
- Reminders page: **Today** (admins: going out, already sent, and customers with something due who can't be
  reminded because they didn't agree or have no email, so staff can ask them), **Sent** (everyone, with the
  full email and any error), **Setup** (admins). "Send now" sends what's due right away.
- API checks: `test/api/reminders.api.mjs`, part of `npm run test:api`; wording and send hours in unit tests.

Not yet: text messages (see "After the MVP"), a reminder when a repaired device hasn't been picked up after
some days, and the email service account itself (set up with the deploy in step 7).

### Redesign (before the pilot) ✅
- Light and dark mode; store colors in Settings; Atkinson Hyperlegible Next font, 16px text, 44px targets.
- Labeled sidebar grouped by task (drawer on phones), top bar with search across customers, repairs and products.
- Home screen: today vs the same day last week, ready for pickup, bills to call about, running low,
  commission (admins), 14-day chart with a table view, best sellers.
- Checkout: product grid with category filters next to the order panel. Customers: list rebuilt;
  "New repair" and "Edit customer" work on the customer page.
- Design notes: [`DESIGN.md`](DESIGN.md). API checks: `test/api/dashboard.api.mjs`.

### Store barcodes and labels
- Products with no barcode get the store's own (approach A: one barcode per case type and phone model).
  Codes are EAN-13 starting with `20`, the range GS1 keeps for in-store use, counted per store
  (`store_settings.next_store_barcode`) and never repeated. Made when adding a product (on by default for
  everything but phones) or later from Inventory or the label dialog. Admins only.
- Label printing: pick products in Inventory (or "Labels" on a row), choose how many of each, print on a
  2" x 1" or 2.25" x 1.25" roll or Avery 5160 sheets (skipping labels already used). Name, price and
  barcode; existing barcodes print as EAN-13, UPC-A or Code 128. After adding stock, Atarline offers to
  print labels for it.
- API checks: `test/api/barcodes.api.mjs`.

Not yet: per-design variants of cases; a store logo upload; the app's final name.

### Passwords and logins
- "Forgot your password?" on the login page: Store ID plus username or email; emails a link that works once,
  for 1 hour (only its hash is stored). The answer is the same whether or not the login exists.
- My account (header menu): change password, and the email used for resets. Both need the current password.
- Employees, rebuilt: add logins (staff or admin, optional email), edit name, email and role, set a new password
  for someone without email, turn a login off when someone leaves (and back on).
- Any password change logs that person out on every other device, and the login page says why.
- `npm run user:reset-password` for when the only admin is locked out.
- API checks: `test/api/passwords.api.mjs`.

### 7. Deploy and pilot
Set up (see [`DEPLOY.md`](DEPLOY.md)): GitHub Actions CI on every push (backend unit and API tests,
frontend unit tests and build, a browser smoke test of the production build); `render.yaml` deploys
`main` to Render only after CI passes, running migrations first; Dependabot opens monthly update PRs.
Still to do by hand: the Render and Resend accounts, the store's data, a restore test.
- Hosting: Render (web service + managed Postgres). Email: Resend (free tier is enough for the pilot).
- One Render web service (backend serving the frontend) + managed Postgres with daily backups.
- An email service account (Resend, or Postmark) with the sending domain verified (SPF/DKIM), and
  `SMTP_*`, `EMAIL_FROM`, `APP_URL` set.
  Test a restore once. A separate staging environment for trying changes.
- Run alongside the store's paper system for 1–2 weeks before switching fully.
- Spend a day at the counter watching staff use it.

## Also needed before the pilot
- Backend API checks cover the money paths (checkout, refunds, repair payments, bill payments); they run
  in CI on every push.
- ~~Product import from a spreadsheet~~ Done: Inventory or Customers → Import from spreadsheet (products,
  customers and their bill-pay accounts).
- ~~Error tracking~~ Done: Sentry, once `SENTRY_DSN` is set (`docs/DEPLOY.md`, step 6).

## After the MVP
- **Trade-ins / buying used phones** (optional module): seller ID details and a holding period, both set per
  store because state laws differ. Units enter inventory as used, "on hold" until the period ends.
- **Text messages**: US 10DLC registration is per business, so each store gets its own Twilio sub-account.
  A possible paid add-on.
- Subdomains per store (they would fill in the Store ID automatically) and white-labeling.
- PostgreSQL row-level security, multiple locations, reports and analytics, email campaigns.
- Built-in card processing (Stripe Terminal + Connect) for stores without a terminal.

## Counter hardware (first store)
- PC at the counter (a tablet is optional later, e.g. at the repair bench or for intake signatures).
- USB barcode scanner: works as a keyboard, no setup.
- Thermal receipt printer: to skip the print dialog, start Chrome with `--kiosk-printing` so receipts go
  straight to the default printer. Cash drawers that plug into the printer can open on every print.
