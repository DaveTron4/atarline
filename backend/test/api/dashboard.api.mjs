// Exercises the home dashboard (GET /api/dashboard) against a running server with seed data:
// the numbers add up with what was just sold, other stores' data never shows, and staff don't see
// commission (or any money while the store uses blind closing).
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

const admin = call(await login('atarlineAdmin', 'atarline'));
const staff = call(await login('atarlineEmployee', 'atarline'));

check('needs a login', (await call(null)('GET', '/dashboard')).status === 401);

const before = (await admin('GET', '/dashboard')).body;
check('admin gets the dashboard', before && Array.isArray(before.days) && before.days.length === 14, before);
check('the last day is today', before.days.at(-1).day === before.today, before.days.at(-1));
check('admin sees money and commission', before.show_money === true && before.commission_this_month !== null, before);

// Sell something new and see it counted today
const products = (await admin('GET', '/products')).body;
const item = products.find((p) => p.is_active && !p.is_serialized && p.stock_quantity > 2 && Number(p.price) > 0);
const sale = await staff('POST', '/sales', { items: [{ product_id: item.id, quantity: 1 }], payment_method: 'Cash' });
check('test sale went through', sale.status === 201, sale.body);

const after = (await admin('GET', '/dashboard')).body;
check('sales today went up by one', after.today_summary.sales === before.today_summary.sales + 1, [before.today_summary, after.today_summary]);
const added = Math.round((after.today_summary.store_money - before.today_summary.store_money) * 100);
check('store money went up by the price before tax', added === Math.round(Number(item.price) * 100), { added, price: item.price });
check('today in the chart matches the summary',
  after.days.at(-1).store_money === after.today_summary.store_money && after.days.at(-1).sales === after.today_summary.sales, after.days.at(-1));
check('low stock lists only products at or below their minimum',
  after.low_stock.items.every((p) => p.stock_quantity <= p.min_stock_level), after.low_stock);
check('best sellers are at most 5', after.top_products.length <= 5, after.top_products);

// Another store's dashboard has none of this store's sales
const other = call(await login('qfAdmin', 'quickfix'));
const otherDash = (await other('GET', '/dashboard')).body;
const otherProducts = new Set((await other('GET', '/products')).body.map((p) => p.id));
check('another store gets its own dashboard', otherDash && otherDash.today === after.today, otherDash);
check('another store sees only its own sales', otherDash.today_summary.sales < after.today_summary.sales, [otherDash.today_summary, after.today_summary]);
check('another store sees only its own products',
  otherDash.low_stock.items.every((p) => otherProducts.has(p.id)) && !otherDash.top_products.some((p) => p.name === item.name), otherDash);

// Staff: no commission; with blind closing, no money at all
const staffDash = (await staff('GET', '/dashboard')).body;
check('staff see sales but never commission', staffDash.commission_this_month === null && staffDash.today_summary.sales === after.today_summary.sales, staffDash);

await admin('PUT', '/settings', { blind_close: true });
const blind = (await staff('GET', '/dashboard')).body;
check('blind closing hides money from staff', blind.show_money === false && blind.today_summary.store_money === null
  && blind.days.every((d) => d.store_money === null) && blind.top_products.every((p) => p.sold === null), blind);
const blindAdmin = (await admin('GET', '/dashboard')).body;
check('admins still see money with blind closing', blindAdmin.show_money === true && blindAdmin.today_summary.store_money !== null, blindAdmin.today_summary);
await admin('PUT', '/settings', { blind_close: false });

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exit(failures ? 1 : 0);
