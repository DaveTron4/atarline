// Spreadsheet import (products, customers and bill-pay accounts), against a running server with seed data.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
import 'dotenv/config';
import pg from 'pg';

const A = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
let failures = 0;

const db = new pg.Pool(
  process.env.DATABASE_URL
    ? { connectionString: process.env.DATABASE_URL, ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false }
    : {}
);

const post = async (path, body, token) => {
  const r = await fetch(`${A}${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body ?? {}),
  });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const tokenFor = async (username, store) =>
  (await post('/auth/login', { username, password: PASSWORD, subdomain: store })).body.token;

const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', String(JSON.stringify(detail)).slice(0, 600)); }
};
const count = async (table, store) =>
  (await db.query(`SELECT COUNT(*)::int AS n FROM ${table} x JOIN tenants t ON t.id = x.tenant_id WHERE t.subdomain = $1`, [store])).rows[0].n;
const product = async (store, where, value) =>
  (await db.query(`SELECT p.* FROM products p JOIN tenants t ON t.id = p.tenant_id WHERE t.subdomain = $1 AND p.${where} = $2`, [store, value])).rows[0];

const admin = await tokenFor('atarlineAdmin', 'atarline');
const employee = await tokenFor('atarlineEmployee', 'atarline');
const qf = await tokenFor('qfAdmin', 'quickfix');

// ---------- Who can import ----------
check('needs a login', (await post('/import/products', { rows: [{ name: 'x', price: 1 }] })).status === 401);
check('staff can\'t import', (await post('/import/products', { rows: [{ name: 'x', price: 1 }] }, employee)).status === 403);
check('no rows → 400', (await post('/import/products', { rows: [] }, admin)).status === 400);
check('rows must be objects', (await post('/import/products', { rows: ['a'] }, admin)).status === 400);
check('too many rows → 400', (await post('/import/products', { rows: Array.from({ length: 5001 }, () => ({})) }, admin)).status === 400);

// ---------- Products ----------
const productRows = [
  { name: 'USB-C Cable 6ft', price: '$12.99', cost: '3.50', barcode: '0123456789012', category: 'cables', stock_quantity: '25', is_taxable: 'yes' },
  { name: 'Tempered Glass iPhone 15', price: '19.99', category: 'Screen Protectors', stock_quantity: '40' },
  { name: 'Otterbox Defender (iPhone 15)', price: '64.99', barcode: '840104290001', stock_quantity: '99' }, // already there
  { name: 'Mystery item', price: 'cheap' },
  { name: 'No price' },
  { name: '', price: '5' },
  { name: 'Scientific barcode', price: '9.99', barcode: '987654321098.0', stock_quantity: '3' },
  { name: 'Moto G Stylus (import test)', price: '149.99', track_imei: 'y', stock_quantity: '4' },
  { name: 'USB-C Cable 6ft (again)', price: '12.99', barcode: '0123456789012' }, // repeat inside the file
  { name: 'Fractional stock', price: '1', stock_quantity: '2.5' },
];
const before = await count('products', 'atarline');
const dry = await post('/import/products', { rows: productRows }, admin);
check('dry run answers 200', dry.status === 200, dry);
check('dry run is marked', dry.body?.dry_run === true);
check('dry run counts', JSON.stringify(dry.body?.counts) === JSON.stringify({ new: 4, updated: 0, skipped: 2, error: 4 }), dry.body?.counts);
check('row numbers start at 2 (row 1 is the header)', dry.body?.rows?.[0]?.row === 2 && dry.body.rows[9].row === 11);
check('bad price explained', /isn't an amount/.test(dry.body?.rows?.[3]?.message), dry.body?.rows?.[3]);
check('missing price explained', dry.body?.rows?.[4]?.message === 'Price is missing', dry.body?.rows?.[4]);
check('existing barcode skipped', dry.body?.rows?.[2]?.status === 'skipped');
check('repeat in the file skipped', dry.body?.rows?.[8]?.status === 'skipped');
check('store barcode offered for a row without one', /store barcode/.test(dry.body?.rows?.[1]?.message), dry.body?.rows?.[1]);
check('IMEI product starts empty', /IMEI/.test(dry.body?.rows?.[7]?.message), dry.body?.rows?.[7]);
check('dry run saves nothing', (await count('products', 'atarline')) === before);

const real = await post('/import/products', { rows: productRows, dry_run: false }, admin);
check('import answers 200', real.status === 200, real);
check('import matches the preview', JSON.stringify(real.body?.counts) === JSON.stringify(dry.body?.counts), real.body?.counts);
check('4 products added', (await count('products', 'atarline')) === before + 4);
const cable = await product('atarline', 'barcode', '0123456789012');
check('money parsed', cable && Number(cable.price) === 12.99 && Number(cable.cost) === 3.5, cable);
check('category matched (cables → Cable)', cable?.category === 'Cable', cable?.category);
check('stock set', cable?.stock_quantity === 25);
check('".0" dropped from barcode', !!(await product('atarline', 'barcode', '987654321098')));
const glass = await product('atarline', 'name', 'Tempered Glass iPhone 15');
check('store barcode made', !!glass?.barcode, glass);
check('category matched (Screen Protectors)', glass?.category === 'Screen protector', glass?.category);
const moto = await product('atarline', 'name', 'Moto G Stylus (import test)');
check('IMEI product has no stock and no barcode', moto?.track_imei === true && moto.stock_quantity === 0 && !moto.barcode, moto);
const otter = await product('atarline', 'barcode', '840104290001');
check('existing product left alone', Number(otter.price) === 59.99 && otter.stock_quantity === 5, otter);

const again = await post('/import/products', { rows: productRows.slice(0, 2), dry_run: false }, admin);
check('importing twice adds nothing', again.body?.counts?.skipped === 2 && again.body.counts.new === 0, again.body);

const upd = await post('/import/products', {
  rows: [{ name: 'Otterbox Defender iPhone 15', price: '64.99', barcode: '840104290001', stock_quantity: '99', category: 'Case' }],
  update_existing: true, dry_run: false,
}, admin);
check('update_existing updates', upd.body?.counts?.updated === 1, upd.body);
const otter2 = await product('atarline', 'barcode', '840104290001');
check('price and name updated, stock untouched', Number(otter2.price) === 64.99 && otter2.name === 'Otterbox Defender iPhone 15' && otter2.stock_quantity === 5, otter2);

const noCodes = await post('/import/products', { rows: [{ name: 'Car mount', price: '20' }], make_barcodes: false, dry_run: false }, admin);
check('make_barcodes off', noCodes.body?.counts?.new === 1 && !(await product('atarline', 'name', 'Car mount')).barcode, noCodes.body);

const long = await post('/import/products', { rows: [{ name: 'x'.repeat(300), price: '1' }, { name: 'Fine', price: '1' }] }, admin);
check('a too-long value is a row error, not a failed import', long.status === 200 && long.body.counts.error === 1 && long.body.counts.new === 1, long.body);

// Other stores are separate
const qfBefore = await count('products', 'quickfix');
const qfRun = await post('/import/products', { rows: [{ name: 'USB-C Cable 6ft', price: '10', barcode: '0123456789012' }], dry_run: false }, qf);
check('same barcode is new in another store', qfRun.body?.counts?.new === 1 && (await count('products', 'quickfix')) === qfBefore + 1, qfRun.body);

// Plan limit (starter: 500 products). Another test moves quickfix to Pro, so set it here and put it back after
const qfTier = (await db.query(`SELECT subscription_tier FROM tenants WHERE subdomain = 'quickfix'`)).rows[0].subscription_tier;
await db.query(`UPDATE tenants SET subscription_tier = 'starter' WHERE subdomain = 'quickfix'`);
const room = 500 - (await count('products', 'quickfix'));
const many = Array.from({ length: 501 }, (_, i) => ({ name: `Bulk ${i}`, price: '1' }));
const over = await post('/import/products', { rows: many, make_barcodes: false }, qf);
check('plan limit stops extra rows', over.body?.counts?.new === room && over.body.counts.error === 501 - room && /limit of 500/.test(over.body.rows[500].message), over.body?.counts);
await db.query(`UPDATE tenants SET subscription_tier = $1 WHERE subdomain = 'quickfix'`, [qfTier]);

// ---------- Customers ----------
const customerRows = [
  { full_name: 'Maria Lopez', phone_number: '(770) 555-0101', email: 'maria@example.com', email_opt_in: 'yes',
    carrier: 'cricket wireless', account_number: '770-555-0101', account_pin: '1234', plan_amount: '$55.00', payment_due_day: '15th' },
  { first_name: 'Maria', last_name: 'Lopez', phone_number: '770.555.0101', carrier: 'T-Mobile', account_number: '7705550199', plan_amount: '40' },
  { full_name: 'John D.', phone_number: '+1 404 698 9528' }, // seeded John Doe
  { full_name: 'John D.', email: 'JOHN.DOE@example.com', carrier: 'Xfinity', account_number: 'X-1', plan_amount: '30' },
  { full_name: 'Ana', carrier: 'Imaginary Wireless', account_number: '1' },
  { full_name: 'Ana', carrier: 'imaginary wireless', account_number: '2' },
  { full_name: '', phone_number: '5555555555' },
  { full_name: 'Bad email', email: 'not-an-email' },
  { full_name: 'Bad day', carrier: 'Metro by T-Mobile', account_number: '9', payment_due_day: '40' },
  { full_name: 'Only number', account_number: '123' },
  { full_name: 'Plain customer', zip_code: '30301', notes: 'Prefers texts' },
];
const cBefore = await count('clients', 'atarline');
const sBefore = await count('subscriptions', 'atarline');
const cDry = await post('/import/customers', { rows: customerRows }, admin);
check('customers dry run 200', cDry.status === 200, cDry);
check('customers dry run counts', JSON.stringify(cDry.body?.counts) === JSON.stringify({ new: 2, updated: 2, skipped: 1, error: 6 }), cDry.body?.rows);
check('unknown carriers listed once', JSON.stringify(cDry.body?.unknown_carriers) === JSON.stringify(['Imaginary Wireless']), cDry.body?.unknown_carriers);
check('second account joins the earlier row\'s customer', /earlier row/.test(cDry.body?.rows?.[1]?.message), cDry.body?.rows?.[1]);
check('existing customer matched by phone', cDry.body?.rows?.[2]?.status === 'skipped');
check('existing customer matched by email gets the account', cDry.body?.rows?.[3]?.status === 'updated', cDry.body?.rows?.[3]);
check('dry run saves no customers', (await count('clients', 'atarline')) === cBefore && (await count('subscriptions', 'atarline')) === sBefore);

const cReal = await post('/import/customers', { rows: customerRows, dry_run: false }, admin);
check('customers import matches preview', JSON.stringify(cReal.body?.counts) === JSON.stringify(cDry.body?.counts), cReal.body?.counts);
check('2 customers added', (await count('clients', 'atarline')) === cBefore + 2);
check('3 accounts added', (await count('subscriptions', 'atarline')) === sBefore + 3);
const maria = (await db.query(`SELECT c.* FROM clients c JOIN tenants t ON t.id = c.tenant_id WHERE t.subdomain = 'atarline' AND c.phone_number = '(770) 555-0101'`)).rows[0];
check('email consent recorded as from the import', maria?.email_opt_in === true && maria.consent_source === 'import' && !!maria.email_opt_in_at, maria);
const acct = (await db.query(`SELECT * FROM subscriptions WHERE client_id = $1 AND carrier = 'Cricket Wireless'`, [maria.id])).rows[0];
check('account saved: amount, due day, number', acct && Number(acct.plan_amount) === 55 && acct.payment_due_day === 15 && acct.account_number === '7705550101', acct);
check('PIN stored encrypted', acct?.account_pin && acct.account_pin !== '1234', acct?.account_pin);

const cAgain = await post('/import/customers', { rows: customerRows.slice(0, 4), dry_run: false }, admin);
check('importing customers twice adds nothing', cAgain.body?.counts?.new === 0 && cAgain.body.counts.updated === 0 && (await count('subscriptions', 'atarline')) === sBefore + 3, cAgain.body);

// The starter plan includes bill pay, so carrier columns there just need the carrier set up
const qfC = await post('/import/customers', { rows: [{ full_name: 'Maria Lopez', phone_number: '7705550101', carrier: 'Cricket Wireless', account_number: '1' }] }, qf);
check('carriers are per store', qfC.body?.counts?.error === 1 && qfC.body.unknown_carriers?.[0] === 'Cricket Wireless', qfC.body);

await db.end();
console.log(failures ? `\n${failures} FAILED` : '\nAll import checks passed');
process.exit(failures ? 1 : 0);
