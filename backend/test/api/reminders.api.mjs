// Exercises customer reminders (bill due, bill overdue, repair ready) against a running server with seed data.
// The server must send email in "log" mode (the development default: nothing is really sent; addresses ending
// in @fail.test fail). It backdates one account in the database, so it reads the same .env as the server.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
import 'dotenv/config';
import pg from 'pg';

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

const emp = call(await login('atarlineEmployee', 'atarline'));
const admin = call(await login('atarlineAdmin', 'atarline'));
const qf = call(await login('qfAdmin', 'quickfix'));
const anon = call(null);

// The store's today, and day-of-month for tomorrow and two days ago
const settings = (await admin('GET', '/settings')).body;
const today = new Intl.DateTimeFormat('en-CA', { timeZone: settings.timezone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const shifted = (offset) => {
  const d = new Date(`${today}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + offset);
  return d;
};
const dayOfMonth = (offset) => shifted(offset).getUTCDate();
const friendly = (offset) => shifted(offset).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

// --- Settings
let r = await emp('PUT', '/settings', { reminders_enabled: true });
check('only admins set up reminders', r.status === 403, r.body);
r = await admin('PUT', '/settings', { reminder_bill_due_days: 99 });
check('days before due is checked', r.status === 400, r.body);
r = await admin('PUT', '/settings', { reminder_reply_to: 'not an email' });
check('reply-to must be an email', r.status === 400, r.body);
r = await admin('PUT', '/settings', { reminder_templates: { birthday: { subject: 'Hi' } } });
check('unknown reminder wording is refused', r.status === 400, r.body);
r = await admin('PUT', '/settings', { reminder_templates: { bill_due: { subject: 'Two\nlines' } } });
check('a subject must be one line', r.status === 400, r.body);
r = await admin('PUT', '/settings', {
  reminders_enabled: true, reminder_bill_due_days: 2, reminder_bill_overdue_days: 1, reminder_send_from: 9, reminder_send_until: 20,
  reminder_reply_to: 'owner@example.com',
});
check('admin turns reminders on', r.status === 200 && r.body.reminders_enabled === true && r.body.reminder_reply_to === 'owner@example.com', r.body);

r = await emp('GET', '/reminders/templates');
check('only admins see the wording setup', r.status === 403, r.body);
r = await admin('GET', '/reminders/templates');
check('default wording and placeholders', r.status === 200 && r.body.defaults.bill_due.subject && r.body.placeholders.repair_ready.device && r.body.email_mode === 'log', r.body);
r = await admin('POST', '/reminders/preview', { kind: 'bill_due', subject: 'Pay {carrier} by {due_date} at {store_name}' });
check('preview fills in the store\'s own wording', r.status === 200 && r.body.subject === `Pay Metro by Mon, Dec 15 at ${settings.store.store_name}` &&
  r.body.text.includes('Stop these emails') && r.body.reply_to === 'owner@example.com', r.body);
r = await admin('POST', '/reminders/preview', { kind: 'nope' });
check('preview needs a known kind', r.status === 400, r.body);

// --- Customers: one agreed to email, one didn't, one whose email fails
r = await admin('POST', '/clients', { full_name: 'Rita Reminder', email: 'rita@example.com', phone_number: '4045550101', email_opt_in: true });
const rita = r.body;
check('a customer agrees to email reminders', r.status === 201 && rita.email_opt_in === true && rita.email_opt_in_at && rita.consent_source === 'store', rita);
r = await admin('POST', '/clients', { full_name: 'Ned Noconsent', email: 'ned@example.com', phone_number: '4045550102' });
const ned = r.body;
check('consent is off unless asked', r.status === 201 && ned.email_opt_in === false && ned.email_opt_in_at === null, ned);
r = await admin('POST', '/clients', { full_name: 'Fay Failing', email: 'fay@fail.test', email_opt_in: true });
const fay = r.body;
r = await admin('POST', '/clients', { full_name: 'Bad Consent', email_opt_in: 'yes' });
check('consent must be true or false', r.status === 400, r.body);

const carriers = (await emp('GET', '/bill-payments/carriers')).body;
const metro = carriers.find((c) => c.name === 'Metro') ?? carriers[0];
const account = async (client, number, dueDay) =>
  (await emp('POST', '/subscriptions', { client_id: client.id, carrier_id: metro.id, account_number: number, plan_amount: 45, payment_due_day: dueDay })).body;
const ritaDue = await account(rita, '4045550111', dayOfMonth(1));
const nedDue = await account(ned, '4045550112', dayOfMonth(1));
await account(fay, '4045550113', dayOfMonth(1));
const ritaLate = await account(rita, '4045550114', dayOfMonth(-2));
// An account only counts as overdue if it existed before the missed due date
const db = new pg.Client(process.env.DATABASE_URL ? { connectionString: process.env.DATABASE_URL } : {});
await db.connect();
await db.query(`UPDATE subscriptions SET created_at = NOW() - INTERVAL '60 days' WHERE id = $1`, [ritaLate.id]);

r = await emp('POST', '/repairs', {
  client_id: rita.id, device: { manufacturer: 'Apple', model: 'iPhone 13' }, issue_description: 'Battery', quoted_price: 80,
});
const ticket = r.body.ticket;
r = await emp('POST', `/repairs/${ticket.id}/status`, { status: 'Done' });
check('repair marked ready', r.status === 200, r.body);

// --- What's coming up
r = await emp('GET', '/reminders/outlook');
check('only admins see what is coming up', r.status === 403, r.body);
r = await admin('GET', '/reminders/outlook');
const items = r.body.items ?? [];
const item = (kind, clientId) => items.find((i) => i.kind === kind && i.client_id === clientId);
check('coming up: bill due tomorrow', item('bill_due', rita.id)?.state === 'waiting' && item('bill_due', rita.id).subscription_id === ritaDue.id, items);
check('coming up: bill two days late', item('bill_overdue', rita.id)?.state === 'waiting' && item('bill_overdue', rita.id).subscription_id === ritaLate.id, items);
check('coming up: repair ready', item('repair_ready', rita.id)?.state === 'waiting', items);
check('customers who didn\'t agree are shown, not emailed', item('bill_due', ned.id)?.state === 'not_opted_in' && item('bill_due', ned.id).subscription_id === nedDue.id, items);

// --- Sending
r = await emp('POST', '/reminders/run');
check('only admins send now', r.status === 403, r.body);
r = await admin('POST', '/reminders/run');
check('send now: 3 sent, 1 failed', r.status === 200 && r.body.sent === 3 && r.body.failed === 1, r.body);
r = await admin('POST', '/reminders/run');
check('nothing goes out twice (the failed one is tried again)', r.body.sent === 0 && r.body.failed === 1, r.body);
await admin('POST', '/reminders/run');
r = await admin('POST', '/reminders/run');
check('a failing address is tried 3 times, then left', r.body.sent === 0 && r.body.failed === 0, r.body);

r = await emp('GET', `/reminders?client_id=${rita.id}`);
check('staff see what was sent to a customer', r.status === 200 && r.body.length === 3 && r.body.every((n) => n.status === 'sent' && n.recipient === 'rita@example.com'), r.body);
const byKind = Object.fromEntries((r.body ?? []).map((n) => [n.kind, n]));
check('bill due email', byKind.bill_due?.subject === `Your ${metro.name} bill is due ${friendly(1)}` &&
  byKind.bill_due.body.includes('ending in 0111 of $45.00') && byKind.bill_due.body.includes('Hi Rita'), byKind.bill_due);
check('overdue email', byKind.bill_overdue?.body.includes('ending in 0114') && byKind.bill_overdue.subject === `Your ${metro.name} bill is past due`, byKind.bill_overdue);
check('repair ready email with the balance', byKind.repair_ready?.subject === 'Your Apple iPhone 13 is ready for pickup' &&
  byKind.repair_ready.body.includes(`repair #${ticket.ticket_number}`) && byKind.repair_ready.body.includes('balance due at pickup is $80.00'), byKind.repair_ready);
check('every email has the store and an unsubscribe link', byKind.bill_due?.body.includes(settings.store.store_name) && /unsubscribe\?token=/.test(byKind.bill_due.body), byKind.bill_due?.body);
r = await emp('GET', `/reminders?client_id=${fay.id}`);
check('a failed email is logged with the reason', r.body[0]?.status === 'failed' && r.body[0].attempts === 3 && r.body[0].error, r.body);
r = await emp('GET', `/reminders?repair_ticket_id=${ticket.id}`);
check('reminders for a repair', r.body.length === 1 && r.body[0].kind === 'repair_ready', r.body);
r = await emp('GET', `/repairs/${ticket.id}`);
check('the repair shows the customer\'s consent', r.body.client_email_opt_in === true, r.body.client_email_opt_in);

r = await admin('GET', '/reminders/outlook');
check('coming up now shows them as sent', r.body.items.find((i) => i.kind === 'bill_due' && i.client_id === rita.id)?.state === 'sent', r.body.items);

// A repair that goes back to work and is ready again gets a new email
await emp('POST', `/repairs/${ticket.id}/status`, { status: 'In Progress' });
await db.query(`SELECT pg_sleep(1.1)`);
await emp('POST', `/repairs/${ticket.id}/status`, { status: 'Done' });
r = await admin('POST', '/reminders/run');
check('ready again → one more email', r.body.sent === 1, r.body);

// --- Unsubscribe link (no login)
const token = decodeURIComponent(byKind.bill_due.body.match(/unsubscribe\?token=([^\s]+)/)[1]);
r = await anon('GET', `/public/unsubscribe?token=${encodeURIComponent(token)}`);
check('the link shows the store and that emails are on', r.status === 200 && r.body.subscribed === true && r.body.store_name === settings.store.store_name, r.body);
check('looking at the link changes nothing', (await emp('GET', `/clients/${rita.id}`)).body.email_opt_in === true, null);
r = await anon('GET', `/public/unsubscribe?token=${encodeURIComponent(token.slice(0, -2) + 'xx')}`);
check('a changed link is refused', r.status === 404, r.body);
r = await anon('POST', `/public/unsubscribe?token=${encodeURIComponent(token)}`);
check('the customer unsubscribes', r.status === 200 && r.body.subscribed === false, r.body);
r = await emp('GET', `/clients/${rita.id}`);
check('… and is marked as opted out by the link', r.body.email_opt_in === false && r.body.consent_source === 'unsubscribe_link', r.body);
r = await admin('GET', '/reminders/outlook');
check('… so new reminders show as not agreed', r.body.items.every((i) => i.client_id !== rita.id || i.state === 'sent' || i.state === 'not_opted_in'), r.body.items);

r = await emp('PATCH', `/clients/${rita.id}/consent`, { email_opt_in: true });
check('staff record consent again when the customer asks', r.status === 200 && r.body.email_opt_in === true && r.body.consent_source === 'store', r.body);
r = await emp('PATCH', `/clients/${ned.id}/consent`, { email_opt_in: 'sure' });
check('consent must be true or false', r.status === 400, r.body);
r = await emp('PATCH', `/clients/${ned.id}/consent`, { email: 'not-an-email' });
check('an email added with consent is checked', r.status === 400, r.body);
r = await qf('PATCH', `/clients/${ned.id}/consent`, { email_opt_in: true });
check('another store can\'t change this customer', r.status === 404, r.body);
r = await admin('PUT', `/clients/${ned.id}`, { ...ned, full_name: 'Ned Noconsent' });
check('editing a customer without the field leaves consent as is', r.status === 200 && r.body.email_opt_in === false, r.body);
r = await admin('PUT', `/clients/${ned.id}`, { ...ned, email_opt_in: true });
check('admins can set consent when editing a customer', r.body.email_opt_in === true && r.body.email_opt_in_at, r.body);
r = await emp('PATCH', `/clients/${fay.id}/consent`, { email_opt_in: false });
check('… and staff turn it off', r.body.email_opt_in === false, r.body);

// --- Test email
r = await emp('POST', '/reminders/test', { to: 'owner@example.com' });
check('only admins send a test', r.status === 403, r.body);
r = await admin('POST', '/reminders/test', { to: 'nope' });
check('a test needs an address', r.status === 400, r.body);
r = await admin('POST', '/reminders/test', { to: 'owner@example.com', kind: 'repair_ready' });
check('admin sends a test email', r.status === 200 && r.body.status === 'sent' && r.body.subject.startsWith('[Test] '), r.body);
r = await admin('POST', '/reminders/test', { to: 'owner@fail.test' });
check('a test that fails says why', r.status === 502 && /could not be sent/.test(r.body.error), r.body);

// --- Turned off / other stores
await admin('PUT', '/settings', { reminders_enabled: false });
r = await admin('POST', '/reminders/run');
check('turned off: nothing is sent', r.body.sent === 0 && /turned off/.test(r.body.skipped), r.body);
r = await qf('GET', '/reminders');
check('another store sees none of these', r.status === 200 && r.body.length === 0, r.body);
r = await qf('GET', `/reminders?client_id=${rita.id}`);
check('… even asking for this store\'s customer', r.status === 200 && r.body.length === 0, r.body);

await db.end();
console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exitCode = failures ? 1 : 0;
