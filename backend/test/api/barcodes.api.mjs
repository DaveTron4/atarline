// Exercises store barcodes (POST /api/products/:id/barcode and generate_barcode on create/update) against a running
// server with seed data: codes are valid EAN-13 starting with 20, never repeat, each store counts on its own,
// and only admins make them.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
const A = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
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
    method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json().catch(() => null) };
};
const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', JSON.stringify(detail).slice(0, 600)); }
};
const ean13Ok = (code) => {
  if (!/^\d{13}$/.test(code)) return false;
  let sum = 0;
  for (let i = 0; i < 12; i++) sum += Number(code[i]) * (i % 2 === 0 ? 1 : 3);
  return (10 - (sum % 10)) % 10 === Number(code[12]);
};

const admin = call(await login('atarlineAdmin', 'atarline'));
const staff = call(await login('atarlineEmployee', 'atarline'));
const other = call(await login('qfAdmin', 'quickfix'));
const tag = Date.now().toString(36);

// Create with generate_barcode
const a = await admin('POST', '/products', { name: `Wallet case Galaxy A15 ${tag}`, category: 'Case', price: 15, stock_quantity: 6, generate_barcode: true });
check('new product gets a store barcode', a.status === 201 && a.body.barcode?.startsWith('20') && ean13Ok(a.body.barcode), a.body);

// A typed barcode wins over generate_barcode
const typed = await admin('POST', '/products', { name: `Charger ${tag}`, price: 20, barcode: `T${tag}`, generate_barcode: true });
check('a typed barcode is kept', typed.status === 201 && typed.body.barcode === `T${tag}`, typed.body);

// Make one for an existing product
const b = await admin('POST', '/products', { name: `Silicone case Galaxy A15 ${tag}`, category: 'Case', price: 10 });
check('product without barcode is created', b.status === 201 && b.body.barcode === null, b.body);
const bMade = await admin('POST', `/products/${b.body.id}/barcode`);
check('admin makes a barcode', bMade.status === 200 && ean13Ok(bMade.body.barcode) && bMade.body.barcode.startsWith('20'), bMade.body);
check('codes never repeat', bMade.body.barcode !== a.body.barcode, [a.body.barcode, bMade.body.barcode]);
const again = await admin('POST', `/products/${b.body.id}/barcode`);
check('a product with a barcode keeps it (409)', again.status === 409, again.body);

// The new code scans at checkout
const look = await staff('GET', `/products/lookup?code=${bMade.body.barcode}`);
check('scanning the code finds the product', look.status === 200 && JSON.stringify(look.body).includes(`"id":${b.body.id}`), look.body);

// A code typed by hand that matches the next number is skipped
const n1 = Number(bMade.body.barcode.slice(2, 12)) + 1;
const first12 = '20' + String(n1).padStart(10, '0');
let s = 0; for (let i = 0; i < 12; i++) s += Number(first12[i]) * (i % 2 === 0 ? 1 : 3);
const nextCode = first12 + ((10 - (s % 10)) % 10);
await admin('POST', '/products', { name: `Typed ${tag}`, price: 1, barcode: nextCode });
const c = await admin('PUT', `/products/${(await admin('POST', '/products', { name: `Screen protector ${tag}`, price: 8 })).body.id}`, { generate_barcode: true });
check('update with generate_barcode makes one', c.status === 200 && ean13Ok(c.body.barcode), c.body);
check('a code already typed in by hand is skipped', c.body.barcode !== nextCode, [nextCode, c.body.barcode]);

// Staff can't; other stores count on their own
const d = await admin('POST', '/products', { name: `Cable ${tag}`, price: 9 });
check('staff cannot make barcodes', (await staff('POST', `/products/${d.body.id}/barcode`)).status === 403);
check('another store cannot touch this product', (await other('POST', `/products/${d.body.id}/barcode`)).status === 404);
const q = await other('POST', '/products', { name: `QF case ${tag}`, price: 12, generate_barcode: true });
check('another store gets its own codes', q.status === 201 && ean13Ok(q.body.barcode) && q.body.barcode.startsWith('20'), q.body);

// Label settings
const set1 = await admin('PUT', '/settings', { label_format: 'sheet_5160', label_show_price: false });
check('label settings are saved', set1.status === 200 && set1.body.label_format === 'sheet_5160' && set1.body.label_show_price === false, set1.body);
check('a wrong label size is refused', (await admin('PUT', '/settings', { label_format: 'huge' })).status === 400);
await admin('PUT', '/settings', { label_format: 'roll_2x1', label_show_price: true });

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
