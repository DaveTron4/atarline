// Exercises the end-of-day report and closing the drawer against a running server with seed data.
// Works after the other API tests: it compares the day before and after its own sales and payments.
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
    method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
};
const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', JSON.stringify(detail).slice(0, 500)); }
};
const cents = (n) => Math.round(Number(n) * 100);
const delta = (after, before) => (cents(after) - cents(before)) / 100;
const method = (report, name) => report.by_method.find((m) => m.method === name) ?? { sales: 0, bill_payments: 0, total: 0 };

const emp = call(await login('atarlineEmployee', 'atarline'));
const admin = call(await login('atarlineAdmin', 'atarline'));
const qf = call(await login('qfAdmin', 'quickfix'));

// --- Starting cash setting
let r = await emp('PUT', '/settings', { drawer_starting_cash: 150 });
check('only admins set the starting cash', r.status === 403, r.body);
r = await admin('PUT', '/settings', { drawer_starting_cash: -5 });
check('starting cash cannot be negative', r.status === 400, r.body);
r = await admin('PUT', '/settings', { drawer_starting_cash: 150 });
check('admin sets the starting cash', r.status === 200 && Number(r.body.drawer_starting_cash) === 150, r.body);

// --- The report
const before = (await admin('GET', '/end-of-day')).body;
check('today\'s report', before.is_today === true && before.close === null && before.drawer.starting_cash === 150, before);
const staffView = (await emp('GET', '/end-of-day')).body;
check('staff don\'t see commission or per-person totals',
  staffView.split && !('commission_expected' in staffView.split) && !('commission' in staffView.bill_payments) && !staffView.by_employee,
  staffView);
check('admins do', 'commission_expected' in before.split && Array.isArray(before.by_employee), before.split);
r = await admin('GET', '/end-of-day?day=2999-01-01');
check('a future day is refused', r.status === 400, r.body);
r = await admin('GET', '/end-of-day?day=nope');
check('a bad day is refused', r.status === 400, r.body);
r = await admin('GET', '/end-of-day?day=2020-01-01');
check('a past day with nothing on it', r.status === 200 && r.body.sales.count === 0 && r.body.is_today === false, r.body);

// --- Money comes in: a cash sale, a card sale, a cash bill payment with a fee
const products = Object.fromEntries((await emp('GET', '/products')).body.map((p) => [p.barcode, p]));
const walletIp = products['GEN-WAL-IP15'];
r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: walletIp.id, quantity: 1 }] });
const cashSale = r.body.sale;
check('cash sale ($15 + tax)', r.status === 201 && Number(cashSale.total_amount) === 16.2, r.body);
r = await emp('POST', '/sales', { payment_method: 'Card', items: [{ product_id: walletIp.id, quantity: 2 }] });
check('card sale ($30 + tax)', r.status === 201 && Number(r.body.sale.total_amount) === 32.4, r.body);

const carriers = (await admin('GET', '/bill-payments/carriers')).body;   // commission rates: admins only
const carrier = carriers.find((c) => c.commission_type === 'percent') ?? carriers[0];
r = await emp('POST', '/bill-payments', { carrier_id: carrier.id, account_number: '4045550123', amount: 60, customer_fee: 3, payment_method: 'Cash', confirmation_number: 'EOD-1' });
const bill = r.body.payment ?? r.body;
check('cash bill payment ($60 + $3 fee)', r.status === 201, r.body);
const expectedCommission = carrier.commission_type === 'percent' ? Math.round(60 * Number(carrier.commission_value)) / 100
  : carrier.commission_type === 'flat' ? Number(carrier.commission_value) : 0;

let after = (await admin('GET', '/end-of-day')).body;
check('store money: sales before tax + the bill fee', delta(after.split.store_money, before.split.store_money) === 48, [before.split, after.split]);
check('sales tax kept apart', delta(after.split.sales_tax, before.split.sales_tax) === 3.6, after.split);
check('carrier money is the bill, not the store\'s', delta(after.split.carrier_money, before.split.carrier_money) === 60, after.split);
check('commission expected from the carrier', delta(after.split.commission_expected, before.split.commission_expected) === expectedCommission, [carrier, after.split]);
check('products counted in sales', after.sales.products.quantity - before.sales.products.quantity === 3, after.sales.products);
check('cash in the drawer: cash sale + cash bill and fee', delta(after.drawer.expected, before.drawer.expected) === 79.2, after.drawer);
check('cash row splits sales and bill payments',
  delta(method(after, 'Cash').sales, method(before, 'Cash').sales) === 16.2 &&
  delta(method(after, 'Cash').bill_payments, method(before, 'Cash').bill_payments) === 63, after.by_method);
check('card total', delta(method(after, 'Card').total, method(before, 'Card').total) === 32.4, after.by_method);
const me = after.by_employee.find((p) => p.name && p.sale_count > 0);
check('per-person totals', !!me, after.by_employee);

// --- A cash refund takes cash out of the drawer
r = await admin('POST', `/sales/${cashSale.id}/refund`, { payment_method: 'Cash', reason: 'Wrong case', items: [{ sale_item_id: cashSale.items[0].id, quantity: 1 }] });
const afterRefund = (await admin('GET', '/end-of-day')).body;
check('refund lowers cash and store money', r.status === 201 &&
  delta(afterRefund.drawer.expected, after.drawer.expected) === -16.2 &&
  delta(afterRefund.split.store_money, after.split.store_money) === -15 &&
  afterRefund.sales.refund_count === after.sales.refund_count + 1, afterRefund.sales);

// --- Closing the day
const expected = afterRefund.drawer.expected;
r = await emp('POST', '/end-of-day/close', {});
check('closing needs the cash count', r.status === 400, r.body);
r = await emp('POST', '/end-of-day/close', { counted_cash: 100, cash_out: 20 });
check('cash paid out needs a note', r.status === 400, r.body);
r = await emp('POST', '/end-of-day/close', { day: '2999-01-01', counted_cash: 1 });
check('a future day cannot be closed', r.status === 400, r.body);
r = await emp('POST', '/end-of-day/close', { counted_cash: expected - 20 + 5, cash_out: 20, note: 'Lunch for the shop' });
check('staff close the day: $5 over after a $20 paid out', r.status === 200 && r.body.close?.over_short === 5 &&
  r.body.close.expected_cash === expected - 20 && r.body.drawer.cash_out === 20 && r.body.close.closed_by_name, r.body.close);
r = await emp('POST', '/end-of-day/close', { counted_cash: 1 });
check('staff cannot close it again', r.status === 409, r.body);
r = await admin('POST', '/end-of-day/close', { counted_cash: expected - 20 - 2.5, cash_out: 20, note: 'Lunch for the shop. Recounted.' });
check('an admin can correct it: $2.50 short', r.status === 200 && r.body.close.over_short === -2.5 && r.body.close.updated_by_name, r.body.close);
check('… keeping who closed it', r.body.close.closed_by_name !== null && r.body.close.changed_since === false, r.body.close);

r = await admin('POST', `/bill-payments/${bill.id}/void`, { reason: 'Entered twice' });
r = await admin('GET', '/end-of-day');
check('a payment voided after closing is flagged', r.body.close.changed_since === true && r.body.bill_payments.voided_count >= 1, r.body.close);

// --- History
r = await emp('GET', '/end-of-day/history');
check('only admins see the history', r.status === 403, r.body);
r = await admin('GET', '/end-of-day/history');
check('history lists the closed day', r.status === 200 && r.body.length >= 1 && r.body[0].over_short === -2.5 && 'store_money' in r.body[0] && 'deposit' in r.body[0], r.body);

// --- Each store chooses how it closes
r = await admin('POST', '/end-of-day/close', { day: '2020-01-01', counted_cash: 100, deposit: 150 });
check('a deposit can\'t be more than the cash counted', r.status === 400, r.body);
r = await admin('POST', '/end-of-day/close', { day: '2020-01-01', opening_cash: 100, counted_cash: 200, deposit: 120, note: 'Old day' });
check('close a past day with a bank deposit', r.status === 200 && r.body.close.deposit === 120, r.body.close);

r = await emp('PUT', '/settings', { blind_close: true });
check('only admins change how the day closes', r.status === 403, r.body);
r = await admin('PUT', '/settings', { drawer_start_mode: 'sometimes' });
check('start mode must be fixed or carry_over', r.status === 400, r.body);
r = await admin('PUT', '/settings', { drawer_start_mode: 'carry_over' });
check('admin turns on carry over', r.status === 200 && r.body.drawer_start_mode === 'carry_over', r.body);
r = await admin('GET', '/end-of-day?day=2020-01-02');
check('carry over: the next day starts with what was left (counted - deposit)', r.body.drawer.starting_cash === 80 && r.body.preferences.start_mode === 'carry_over', r.body.drawer);
r = await admin('GET', '/end-of-day?day=2020-01-01');
check('… a closed day keeps its own starting cash', r.body.drawer.starting_cash === 100, r.body.drawer);
await admin('PUT', '/settings', { drawer_start_mode: 'fixed' });
r = await admin('GET', '/end-of-day?day=2020-01-02');
check('fixed: every day starts with the set amount', r.body.drawer.starting_cash === 150, r.body.drawer);

// Who can close is the "Close the day" permission: take it off the Cashier role (the employee's)
const cashier = (await admin('GET', '/roles')).body.roles.find((x) => x.name === 'Cashier');
await admin('PUT', `/roles/${cashier.id}`, { permissions: cashier.permissions.filter((p) => p !== 'day.close') });
r = await emp('GET', '/end-of-day?day=2020-01-03');
check('a role without "Close the day": staff are told they can\'t close', r.body.can_close === false, r.body.can_close);
r = await emp('POST', '/end-of-day/close', { day: '2020-01-03', counted_cash: 150 });
check('… and the server refuses it', r.status === 403, r.body);
r = await admin('POST', '/end-of-day/close', { day: '2020-01-03', counted_cash: 150 });
check('… admins close', r.status === 200 && r.body.close.over_short === 0, r.body.close);
await admin('PUT', `/roles/${cashier.id}`, { permissions: cashier.permissions });

await admin('PUT', '/settings', { blind_close: true });
r = await emp('GET', '/end-of-day');
check('blind close: staff get no totals or expected cash', r.body.blind === true && !r.body.split && !r.body.by_method &&
  r.body.drawer.expected === undefined && r.body.close && r.body.close.over_short === undefined && r.body.close.expected_cash === undefined, r.body);
r = await admin('GET', '/end-of-day');
check('… admins still see everything', r.body.blind === false && r.body.split && r.body.close.over_short !== undefined, r.body.close);
r = await emp('POST', '/end-of-day/close', { day: '2020-01-04', counted_cash: 151 });
check('… staff close blind', r.status === 200 && r.body.blind === true && r.body.close.counted_cash === 151 && r.body.close.over_short === undefined, r.body);
r = await admin('GET', '/end-of-day?day=2020-01-04');
check('… and the admin sees how it came out', r.body.close.over_short === 1, r.body.close);
await admin('PUT', '/settings', { blind_close: false });

// --- Stores are separate
r = await qf('GET', '/end-of-day');
check('another store has its own day', r.status === 200 && r.body.close === null && r.body.sales.count === 0, r.body.sales);
r = await qf('GET', '/end-of-day/history');
check('… and its own history', r.status === 200 && r.body.length === 0, r.body);

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exitCode = failures ? 1 : 0;
