// Smoke test: the production build, served by the backend, loads and the main pages work in a real browser.
// Run against a server on a seeded database (npm run db:reset):
//   BASE_URL=http://localhost:3000 node e2e/smoke.mjs
// Fails on any page that doesn't show its heading or logs a browser error.
import { createRequire } from 'node:module';

const { chromium } = createRequire(import.meta.url)('playwright');

const BASE = process.env.BASE_URL ?? 'http://localhost:3000';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
let failures = 0;

const check = (label, ok, detail) => {
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${label}`);
  if (!ok) {
    failures++;
    if (detail) console.log('      ', String(detail).slice(0, 400));
  }
};

const browser = await chromium.launch();

const run = async (user, viewport, pages) => {
  const context = await browser.newContext({ viewport });
  const page = await context.newPage();
  const errors = [];
  page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
  page.on('pageerror', (e) => errors.push(e.message));

  await page.goto(`${BASE}/login`);
  await page.fill('#storeId', 'atarline');
  await page.fill('#username', user);
  await page.fill('#password', PASSWORD);
  await page.click('button[type=submit]');
  try {
    await page.waitForURL('**/dashboard', { timeout: 15000 });
    check(`${user} (${viewport.width}px): logs in and lands on the home page`, true);
  } catch (err) {
    check(`${user} (${viewport.width}px): logs in and lands on the home page`, false, err.message);
    await context.close();
    return;
  }

  for (const [path, heading] of pages) {
    await page.goto(`${BASE}${path}`);
    try {
      await page.getByRole('heading', { level: 1, name: heading }).waitFor({ timeout: 10000 });
      check(`${user} (${viewport.width}px): ${path} shows "${heading}"`, true);
    } catch (err) {
      check(`${user} (${viewport.width}px): ${path} shows "${heading}"`, false, err.message);
    }
  }
  check(`${user} (${viewport.width}px): no browser errors`, errors.length === 0, errors.join('\n'));
  await context.close();
};

const desktop = { width: 1440, height: 900 };
const phone = { width: 375, height: 812 };
const shared = [
  ['/checkout', 'Checkout'],
  ['/inventory', 'Inventory'],
  ['/clients', 'Customers'],
  ['/repairs', 'Repairs'],
  ['/account', 'My account'],
];

try {
  await run('atarlineAdmin', desktop, [...shared, ['/settings', 'Settings'], ['/employees', 'Employees'], ['/import', 'Import from a spreadsheet']]);
  await run('atarlineEmployee', phone, shared);

  // Logged out: the forgot-password page opens from the login page
  const page = await browser.newPage();
  await page.goto(`${BASE}/login`);
  await page.getByRole('link', { name: 'Forgot your password?' }).click();
  try {
    await page.getByRole('heading', { level: 1, name: 'Forgot your password?' }).waitFor({ timeout: 10000 });
    check('forgot-password page opens from the login page', true);
  } catch (err) {
    check('forgot-password page opens from the login page', false, err.message);
  }

  // An unknown address shows the app's own "not found" page, not a server error
  const res = await page.goto(`${BASE}/no-such-page`);
  check('unknown page returns the app', res?.status() === 200, res?.status());
  const health = await page.request.get(`${BASE}/api/health`);
  check('health check answers', health.ok(), health.status());
} finally {
  await browser.close();
}

if (failures) {
  console.log(`\n${failures} smoke check(s) failed`);
  process.exit(1);
}
console.log('\nAll smoke checks passed');
