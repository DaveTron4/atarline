// One store can never see or change another store's data, and a login can't be forged or outlive its rights.
// Store A (atarline) makes one of everything; store B (quickfix) then tries every route with A's IDs.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
import pg from 'pg';
import jwt from 'jsonwebtoken';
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
const login = async (username, subdomain) => {
  const r = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, subdomain }) });
  const body = await r.json();
  if (!body.token) throw new Error(`Couldn't log in as ${username}: ${JSON.stringify(body)}`);
  return body.token;
};
const as = (token) => async (method, path, body) => {
  const r = await fetch(`${A}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  let parsed = null;
  try { parsed = text ? JSON.parse(text) : null; } catch { parsed = text; }
  return { status: r.status, body: parsed };
};
const ok = (r, label) => {
  if (r.status >= 300) throw new Error(`Setup failed (${label}): ${r.status} ${JSON.stringify(r.body)}`);
  return r.body;
};

// Store B gets every module for this test, so a plan limit can't hide a leak
const qfTier = (await db.query(`SELECT subscription_tier FROM tenants WHERE subdomain = 'quickfix'`)).rows[0].subscription_tier;
await db.query(`UPDATE tenants SET subscription_tier = 'pro' WHERE subdomain = 'quickfix'`);

try {
  const owner = as(await login('atarlineAdmin', 'atarline'));
  const other = as(await login('qfAdmin', 'quickfix'));
  check('store B is logged in to store B', (await other('GET', '/auth/me')).body?.store_id === 'quickfix');

  // ---------- Store A makes one of everything ----------
  const tag = Date.now().toString().slice(-6);
  // A valid IMEI (Luhn check digit) that's new each run
  const imei = ((body) => {
    const sum = [...body].reverse().reduce((t, ch, i) => { let d = Number(ch) * (i % 2 === 0 ? 2 : 1); if (d > 9) d -= 9; return t + d; }, 0);
    return body + ((10 - (sum % 10)) % 10);
  })(`4901${tag}0000`);
  const client = ok(await owner('POST', '/clients', { full_name: `Private Person ${tag}`, phone_number: `404555${tag.slice(-4)}`, email: `private${tag}@example.com` }), 'client');
  const device = ok(await owner('POST', '/devices', { client_id: client.id, manufacturer: 'Apple', model: 'iPhone 14', imei_serial: `35${tag}0000001`, device_passcode: '4321' }), 'device');
  const intake = ok(await owner('POST', '/repairs', {
    client_id: client.id, device_id: device.id, issue_description: 'Screen', quoted_price: 100, deposit: { amount: 20, payment_method: 'Cash' },
  }), 'repair');
  const ticket = intake.ticket ?? intake;
  const part = ok(await owner('POST', '/products', { name: `Secret Part ${tag}`, price: 50, cost: 10, stock_quantity: 5, category: 'Parts' }), 'part');
  const phone = ok(await owner('POST', '/products', { name: `Secret Phone ${tag}`, price: 300, track_imei: true, category: 'Phones' }), 'phone product');
  ok(await owner('POST', `/products/${phone.id}/units`, { imeis: [imei] }), 'unit');
  const unit = ok(await owner('GET', `/products/${phone.id}/units`), 'units')[0];
  const withPart = ok(await owner('POST', `/repairs/${ticket.id}/parts`, { product_id: part.id, quantity: 1 }), 'repair part');
  const partLine = (withPart.parts ?? []).at(-1);
  const sale = ok(await owner('POST', '/sales', { payment_method: 'Cash', client_id: client.id, items: [{ product_id: part.id, quantity: 1 }] }), 'sale').sale;
  const carrier = ok(await owner('POST', '/bill-payments/carriers', { name: `Secret Wireless ${tag}` }), 'carrier');
  const service = ok(await owner('POST', '/bill-payments/services', { name: `Secret Portal ${tag}` }), 'service');
  const account = ok(await owner('POST', '/subscriptions', { client_id: client.id, carrier_id: carrier.id, account_number: `555${tag}`, account_pin: '8642', payment_due_day: 5 }), 'account');
  const payment = ok(await owner('POST', '/bill-payments', { subscription_id: account.id, amount: 40, payment_method: 'Cash', payment_service_id: service.id }), 'bill payment');
  const users = ok(await owner('GET', '/users'), 'users');
  const staffUser = users.find((u) => u.username === 'atarlineEmployee');
  check('setup: store A has one of everything', [client, device, ticket, part, phone, unit, partLine, sale, carrier, service, account, payment, staffUser].every((x) => x?.id), {
    unit, partLine,
  });

  // ---------- Store B reads by ID: never found ----------
  const reads = [
    `/clients/${client.id}`, `/clients/${client.id}/summary`,
    `/devices/${device.id}`,
    `/repairs/${ticket.id}`,
    `/products/${part.id}`, `/products/${phone.id}/units`,
    `/sales/${sale.id}`,
    `/subscriptions/${account.id}`, `/subscriptions/${account.id}/pin`,
    `/bill-payments/${payment.id}`,
    `/users/${staffUser.id}`,
  ];
  for (const path of reads) {
    const r = await other('GET', path);
    check(`store B can't read GET ${path}`, r.status === 404, r);
  }

  // ---------- Store B filters its lists by A's IDs: nothing comes back ----------
  const lists = [
    `/devices/client/${client.id}`,
    `/repairs?client_id=${client.id}`,
    `/repairs/by-client?client_id=${client.id}`,
    `/subscriptions?client_id=${client.id}`,
    `/bill-payments?client_id=${client.id}`,
    `/sales?client_id=${client.id}`,
  ];
  for (const path of lists) {
    const r = await other('GET', path);
    const rows = Array.isArray(r.body) ? r.body : r.body?.rows ?? r.body?.items ?? [];
    check(`store B's list is empty: GET ${path}`, (r.status === 404 || r.status === 400) || (r.status === 200 && rows.length === 0), r);
  }

  // ---------- Store B searches for A's data: nothing comes back ----------
  const searches = [
    ['/clients', `?q=Private Person ${tag}`],
    ['/clients', `?q=404555${tag.slice(-4)}`],
    ['/repairs', `?q=35${tag}`],
    ['/products', `?q=Secret`],
    ['/products/lookup', `?code=${imei}`],
    ['/sales', `?q=${imei}`],
    ['/subscriptions', `?q=555${tag}`],
    ['/bill-payments', `?q=555${tag}`],
    ['/bill-payments/carriers', ''],
    ['/bill-payments/services', ''],
    ['/users', ''],
  ];
  for (const [path, query] of searches) {
    const r = await other('GET', `${path}${query}`);
    // A "nothing found for <what you typed>" answer may repeat the search itself
    const text = JSON.stringify(r.body?.type === 'not_found' ? '' : r.body ?? '');
    const leaked = [`Private Person ${tag}`, `Secret Part ${tag}`, `Secret Phone ${tag}`, `Secret Wireless ${tag}`, `Secret Portal ${tag}`, `555${tag}`, 'atarlineEmployee', imei]
      .filter((s) => text.includes(s));
    check(`store B's search shows none of A's data: GET ${path}${query}`, r.status < 500 && leaked.length === 0, { status: r.status, leaked });
  }

  // ---------- Store B changes by ID: never found, nothing changes ----------
  const writes = [
    ['PUT', `/clients/${client.id}`, { full_name: 'Hacked' }],
    ['PATCH', `/clients/${client.id}/consent`, { email_opt_in: true }],
    ['DELETE', `/clients/${client.id}`],
    ['PUT', `/devices/${device.id}`, { model: 'Hacked' }],
    ['DELETE', `/devices/${device.id}`],
    ['PUT', `/repairs/${ticket.id}`, { issue_description: 'Hacked' }],
    ['POST', `/repairs/${ticket.id}/status`, { status: 'Cancelled' }],
    ['POST', `/repairs/${ticket.id}/parts`, { product_id: part.id, quantity: 1 }],
    ['DELETE', `/repairs/${ticket.id}/parts/${partLine.id}`],
    ['POST', `/repairs/${ticket.id}/payments`, { amount: 1, payment_method: 'Cash' }],
    ['POST', `/repairs/${ticket.id}/refunds`, { amount: 20, payment_method: 'Cash' }],
    ['POST', `/repairs/${ticket.id}/pickup`, { payment_method: 'Cash' }],
    ['PUT', `/products/${part.id}`, { name: 'Hacked', price: 0.01 }],
    ['DELETE', `/products/${part.id}`],
    ['POST', `/products/${part.id}/stock`, { change: -5, reason: 'x' }],
    ['POST', `/products/${part.id}/barcode`],
    ['POST', `/products/${phone.id}/units`, { imeis: ['356938035643809'] }],
    ['PUT', `/products/units/${unit.id}`, { price: 1 }],
    ['POST', `/products/units/${unit.id}/remove`, { reason: 'x' }],
    ['POST', `/sales/${sale.id}/refund`, {}],
    ['PUT', `/subscriptions/${account.id}`, { account_number: '1' }],
    ['PATCH', `/bill-payments/${payment.id}/confirmation`, { confirmation_number: 'HACK' }],
    ['POST', `/bill-payments/${payment.id}/void`, { reason: 'x' }],
    ['PUT', `/bill-payments/carriers/${carrier.id}`, { name: 'Hacked' }],
    ['PUT', `/bill-payments/services/${service.id}`, { name: 'Hacked' }],
    ['PUT', `/users/${staffUser.id}`, { role: 'admin' }],
    ['POST', `/users/${staffUser.id}/password`, { password: 'Hacked12345' }],
    ['POST', `/users/${staffUser.id}/disable`],
    ['POST', `/users/${staffUser.id}/enable`],
  ];
  for (const [method, path, body] of writes) {
    const r = await other(method, path, body);
    check(`store B can't change ${method} ${path}`, r.status === 404, r);
  }

  // ---------- Store B points its own new records at A's IDs ----------
  const references = [
    ['POST', '/devices', { client_id: client.id, model: 'x' }],
    ['POST', '/repairs', { client_id: client.id, device_id: device.id, issue_description: 'x' }],
    ['POST', '/sales', { payment_method: 'Cash', items: [{ product_id: part.id, quantity: 1 }] }],
    ['POST', '/sales', { payment_method: 'Cash', items: [{ product_unit_id: unit.id }] }],
    ['POST', '/sales', { payment_method: 'Cash', items: [{ repair_ticket_id: ticket.id }] }],
    ['POST', '/subscriptions', { client_id: client.id, carrier: 'X', account_number: '1' }],
    ['POST', '/subscriptions', { carrier_id: carrier.id, account_number: '1' }],
    ['POST', '/bill-payments', { subscription_id: account.id, amount: 10, payment_method: 'Cash' }],
    ['POST', '/bill-payments', { carrier_id: carrier.id, account_number: '1', amount: 10, payment_method: 'Cash' }],
    ['POST', '/bill-payments', { carrier: 'X', account_number: '1', amount: 10, payment_method: 'Cash', payment_service_id: service.id }],
    ['POST', '/bill-payments', { carrier: 'X', account_number: '1', amount: 10, payment_method: 'Cash', client_id: client.id }],
  ];
  for (const [method, path, body] of references) {
    const r = await other(method, path, body);
    check(`store B can't use A's records: ${method} ${path} ${JSON.stringify(body)}`, r.status === 404 || r.status === 400, r);
  }
  // A's sale with a client of A: B can't attach it to a sale either
  let r = await other('POST', '/sales', { payment_method: 'Cash', client_id: client.id, items: [{ description: 'Service', price: 5, quantity: 1 }] });
  check("store B can't put A's customer on a sale", r.status === 404 || r.status === 400, r);

  // ---------- Nothing of A's changed ----------
  const after = {
    client: (await owner('GET', `/clients/${client.id}`)).body,
    device: (await owner('GET', `/devices/${device.id}`)).body,
    ticket: (await owner('GET', `/repairs/${ticket.id}`)).body,
    part: (await owner('GET', `/products/${part.id}`)).body,
    units: (await owner('GET', `/products/${phone.id}/units`)).body,
    sale: (await owner('GET', `/sales/${sale.id}`)).body,
    account: (await owner('GET', `/subscriptions/${account.id}`)).body,
    payment: (await owner('GET', `/bill-payments/${payment.id}`)).body,
    staff: (await owner('GET', `/users/${staffUser.id}`)).body,
  };
  check("A's customer is unchanged", after.client?.full_name === client.full_name && !after.client?.email_opt_in, after.client);
  check("A's device is unchanged", after.device?.model === 'iPhone 14', after.device);
  check("A's ticket is unchanged", after.ticket?.status === ticket.status && after.ticket?.issue_description === 'Screen' && (after.ticket?.parts ?? []).length === 1, after.ticket);
  check("A's product is unchanged", after.part?.name === part.name && Number(after.part?.price) === 50 && Number(after.part?.stock_quantity) === 3 && !after.part?.barcode === !part.barcode, after.part);
  check("A's phone stock is unchanged", Array.isArray(after.units) && after.units.length === 1 && after.units[0].status === 'in_stock' && Number(after.units[0].price ?? 300) !== 1, after.units);
  check("A's sale is not refunded", !(after.sale?.items ?? []).some((i) => Number(i.refunded_quantity) > 0), after.sale);
  check("A's account is unchanged", after.account?.account_number === account.account_number, after.account);
  check("A's payment is unchanged", after.payment?.status === 'Paid' && after.payment?.confirmation_number !== 'HACK', after.payment);
  check("A's staff login is unchanged", after.staff?.role === 'employee' && !after.staff?.disabled_at, after.staff);
  const staffStillLogsIn = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'atarlineEmployee', password: PASSWORD, subdomain: 'atarline' }) });
  check("A's staff password is unchanged", staffStillLogsIn.status === 200, staffStillLogsIn.status);

  // ---------- Logging in ----------
  const wrongStore = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'atarlineAdmin', password: PASSWORD, subdomain: 'quickfix' }) });
  check("a login only works at its own store", wrongStore.status === 401, wrongStore.status);
  const odd = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: { $ne: 1 }, password: ['x'], subdomain: 'atarline' }) });
  check('a login with odd values is refused, not a server error', odd.status === 400 || odd.status === 401, odd.status);

  // ---------- Forged and tampered tokens ----------
  const me = jwt.decode(await login('qfAdmin', 'quickfix'));
  const call = async (token) => (await fetch(`${A}/clients/${client.id}`, { headers: { Authorization: `Bearer ${token}` } })).status;
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const noneToken = `${b64({ alg: 'none', typ: 'JWT' })}.${b64({ ...me, tenant_id: client.tenant_id ?? me.tenant_id })}.`;
  check('a token with no signature is refused', (await call(noneToken)) === 403);
  const wrongKey = jwt.sign({ ...me, role: 'superadmin' }, 'guessed-secret');
  check('a token signed with another key is refused', (await call(wrongKey)) === 403);
  const [h, , s] = (await login('qfAdmin', 'quickfix')).split('.');
  const atarlineId = (await db.query(`SELECT id FROM tenants WHERE subdomain = 'atarline'`)).rows[0].id;
  const swapped = `${h}.${b64({ ...me, tenant_id: atarlineId })}.${s}`;
  check('a token with its store changed is refused', (await call(swapped)) === 403);
  check('no token is refused', (await call('')) === 401);

  // ---------- A login's rights follow the database, not an old token ----------
  // An admin made staff (or turned off) loses admin rights at once, not when the token ends.
  const qfStaff = (await db.query(`SELECT u.id FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.subdomain = 'quickfix' AND u.role = 'employee' LIMIT 1`)).rows[0];
  await db.query(`UPDATE users SET role = 'admin' WHERE id = $1`, [qfStaff.id]);
  const promotedName = (await db.query('SELECT username FROM users WHERE id = $1', [qfStaff.id])).rows[0].username;
  const wasAdmin = as(await login(promotedName, 'quickfix'));
  check('setup: an admin token works for admin pages', (await wasAdmin('GET', '/users')).status === 200);
  await db.query(`UPDATE users SET role = 'employee' WHERE id = $1`, [qfStaff.id]);
  r = await wasAdmin('GET', '/users');
  check('an admin made staff loses admin pages right away', r.status === 403, r);
  r = await wasAdmin('GET', '/auth/me');
  check('...and the app is told the new role', r.body?.role === 'employee', r.body);

  // ---------- Superadmin pages ----------
  for (const secret of [undefined, '', 'wrong']) {
    const res = await fetch(`${A}/tenants`, { headers: secret === undefined ? {} : { 'x-super-admin-secret': secret } });
    check(`the store list needs the superadmin secret (${secret === undefined ? 'none' : JSON.stringify(secret)})`, res.status === 403, res.status);
  }
  const storeAdminToken = await login('qfAdmin', 'quickfix');
  const res = await fetch(`${A}/tenants`, { headers: { Authorization: `Bearer ${storeAdminToken}` } });
  check('a store admin token is not a superadmin secret', res.status === 403, res.status);

  // ---------- Answers don't leak secrets ----------
  r = await owner('GET', `/clients/${client.id}`);
  const clientText = JSON.stringify(r.body);
  r = await owner('GET', `/devices/${device.id}`);
  const deviceText = JSON.stringify(r.body);
  r = await owner('GET', `/subscriptions/${account.id}`);
  const accountText = JSON.stringify(r.body);
  r = await owner('GET', '/users');
  const usersText = JSON.stringify(r.body);
  check('logins never include password hashes', !/password_hash|\$2[aby]\$/.test(usersText), usersText.slice(0, 200));
  check("an account's PIN is only shown when asked for", !accountText.includes('8642') && !/account_pin"/.test(accountText), accountText.slice(0, 300));
  const allDevices = (await owner('GET', '/devices')).body;
  check("the whole store's device list leaves passcodes out", Array.isArray(allDevices) && !JSON.stringify(allDevices).includes('4321') && allDevices.some((d) => d.has_passcode), allDevices?.slice?.(0, 2));
  check('stored secrets never appear encrypted in answers', !/v1:[A-Za-z0-9+/=]{16,}|"iv"/.test(clientText + deviceText + accountText));
  const rows = (await db.query('SELECT account_pin FROM subscriptions WHERE id = $1', [account.id])).rows[0];
  check('PINs are encrypted in the database', rows.account_pin && !String(rows.account_pin).includes('8642'), rows);
  const devRow = (await db.query('SELECT device_passcode FROM client_devices WHERE id = $1', [device.id])).rows[0];
  check('device passcodes are encrypted in the database', devRow.device_passcode && !String(devRow.device_passcode).includes('4321'), devRow);
} finally {
  await db.query(`UPDATE tenants SET subscription_tier = $1 WHERE subdomain = 'quickfix'`, [qfTier]);
  await db.end();
}

console.log(failures ? `\n${failures} check(s) failed` : '\nAll tenant isolation checks passed');
process.exit(failures ? 1 : 0);
