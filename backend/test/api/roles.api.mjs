// What staff (role "employee") can and can't do, checked on the server, against a running server with seed data.
// Every admin-only action must answer 403 for staff, whatever the app shows.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
const A = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
let failures = 0;
const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', String(JSON.stringify(detail)).slice(0, 400)); }
};
const login = async (username) => {
  const r = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password: PASSWORD, subdomain: 'atarline' }) });
  const body = await r.json();
  if (!body.token) throw new Error(`Couldn't log in as ${username}: ${JSON.stringify(body)}`);
  return body.token;
};
const as = (token) => async (method, path, body) => {
  const r = await fetch(`${A}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const staff = as(await login('atarlineEmployee'));
const admin = as(await login('atarlineAdmin'));
check('staff login is a staff login', (await staff('GET', '/auth/me')).body?.role === 'employee');

// ---------- Admin-only: staff get 403 ----------
const adminOnly = [
  ['GET', '/users', 'see the logins'],
  ['POST', '/auth/register', 'add a login', { username: 'sneaky', password: 'Password123', role: 'admin' }],
  ['PUT', '/users/1', 'edit a login', { role: 'admin' }],
  ['POST', '/users/1/password', "set someone's password", { password: 'Password999' }],
  ['POST', '/users/1/disable', 'turn a login off'],
  ['PUT', '/settings', 'change store settings', {}],
  ['POST', '/import/products', 'import products', { rows: [{ name: 'x', price: 1 }], dry_run: false }],
  ['POST', '/import/customers', 'import customers', { rows: [{ full_name: 'x' }], dry_run: false }],
  ['POST', '/products', 'add a product', { name: 'x', price: 1 }],
  ['PUT', '/products/1', 'change a product or its price', { name: 'x', price: 0.01 }],
  ['DELETE', '/products/1', 'delete a product'],
  ['POST', '/products/1/stock', 'change stock', { change: 100 }],
  ['POST', '/products/1/barcode', 'make a barcode'],
  ['POST', '/products/1/units', 'receive phones by IMEI', { imeis: ['356938035643809'] }],
  ['POST', '/sales/1/refund', 'refund a sale', {}],
  ['POST', '/repairs/1/refunds', 'refund a repair', {}],
  ['POST', '/bill-payments/1/void', 'void a bill payment', { reason: 'x' }],
  ['GET', '/bill-payments/report', 'see the commission report'],
  ['POST', '/bill-payments/carriers', 'add a carrier', { name: 'Sneaky Mobile' }],
  ['POST', '/bill-payments/services', 'add a payment service', { name: 'x' }],
  ['GET', '/end-of-day/history', 'see end-of-day history'],
  ['GET', '/reminders/outlook', 'see the reminder outlook'],
  ['POST', '/reminders/run', 'send reminders now'],
  ['POST', '/reminders/test', 'send a test reminder', { email: 'x@example.com' }],
  ['DELETE', '/clients/1', 'delete a customer'],
  ['DELETE', '/devices/1', 'delete a device'],
];
for (const [method, path, label, body] of adminOnly) {
  const r = await staff(method, path, body);
  check(`staff can't ${label} (${method} ${path})`, r.status === 403, r);
}

// ---------- Costs and commissions: admins only, never sent to staff ----------
const COST_FIELDS = /"(cost|unit_cost|parts_cost|commission_amount|commission_type|commission_value)":/;
const phoneProduct = (await admin('GET', '/products')).body.find((p) => p.track_imei);
for (const path of ['/products', '/products/1', `/products/${phoneProduct.id}/units`, '/products/lookup?code=GEN-WAL-IP15',
                    '/repairs', '/repairs/1', '/bill-payments', '/bill-payments/carriers']) {
  const s = await staff('GET', path);
  const a = await admin('GET', path);
  check(`staff get no costs or commissions from GET ${path}`, s.status === 200 && !COST_FIELDS.test(JSON.stringify(s.body)), s.body);
  check(`...admins still do`, a.status === 200 && COST_FIELDS.test(JSON.stringify(a.body)), a.status);
}

// ---------- Staff can: customers and devices ----------
let r = await staff('POST', '/clients', { full_name: 'Walk-in Customer', phone_number: '404-555-0142' });
check('staff add a customer', r.status === 201 || r.status === 200, r);
const clientId = r.body?.id;
r = await staff('PUT', `/clients/${clientId}`, { full_name: 'Walk-in Customer', phone_number: '404-555-0143', email: 'walkin@example.com' });
check('staff edit a customer', r.status === 200 && r.body?.phone_number === '404-555-0143', r);
r = await staff('POST', '/devices', { client_id: clientId, model: 'iPhone 13', manufacturer: 'Apple' });
check('staff register a device', r.status === 201 || r.status === 200, r);
const deviceId = r.body?.id;
r = await staff('PUT', `/devices/${deviceId}`, { client_id: clientId, model: 'iPhone 13 Pro', manufacturer: 'Apple' });
check('staff edit a device', r.status === 200, r);
r = await staff('DELETE', `/devices/${deviceId}`);
check("staff still can't delete it", r.status === 403, r);
r = await staff('DELETE', `/clients/${clientId}`);
check("staff still can't delete the customer", r.status === 403, r);
r = await admin('DELETE', `/devices/${deviceId}`);
check('an admin can delete the device', r.status === 200 || r.status === 204, r);

// Staff can't edit another store's customer
const qf = as(await (async () => {
  const x = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username: 'qfAdmin', password: PASSWORD, subdomain: 'quickfix' }) });
  return (await x.json()).token;
})());
r = await qf('PUT', `/clients/${clientId}`, { full_name: 'Hijacked' });
check("another store can't edit this customer", r.status === 404, r);

console.log(failures ? `\n${failures} FAILED` : '\nAll role checks passed');
process.exit(failures ? 1 : 0);
