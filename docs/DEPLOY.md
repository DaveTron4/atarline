# Deploying Atarline

How code gets from GitHub to the store, and the one-time setup to get there.

## How it works

```
push to any branch ──► GitHub Actions CI
                         1. Backend: type check, unit tests, API tests on a fresh database
                         2. Frontend: unit tests, production build
                         3. Smoke test: the production build in a real browser (needs 1 and 2)

merge to main ──► CI passes ──► Render builds ──► database migrations ──► health check ──► live
                  (fails: nothing deploys)        (fails: the old version keeps running)
```

- **CI** is `.github/workflows/ci.yml`. It runs on every push and pull request.
- **CD** is Render, set up by `render.yaml` (a "Blueprint"). Render deploys `main`, and only once
  every CI check on that commit has passed (`autoDeployTrigger: checksPass`).
- **Migrations** (`backend/migrations/`) run before the new version takes traffic. If one fails, the
  deploy stops and the store keeps using the old version.
- **Health check:** Render only switches to the new version once `/api/health` answers, which also
  checks the database.
- **Dependabot** (`.github/dependabot.yml`) opens a monthly pull request with dependency updates. CI
  tests it; merge it when it's green.

## One-time setup

### 1. GitHub

1. Merge the work into `main` (open a pull request from the working branch and merge it once CI is green).
2. Protect `main` so nothing reaches the store without passing CI: GitHub → the repository → **Settings
   → Branches → Add branch ruleset** (or "Add rule") for `main`:
   - Require a pull request before merging.
   - Require status checks to pass: add **Backend (unit + API tests)**, **Frontend (unit tests + build)**
     and **Smoke test (production build in a browser)**. They appear in the list after CI has run once.

### 2. Render

Cost: about $7/month for the web service (Starter) and about $6/month for the database (Basic 256 MB).
Check Render's pricing page for current prices. The free plans don't work here: a free web service sleeps
(the first sale of the morning would wait about a minute) and a free database is deleted after 30 days.

1. Create an account at render.com and add a payment card.
2. Make the encryption key, on any computer with Node.js:
   ```bash
   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
   ```
   **Save it in a password manager now.** It encrypts device passcodes and carrier PINs. If it's lost or
   changed, those can't be read again.
3. Render → **New → Blueprint** → connect GitHub and pick the `atarline` repository. Render reads
   `render.yaml` and shows a web service `tether` and a database `tether-db`.
4. Paste the key into `DATA_ENCRYPTION_KEY` when asked, then **Apply**. Render generates `JWT_SECRET`
   and `SUPER_ADMIN_SECRET` itself.
5. The first deploy takes a few minutes. When it's live, the app is at
   `https://tether-XXXX.onrender.com` (shown at the top of the service page), and at
   `https://app.atarline.com` once step 5 is done.

### 3. Create the store

Render → the `tether` service → **Shell**, then:

```bash
cd backend && npm run store:create:prod -- --name "Store name" --store-id storeid --admin-username owner --admin-email owner@example.com --exempt
```

It asks for the owner's password (hidden as you type, and not saved in the shell history). Log in with that Store ID,
username and password, then add staff under Employees and set up tax, payment types and the drawer.
`--exempt` means the store is never billed.

### 4. Email (customer reminders)

Reminders stay off until this is done. Everything else works without it.

1. You need a domain you own (Atarline uses `atarline.com`). Create an account at resend.com and
   **add the domain**. Resend shows DNS records (SPF, DKIM): add them in Cloudflare (see step 5) and
   wait until Resend shows the domain as verified. Without this, reminder emails land in spam.
2. Resend → **API Keys → Create** (permission: sending access).
3. Render → `tether` → **Environment**, add:

   | Key | Value |
   |---|---|
   | `SMTP_HOST` | `smtp.resend.com` |
   | `SMTP_PASS` | the Resend API key |
   | `EMAIL_FROM` | `reminders@atarline.com` (on the verified domain) |
   | `APP_URL` | `https://app.atarline.com`, already set (used in unsubscribe links) |

   `SMTP_PORT`, `SMTP_SECURE` and `SMTP_USER` are already set by `render.yaml`. Saving restarts the app.
4. In the app, send a test reminder to your own email from Reminders.

### 5. Your own address: app.atarline.com

Done: the app is at `https://app.atarline.com`. The domain `atarline.com` is registered at Cloudflare,
and its DNS is managed there. To set it up again, or to move the app to another address:

1. Render → `tether` → **Settings → Custom Domains** → **Add Custom Domain** → `app.atarline.com`.
   Render shows a **CNAME target**: the service's `….onrender.com` address.
2. Cloudflare → `atarline.com` → **DNS → Records → Add record**:

   | Type | Name | Target | Proxy status |
   |---|---|---|---|
   | `CNAME` | `app` | the `….onrender.com` address from Render | **DNS only** (gray cloud) |

   Keep the proxy off: Render makes and renews the HTTPS certificate itself, and the Cloudflare proxy can
   get in the way of that.
3. Render → **Verify** next to the domain. It can take from a few minutes to an hour; Render then adds
   the HTTPS certificate.
4. Render → `tether` → **Environment** → `APP_URL` = `https://app.atarline.com` (already set). Links in
   emails, such as unsubscribe links, use it.

The `….onrender.com` address keeps working too.

**Planned addresses** (not set up yet):

| Address | Will go to |
|---|---|
| `www.atarline.com` | The landing page, once there is one. Its host (Cloudflare Pages, Framer, Webflow, Vercel...) says which DNS record to add for `www`. |
| `atarline.com` | A Cloudflare **Redirect Rule** to `https://www.atarline.com` (301). A redirect needs a proxied DNS record to answer on: an `A` record for `@` to `192.0.2.1` (a placeholder address that goes nowhere) with the proxy **on**. |

Until then, `atarline.com` and `www.atarline.com` don't load anything. If they're needed before the
landing page exists, point both at the app the same way, with a **302** (temporary) redirect to
`https://app.atarline.com`. Browsers remember a 301, and would keep sending people to the app after the
landing page is up.

**Email records** for reminders (step 4): add each DNS record Resend shows for `atarline.com` in
Cloudflare exactly as shown. Email records are always **DNS only**.

### 6. Error alerts (Sentry)

So a crash at the counter sends you an email, instead of someone having to remember to tell you.

1. Create a free account at sentry.io. Create a project: platform **Node.js** (one project covers the server
   and the staff's browsers; browser errors are sent through the server).
2. Sentry → the project → **Settings → Client Keys (DSN)** → copy the DSN.
3. Render → `tether` → **Environment**, add `SENTRY_DSN` = the DSN. Saving restarts the app; the log then
   shows "Error alerts on (Sentry)".
4. Sentry → **Alerts**: the default rule emails you on each new kind of problem. That's enough to start.

What's sent: the error, its stack trace, the page or API route, the store's id and the login's id (look them up
in Atarline), and the browser's name. Not sent: names, emails, phone numbers, PINs, request bodies, headers,
cookies or query strings. Each error is tagged `source` = `server`, `browser` or `scheduler`.

Optional: an uptime monitor (Sentry → Uptime, or UptimeRobot) on `https://<your address>/api/health`, which
also checks the database, emails you if the app goes down.

## Day to day

- **Someone forgot their password:**
  - They use "Forgot your password?" on the login page, if their login has an email (set under My account,
    or by an admin under Employees). This needs email set up (step 4).
  - No email: an admin taps their name under Employees and sets a new one.
  - The only admin is locked out and has no email: Render → `tether` → **Shell**:
    ```bash
    cd backend && npm run user:reset-password:prod -- --store-id storeid --username owner --email owner@example.com
    ```
    `--email` is optional but means they can reset it themselves next time.
- **Someone leaves the store:** Employees → their name → **Turn off login**. They're logged out at once; their
  sales stay in the history.

- **Ship a change:** pull request → CI green → merge. Render deploys a few minutes later.
- **See what happened:** Sentry (errors, with the store and login ids), Render → `tether` → **Events**
  (deploys) and **Logs**.
- **Bring in the store's existing products or customers:** Inventory (or Customers) → **Import from
  spreadsheet**. It shows what will happen to each row before saving; importing the same file twice adds nothing.
- **Undo a bad deploy:** Render → `tether` → **Events** → an earlier deploy → **Rollback**. A rollback
  doesn't undo database migrations, so migrations must keep working with the previous version
  (add columns and tables; don't rename or drop them in the same release that stops using them).
- **Backups:** paid Render databases include point-in-time recovery (Render → `tether-db` → **Recovery**;
  how many days are kept depends on the plan). Before the pilot, practise once: restore to a new database
  and check the data is there.
- **The database can't be reached from the internet** (`ipAllowList: []`). Use the service's Shell for
  one-off commands.

## Run the checks on your computer

With the backend running on a freshly reset database (`npm run db:reset`, then `npm run dev`):

```bash
cd backend && npm test && npm run test:api
```

```bash
cd frontend && npx ng test --watch=false
```

The smoke test needs the production build served by the backend (`npm run build` in `frontend`, then
restart the backend) and Playwright (`npm install` at the repository root, then
`npx playwright install chromium`):

```bash
npm run test:smoke
```

## Not set up yet

- **The landing page** at `www.atarline.com`, with `atarline.com` redirecting to it. See step 5.
- **Email reminders** through Resend. See step 4.
- **A staging copy** for trying changes before they reach the store. It would be a second service and
  database in `render.yaml` that deploys from a `staging` branch (about another $13/month).
