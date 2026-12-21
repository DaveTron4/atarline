// What a store records about each phone: color, storage, battery, iCloud/Google lock, IMEI check, where it came from.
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
// A valid IMEI (Luhn check digit) that's new each run
const tag = Date.now().toString().slice(-6);
const imei = (n) => {
  const body = `3569${tag}${String(n).padStart(4, '0')}`;
  const sum = [...body].reverse().reduce((t, ch, i) => { let d = Number(ch) * (i % 2 === 0 ? 2 : 1); if (d > 9) d -= 9; return t + d; }, 0);
  return body + ((10 - (sum % 10)) % 10);
};

const admin = as(await login('atarlineAdmin'));
const staff = as(await login('atarlineEmployee'));

let r = await admin('POST', '/products', { name: `Test iPhone 15 ${tag}`, price: 500, cost: 300, track_imei: true, category: 'Phones' });
const phone = r.body;
check('add a phone model tracked by IMEI', r.status === 201 && phone.track_imei, r);

// ---------- Receiving with every detail ----------
r = await admin('POST', `/products/${phone.id}/units`, {
  imeis: [imei(1), imei(2)], condition: 'Like new', carrier_lock: 'Unlocked', color: 'Blue', storage: '128GB',
  battery_health: 91, activation_lock: 'Off', imei_status: 'Clean', source: 'Trade-in from J. Smith', notes: 'Small scratch on back',
});
check('receive two phones with all their details', r.status === 201 && r.body.received === 2, r);
r = await admin('GET', `/products/${phone.id}/units`);
const [a, b] = r.body;
check('each phone keeps every detail', r.body.length === 2 && r.body.every((u) =>
  u.color === 'Blue' && u.storage === '128GB' && u.battery_health === 91 && u.activation_lock === 'Off' &&
  u.imei_status === 'Clean' && u.source === 'Trade-in from J. Smith' && u.notes === 'Small scratch on back'), r.body);

// Details left out are "not checked"
r = await admin('POST', `/products/${phone.id}/units`, { imeis: [imei(3)] });
r = await admin('GET', `/products/${phone.id}/units`);
const plain = r.body.find((u) => u.imei === imei(3));
check('details left out stay empty (not checked)', plain && plain.battery_health === null && plain.activation_lock === null && plain.imei_status === null && plain.source === null, plain);

// ---------- Checked values ----------
for (const [body, label] of [
  [{ battery_health: 101 }, 'battery over 100%'],
  [{ battery_health: -1 }, 'battery below 0%'],
  [{ battery_health: 85.5 }, 'battery not a whole number'],
  [{ battery_health: 'lots' }, 'battery not a number'],
  [{ activation_lock: 'Maybe' }, 'a lock that is not Off or On'],
  [{ imei_status: 'Stolen' }, 'an IMEI check that is not on the list'],
  [{ source: 'x'.repeat(101) }, 'a "bought from" over 100 characters'],
]) {
  r = await admin('POST', `/products/${phone.id}/units`, { imeis: [imei(9)], ...body });
  check(`refused: ${label}`, r.status === 400, r);
}
r = await admin('GET', `/products/${phone.id}/units`);
check('nothing was saved by the refused ones', !r.body.some((u) => u.imei === imei(9)), r.body.length);

// ---------- Editing one phone ----------
r = await admin('PUT', `/products/units/${b.id}`, { color: 'Black', battery_health: 0, activation_lock: 'On', imei_status: 'Unpaid balance' });
check('edit one phone of a batch', r.status === 200 && r.body.color === 'Black' && r.body.battery_health === 0 && r.body.activation_lock === 'On' && r.body.imei_status === 'Unpaid balance', r);
check('fields not sent keep their value', r.body.storage === '128GB' && r.body.source === 'Trade-in from J. Smith', r.body);
r = await admin('GET', `/products/${phone.id}/units`);
check('the other phone of the batch is unchanged', r.body.find((u) => u.id === a.id)?.color === 'Blue', r.body);
r = await admin('PUT', `/products/units/${b.id}`, { battery_health: '', activation_lock: '', imei_status: '' });
check('clearing a detail makes it "not checked"', r.status === 200 && r.body.battery_health === null && r.body.activation_lock === null && r.body.imei_status === null, r.body);
r = await staff('PUT', `/products/units/${b.id}`, { color: 'Pink' });
check("staff can't edit a phone", r.status === 403, r);

// ---------- Scanning and selling ----------
r = await staff('GET', `/products/lookup?code=${imei(1)}`);
check('scanning a phone shows its details', r.status === 200 && r.body.type === 'unit' && r.body.unit.battery_health === 91 && r.body.unit.imei_status === 'Clean', r);
r = await staff('POST', '/sales', { payment_method: 'Cash', items: [{ product_unit_id: a.id }] });
check('sell the phone', r.status === 201, r);
const sale = r.body.sale;
const line = sale?.items?.find((i) => i.imei === imei(1));
check('the receipt line has its storage, color and carrier', line?.storage === '128GB' && line?.color === 'Blue' && line?.carrier_lock === 'Unlocked', line);
r = await admin('PUT', `/products/units/${a.id}`, { color: 'Red' });
check("a sold phone can't be edited", r.status === 409, r);

console.log(failures ? `\n${failures} check(s) failed` : '\nAll phone detail checks passed');
process.exit(failures ? 1 : 0);
