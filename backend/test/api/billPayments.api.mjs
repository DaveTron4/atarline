// Exercises the carrier bill payment API end to end against a running server with seed data.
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
  if (!cond) { failures++; console.log('      ', JSON.stringify(detail).slice(0, 400)); }
};
const today = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());

const emp = call(await login('atarlineEmployee', 'atarline'));
const admin = call(await login('atarlineAdmin', 'atarline'));
const qf = call(await login('qfAdmin', 'quickfix'));

// --- Setup: carriers and payment services
let r = await emp('GET', '/bill-payments/carriers');
check('staff can list carriers', r.status === 200 && r.body.length === 4, r.body);
const metro = r.body.find((c) => c.name === 'Metro by T-Mobile');
const cricket = r.body.find((c) => c.name === 'Cricket Wireless');

r = await emp('POST', '/bill-payments/carriers', { name: 'Boost Mobile' });
check('only admins add carriers', r.status === 403, r);
r = await admin('POST', '/bill-payments/carriers', { name: 'boost mobile', commission_type: 'percent', commission_value: 2.5, customer_fee: 2 });
check('admin adds a carrier', r.status === 201 && r.body.name === 'boost mobile', r.body);
const boost = r.body;
r = await admin('POST', '/bill-payments/carriers', { name: 'Boost Mobile' });
check('carrier names are unique per store (any case)', r.status === 409, r.body);
r = await admin('POST', '/bill-payments/carriers', { name: 'Bad', commission_type: 'percent', commission_value: 150 });
check('percentage commission over 100 refused', r.status === 400, r.body);
r = await admin('PUT', `/bill-payments/carriers/${boost.id}`, { name: 'Boost Mobile' });
check('admin renames a carrier', r.status === 200 && r.body.name === 'Boost Mobile', r.body);
r = await qf('PUT', `/bill-payments/carriers/${boost.id}`, { name: 'Hijack' });
check('another store cannot edit this carrier', r.status === 404, r.body);
r = await qf('GET', '/bill-payments/carriers');
check('another store sees only its own carriers', r.status === 200 && !r.body.some((c) => c.id === boost.id), r.body);

r = await emp('GET', '/bill-payments/services');
const services = r.body;
check('every store starts with the dealer site', services.some((s) => s.name === 'Carrier dealer site'), services);
const portal = services.find((s) => s.name === 'Multi-carrier payment portal');

// --- Accounts with due status
r = await emp('GET', '/subscriptions?q=404-698');
check('find accounts by phone in any format', r.status === 200 && r.body.length >= 1, r.body);
const tmo = r.body.find((a) => a.carrier === 'T-Mobile');
check('accounts carry a bill status and next due date', tmo && tmo.status && 'next_due_date' in tmo, tmo);
check('PIN is not listed', tmo && !('account_pin' in tmo), tmo);

const clients = (await emp('GET', '/clients')).body;
const john = clients.find((c) => c.full_name === 'John Doe');
r = await emp('POST', '/subscriptions', {
  client_id: john.id, carrier_id: metro.id, account_number: '(404) 555-1234', account_pin: '9911', plan_amount: 40, payment_due_day: 31,
});
check('staff add an account with a PIN', r.status === 201 && r.body.account_number === '4045551234' && r.body.has_pin, r.body);
const metroAcc = r.body;
r = await emp('GET', `/subscriptions/${metroAcc.id}/pin`);
check('PIN can be shown on request', r.status === 200 && r.body.pin === '9911', r.body);
r = await qf('GET', `/subscriptions/${metroAcc.id}/pin`);
check('another store cannot read the PIN', r.status === 404, r.body);
r = await emp('POST', '/subscriptions', { client_id: john.id, carrier_id: metro.id, payment_due_day: 40 });
check('due day must be 1-31', r.status === 400, r.body);
r = await qf('POST', '/subscriptions', { client_id: john.id, carrier: 'X' });
check('cannot add an account to another store\'s customer', r.status === 404, r.body);

// --- Payments
r = await emp('POST', '/bill-payments', { subscription_id: metroAcc.id, amount: 40, payment_method: 'Cash', payment_service_id: portal.id });
check('pay a saved account: default fee and commission applied', r.status === 201
  && Number(r.body.customer_fee) === 3 && !('commission_amount' in r.body)
  && Number((await admin('GET', `/bill-payments/${r.body.id}`)).body.commission_amount) === 1.2
  && Number(r.body.total_collected) === 43 && r.body.carrier_name === 'Metro by T-Mobile'
  && r.body.payment_service_name === 'Multi-carrier payment portal' && r.body.receipt_number === 2, r.body);
const p1 = r.body;

r = await emp('GET', `/subscriptions/${metroAcc.id}`);
check('account shows as paid after payment', r.body.status === 'paid', r.body);

r = await emp('POST', '/bill-payments', { carrier_id: cricket.id, account_number: '678-555-0101', amount: 55, customer_fee: 0, payment_method: 'Card', confirmation_number: 'CRK-1' });
check('walk-in payment without a saved account; fee waived; flat commission', r.status === 201
  && r.body.subscription_id === null && Number(r.body.customer_fee) === 0
  && Number((await admin('GET', `/bill-payments/${r.body.id}`)).body.commission_amount) === 1.5
  && r.body.account_number === '6785550101', r.body);
const p2 = r.body;

r = await emp('POST', '/bill-payments', { carrier_id: boost.id, account_number: '7705550000', client_id: john.id, save_account: true, payment_due_day: 10, amount: 30, payment_method: 'Cash' });
check('payment can save the account for next time', r.status === 201 && r.body.subscription_id > 0, r.body);

r = await emp('POST', '/bill-payments', { carrier_id: cricket.id, account_number: '1', amount: 0, payment_method: 'Cash' });
check('amount must be more than 0', r.status === 400, r.body);
r = await emp('POST', '/bill-payments', { carrier_id: cricket.id, account_number: '1', amount: 10, payment_method: 'Bitcoin' });
check('payment method must be one the store accepts', r.status === 400, r.body);
r = await qf('POST', '/bill-payments', { subscription_id: metroAcc.id, amount: 10, payment_method: 'Cash' });
check('another store cannot pay this account', r.status === 404, r.body);
r = await emp('POST', '/bill-payments', { carrier_id: 999999, account_number: '1', amount: 10, payment_method: 'Cash' });
check('unknown carrier refused', r.status === 404, r.body);

// --- Confirmation numbers
r = await emp('GET', '/bill-payments?missing_confirmation=true');
check('list payments missing a confirmation number', r.status === 200 && r.body.some((p) => p.id === p1.id) && !r.body.some((p) => p.id === p2.id), r.body);
r = await emp('PATCH', `/bill-payments/${p1.id}/confirmation`, { confirmation_number: 'MTR-7781' });
check('staff fill in a missing confirmation', r.status === 200 && r.body.confirmation_number === 'MTR-7781', r.body);
r = await emp('PATCH', `/bill-payments/${p1.id}/confirmation`, { confirmation_number: 'OOPS' });
check('only admins change an entered confirmation', r.status === 403, r.body);
r = await admin('PATCH', `/bill-payments/${p1.id}/confirmation`, { confirmation_number: 'MTR-7782' });
check('admin corrects a confirmation', r.status === 200 && r.body.confirmation_number === 'MTR-7782', r.body);

// --- Search and filters
r = await emp('GET', `/bill-payments?from=${today()}&to=${today()}`);
check('today\'s payments', r.status === 200 && r.body.length === 3, r.body.length);
r = await emp('GET', '/bill-payments?q=MTR-7782');
check('search by confirmation number', r.body.length === 1 && r.body[0].id === p1.id, r.body);
r = await emp('GET', `/bill-payments?q=%23${p2.receipt_number}`);
check('search by receipt number', r.body.some((p) => p.id === p2.id), r.body);
r = await emp('GET', '/bill-payments?from=2026-13-45');
check('bad dates refused', r.status === 400, r.body);
r = await qf('GET', `/bill-payments/${p1.id}`);
check('another store cannot open this payment', r.status === 404, r.body);

// --- Void
r = await emp('POST', `/bill-payments/${p2.id}/void`, { reason: 'Wrong number' });
check('only admins void', r.status === 403, r.body);
r = await admin('POST', `/bill-payments/${p2.id}/void`, {});
check('void needs a reason', r.status === 400, r.body);
r = await admin('POST', `/bill-payments/${p2.id}/void`, { reason: 'Wrong number' });
check('admin voids a payment', r.status === 200 && r.body.status === 'Voided' && r.body.voided_by_name, r.body);
r = await admin('POST', `/bill-payments/${p2.id}/void`, { reason: 'again' });
check('cannot void twice', r.status === 409, r.body);
r = await admin('PATCH', `/bill-payments/${p2.id}/confirmation`, { confirmation_number: 'X' });
check('cannot edit a voided payment', r.status === 409, r.body);

// --- Due list
r = await emp('GET', '/bill-payments/due');
check('due list only has overdue / due soon accounts', r.status === 200 && r.body.every((a) => ['overdue', 'due_soon'].includes(a.status)), r.body);

// --- Commission report
r = await emp('GET', '/bill-payments/report');
check('report is admin only', r.status === 403, r.body);
r = await admin('GET', `/bill-payments/report?from=${today()}&to=${today()}`);
const byCarrier = Object.fromEntries((r.body.by_carrier ?? []).map((row) => [row.carrier, row]));
check('report totals exclude voided payments', r.status === 200 && r.body.totals.payments === 2
  && Number(r.body.totals.bill_total) === 70 && Number(r.body.totals.commission) === 1.95
  && Number(r.body.totals.fees) === 5 && r.body.voided_count === 1, r.body);
check('report by carrier', Number(byCarrier['Metro by T-Mobile']?.commission) === 1.2 && !byCarrier['Cricket Wireless'], r.body.by_carrier);
check('report by payment service', r.body.by_service.some((s) => s.service === 'Multi-carrier payment portal' && s.payments === 1), r.body.by_service);
r = await admin('GET', '/bill-payments/report?from=2026-12-31&to=2026-01-01');
check('report date order checked', r.status === 400, r.body);

// --- Settings
r = await admin('PUT', '/settings', { timezone: 'Mars/Base' });
check('invalid time zone refused', r.status === 400, r.body);
r = await admin('PUT', '/settings', { timezone: 'America/Chicago', bill_due_soon_days: 5, bill_receipt_note: 'Thanks!' });
check('bill settings saved', r.status === 200 && r.body.timezone === 'America/Chicago' && r.body.bill_due_soon_days === 5, r.body);
await admin('PUT', '/settings', { timezone: 'America/New_York', bill_due_soon_days: 3 });

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exitCode = failures ? 1 : 0;
