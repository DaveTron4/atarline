// Exercises the repair API end to end against a running server with seed data.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
const A = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
const SUPER = process.env.SUPER_ADMIN_SECRET ?? 'dev-super-secret';
let failures = 0;

const login = async (username, store) => {
  const r = await fetch(`${A}/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username, password: PASSWORD, subdomain: store }),
  });
  return (await r.json()).token;
};
const call = (token) => async (method, path, body) => {
  const r = await fetch(`${A}${path}`, {
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
};
const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', JSON.stringify(detail).slice(0, 400)); }
};

// QuickFix is on the starter plan (no repairs); upgrade it so the cross-store checks reach the repair code
const tenants = await (await fetch(`${A}/tenants`, { headers: { 'x-super-admin-secret': SUPER } })).json();
const qfTenant = tenants.find((x) => x.subdomain === 'quickfix');
await fetch(`${A}/tenants/${qfTenant.id}`, {
  method: 'PUT', headers: { 'Content-Type': 'application/json', 'x-super-admin-secret': SUPER },
  body: JSON.stringify({ subscription_tier: 'pro' }),
});

const emp = call(await login('atarlineEmployee', 'atarline'));
const admin = call(await login('atarlineAdmin', 'atarline'));
const qf = call(await login('qfAdmin', 'quickfix'));

const products = (await emp('GET', '/products')).body;
const screen = products.find((p) => p.barcode === 'PART-SCR-IP13');
const stockBefore = screen.stock_quantity;

// --- Intake with a brand new walk-in customer, new device and a deposit
let r = await emp('POST', '/repairs', {
  client: { full_name: 'Maria Lopez', phone_number: '(404) 555-0199' },
  device: { manufacturer: 'Apple', model: 'iPhone 13', imei_serial: '351234567890123', device_passcode: '0000', color: 'Red' },
  issue_description: 'Cracked screen',
  condition_notes: 'Dent on bottom left corner',
  quoted_price: 129,
  promised_at: new Date(Date.now() + 86400000).toISOString(),
  deposit: { amount: 40, payment_method: 'Cash' },
});
check('intake creates ticket, customer, device, deposit', r.status === 201 && r.body.ticket.amount_paid === '40.00' && Number(r.body.sale?.total_amount) === 40, r);
const t = r.body.ticket;
check('ticket numbers count per store (seed has #1, so this is #2)', t.ticket_number === 2, t.ticket_number);
check('passcode readable on the ticket', t.device_passcode === '0000', t.device_passcode);
check('balance is quote minus deposit', t.balance === '89.00', t.balance);

// --- Validation
r = await emp('POST', '/repairs', { client_id: t.client_id, device_id: t.device_id, issue_description: '' });
check('intake needs a problem description', r.status === 400, r);
r = await emp('POST', '/repairs', { client_id: t.client_id, device_id: t.device_id, issue_description: 'x', quoted_price: 50, deposit: { amount: 80, payment_method: 'Cash' } });
check('deposit can not exceed the quote (and nothing is saved)', r.status === 400, r);
const countAfter = (await emp('GET', `/repairs?client_id=${t.client_id}`)).body.length;
check('failed intake left no ticket behind', countAfter === 1, countAfter);
r = await qf('GET', `/repairs/${t.id}`);
check('another store can not see the ticket', r.status === 404, r);
r = await qf('POST', '/repairs', { client_id: t.client_id, device_id: t.device_id, issue_description: 'x' });
check("another store can not open a ticket on this store's customer", r.status === 404, r);

// --- Status
r = await emp('POST', `/repairs/${t.id}/status`, { status: 'In Progress' });
check('status change', r.status === 200 && r.body.status === 'In Progress', r);
r = await emp('POST', `/repairs/${t.id}/status`, { status: 'Picked Up' });
check('Picked Up only through pickup', r.status === 400, r);
r = await emp('POST', `/repairs/${t.id}/status`, { status: 'Cancelled' });
check('can not cancel while money is paid', r.status === 400, r);

// --- Parts
r = await emp('POST', `/repairs/${t.id}/parts`, { product_id: screen.id, quantity: 1 });
check('part added', r.status === 200 && r.body.parts.length === 1 && !('parts_cost' in r.body), r.body.parts_cost);
check('...and costed (admins see the cost; staff never get it)', (await admin('GET', `/repairs/${t.id}`)).body.parts_cost === '38.00');
let stock = (await emp('GET', `/products/${screen.id}`)).body.stock_quantity;
check('part comes out of stock', stock === stockBefore - 1, stock);
r = await emp('POST', `/repairs/${t.id}/parts`, { product_id: screen.id, quantity: 999 });
check('can not use more parts than in stock', r.status === 409, r);
const partId = (await emp('GET', `/repairs/${t.id}`)).body.parts[0].id;
r = await emp('DELETE', `/repairs/${t.id}/parts/${partId}`);
stock = (await emp('GET', `/products/${screen.id}`)).body.stock_quantity;
check('removing a part returns it to stock', r.status === 200 && stock === stockBefore && (await admin('GET', `/repairs/${t.id}`)).body.parts_cost === '0.00', { stock });
await emp('POST', `/repairs/${t.id}/parts`, { product_id: screen.id });

// --- Price change
r = await emp('PUT', `/repairs/${t.id}`, { quoted_price: 30 });
check("price can't drop below what's paid", r.status === 400, r);
r = await emp('PUT', `/repairs/${t.id}`, { quoted_price: 139, internal_notes: 'Also replaced frame screw' });
check('price raised', r.status === 200 && r.body.charge_amount === '139.00' && r.body.balance === '99.00', r.body);

// --- Ready, then pickup
r = await emp('POST', `/repairs/${t.id}/status`, { status: 'Done' });
check('ready for pickup sets completed_at', r.body.status === 'Done' && r.body.completed_at, r.body);
r = await emp('POST', `/repairs/${t.id}/pickup`, {});
check('pickup refused while money is owed', r.status === 409, r);
r = await emp('POST', `/repairs/${t.id}/pickup`, { payment: { amount: 99, payment_method: 'Card' } });
check('pickup with final payment', r.status === 200 && r.body.ticket.status === 'Picked Up' && r.body.ticket.balance === '0.00', r.body);
check('payments listed on ticket', r.body.ticket.payments.length === 2, r.body.ticket.payments);
r = await emp('PUT', `/repairs/${t.id}`, { issue_description: 'changed' });
check('picked-up ticket is locked', r.status === 400, r);

// --- Search
r = await emp('GET', '/repairs?q=4045550199');
check('search by phone digits', r.body.some((x) => x.id === t.id), r.body.length);
r = await emp('GET', '/repairs?q=%232');
check('search by ticket number', r.body.length === 1 && r.body[0].id === t.id, r.body.length);
r = await emp('GET', '/repairs?active=true');
check('active list excludes picked up', !r.body.some((x) => x.id === t.id), r.body.length);

// --- Cancel with refund (admin)
r = await emp('POST', '/repairs', { client_id: t.client_id, device_id: t.device_id, issue_description: 'Battery', quoted_price: 60, deposit: { amount: 20, payment_method: 'Cash' } });
const t2 = r.body.ticket;
r = await emp('POST', `/repairs/${t2.id}/refunds`, { amount: 20, payment_method: 'Cash' });
check('employees can not refund', r.status === 403, r);
r = await admin('POST', `/repairs/${t2.id}/refunds`, { amount: 25, payment_method: 'Cash' });
check("can't refund more than paid", r.status === 400, r);
r = await admin('POST', `/repairs/${t2.id}/refunds`, { amount: 20, payment_method: 'Cash', reason: 'Customer declined' });
check('refund', r.status === 201 && r.body.amount_paid === '0.00', r.body);
r = await emp('POST', `/repairs/${t2.id}/status`, { status: 'Cancelled' });
check('cancel after refund', r.status === 200 && r.body.status === 'Cancelled', r);
check('history records everything', r.body.events.map((e) => e.event_type).join(',') === 'created,payment,refund,status', r.body.events.map((e) => e.event_type));

// --- Settings with store profile
r = await admin('PUT', '/settings', { store: { contact_phone: '404-000-1111' }, repair_terms: 'Test terms' });
check('store profile and terms saved', r.status === 200 && r.body.store.contact_phone === '404-000-1111' && r.body.repair_terms === 'Test terms', r.body);
r = await emp('PUT', '/settings', { repair_terms: 'x' });
check('employees can not change settings', r.status === 403, r);

r = await emp('GET', '/repairs/technicians');
check('technician list (this store only)', r.status === 200 && r.body.length === 2, r.body);

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exitCode = failures ? 1 : 0;
