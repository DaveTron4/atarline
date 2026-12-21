// An admin's cost PIN: with one set, costs, commissions and the commission report stay hidden on that admin's
// login until the PIN is typed; then shown for 15 minutes. Wrong PINs lock it; a new PIN ends old unlocks.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
import pg from 'pg';
import 'dotenv/config';

const A = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
const db = new pg.Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL }
    : { host: process.env.PGHOST, port: Number(process.env.PGPORT ?? 5432), user: process.env.PGUSER, password: process.env.PGPASSWORD, database: process.env.PGDATABASE }
);
let failures = 0;
const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', String(JSON.stringify(detail)).slice(0, 400)); }
};
const loginBody = async (username) => {
  const r = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, subdomain: 'atarline' }) });
  return r.json();
};
const as = (token, unlock) => async (method, path, body) => {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  if (unlock) headers['X-Cost-Unlock'] = unlock;
  const r = await fetch(`${A}${path}`, { method, headers, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null, locked: r.headers.get('x-costs-locked') === '1' };
};
const COSTS = /"(cost|unit_cost|parts_cost|commission_amount|commission_value)":/;
const hasCosts = (r) => COSTS.test(JSON.stringify(r.body));
const adminLogin = await loginBody('atarlineAdmin');
const token = adminLogin.token;
const admin = as(token);
const staff = as((await loginBody('atarlineEmployee')).token);

try {
  // ---------- No PIN: as before ----------
  check('no PIN yet', adminLogin.user?.hasCostPin === false && (await admin('GET', '/auth/me')).body.has_cost_pin === false, adminLogin.user);
  let r = await admin('GET', '/products');
  check('without a PIN an admin sees costs', hasCosts(r) && !r.locked, r.locked);

  // ---------- Setting a PIN ----------
  r = await admin('PUT', '/auth/me/cost-pin', { current_password: 'wrong', pin: '2468' });
  check('setting a PIN needs the password', r.status === 400, r);
  for (const pin of ['123', '123456789', '12a4', 1234]) {
    r = await admin('PUT', '/auth/me/cost-pin', { current_password: PASSWORD, pin });
    check(`PIN must be 4 to 8 digits (${JSON.stringify(pin)})`, r.status === 400, r);
  }
  r = await staff('PUT', '/auth/me/cost-pin', { current_password: PASSWORD, pin: '2468' });
  check('staff have no cost PIN', r.status === 403, r);
  r = await admin('PUT', '/auth/me/cost-pin', { current_password: PASSWORD, pin: '2468' });
  check('set a PIN', r.status === 200 && r.body.has_cost_pin === true, r);
  const row = (await db.query(`SELECT cost_pin_hash FROM users WHERE username = 'atarlineAdmin'`)).rows[0];
  check('the PIN is stored hashed', row.cost_pin_hash && !row.cost_pin_hash.includes('2468') && row.cost_pin_hash.startsWith('$2'), row);
  check('the app is told there is a PIN', (await admin('GET', '/auth/me')).body.has_cost_pin === true && (await loginBody('atarlineAdmin')).user.hasCostPin === true);

  // ---------- Locked ----------
  const pages = ['/products', '/products/1', '/repairs/1', '/bill-payments', '/bill-payments/carriers'];
  for (const path of pages) {
    r = await admin('GET', path);
    check(`locked: GET ${path} has no costs`, r.status === 200 && !hasCosts(r) && r.locked, { status: r.status, locked: r.locked });
  }
  r = await admin('GET', '/bill-payments/report');
  check('locked: the commission report needs the PIN', r.status === 403, r);
  r = await admin('GET', '/dashboard');
  check('locked: no commission on the dashboard', r.body.commission_this_month === null, r.body.commission_this_month);
  r = await admin('GET', '/end-of-day');
  check('locked: no commission at end of day, per-person totals still there', r.status === 200 && !/commission/.test(JSON.stringify(r.body)) && Array.isArray(r.body.by_employee), r.body);
  r = await admin('GET', '/users');
  check('locked: other admin pages still work', r.status === 200, r.status);

  // A locked admin's save keeps the cost (it can't be changed without seeing it)
  r = await admin('PUT', '/products/1', { name: 'iPhone 13 Screen (OLED)', cost: 0 });
  const after = (await db.query('SELECT cost FROM products WHERE id = 1')).rows[0];
  check("locked: saving a product doesn't change its cost", r.status === 200 && Number(after.cost) > 0, after);

  // ---------- Unlocking ----------
  r = await admin('POST', '/auth/unlock-costs', { pin: '1111' });
  check('a wrong PIN does not unlock', r.body.ok === false && !r.body.token && /4 tries left/.test(r.body.error), r.body);
  r = await admin('POST', '/auth/unlock-costs', { pin: '2468' });
  check('the right PIN unlocks for 15 minutes', r.body.ok === true && typeof r.body.token === 'string'
    && Math.abs(new Date(r.body.expires_at).getTime() - Date.now() - 15 * 60_000) < 60_000, r.body);
  const unlock = r.body.token;
  const unlocked = as(token, unlock);
  r = await unlocked('GET', '/products');
  check('unlocked: costs are shown', hasCosts(r) && !r.locked, r.locked);
  r = await unlocked('GET', '/bill-payments/report');
  check('unlocked: the commission report opens', r.status === 200, r.status);
  r = await unlocked('GET', '/dashboard');
  check('unlocked: commission on the dashboard', r.body.commission_this_month !== null, r.body.commission_this_month);

  // The unlock only works with this admin's own login, and isn't a login itself
  r = await as((await loginBody('atarlineEmployee')).token, unlock)('GET', '/products');
  check("another login can't use the unlock", !hasCosts(r), r.status);
  r = await fetch(`${A}/products`, { headers: { Authorization: `Bearer ${unlock}` } });
  check("the unlock can't be used to log in", r.status === 403, r.status);
  r = await as(token, token)('GET', '/products');
  check("a login token doesn't unlock", !hasCosts(r) && r.locked, r.locked);

  // ---------- Wrong tries lock the PIN ----------
  // (the right PIN above started the count again)
  for (let i = 0; i < 5; i++) r = await admin('POST', '/auth/unlock-costs', { pin: '0000' });
  check('5 wrong PINs in a row lock it', r.body.ok === false && /15 minutes/.test(r.body.error), r.body);
  r = await admin('POST', '/auth/unlock-costs', { pin: '2468' });
  check('...even the right PIN waits 15 minutes', r.status === 429, r);
  await db.query(`UPDATE users SET cost_pin_locked_until = NULL WHERE username = 'atarlineAdmin'`);

  // ---------- A new PIN ends old unlocks ----------
  r = await admin('PUT', '/auth/me/cost-pin', { current_password: PASSWORD, pin: '13579' });
  r = await unlocked('GET', '/products');
  check('changing the PIN ends unlocks made with the old one', !hasCosts(r) && r.locked, r.locked);
  r = await admin('POST', '/auth/unlock-costs', { pin: '13579' });
  check('the new PIN unlocks', r.body.ok === true, r.body);

  // ---------- Removing it ----------
  r = await admin('DELETE', '/auth/me/cost-pin', { current_password: 'wrong' });
  check('removing the PIN needs the password', r.status === 400, r);
  r = await admin('DELETE', '/auth/me/cost-pin', { current_password: PASSWORD });
  check('remove the PIN', r.status === 200 && r.body.has_cost_pin === false, r);
  r = await admin('GET', '/products');
  check('without the PIN costs are shown again', hasCosts(r) && !r.locked, r.locked);
  r = await staff('GET', '/products');
  check('staff still never get costs', !hasCosts(r), r.status);
} finally {
  await db.query(`UPDATE users SET cost_pin_hash = NULL, cost_pin_set_at = NULL, cost_pin_failures = 0, cost_pin_locked_until = NULL WHERE username = 'atarlineAdmin'`);
  await db.end();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll cost PIN checks passed');
process.exit(failures ? 1 : 0);
