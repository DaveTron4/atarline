// Password reset, changing passwords, and turning logins off, against a running server with seed data.
// Reset links are emailed, so this test makes its own link in the database (it stores only the hash, like
// the server) instead of reading an inbox. Reads the same .env as the server for the database.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
import 'dotenv/config';
import crypto from 'node:crypto';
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
  return { status: r.status, body: await r.json() };
};
const req = (method) => async (path, body, token) => {
  const r = await fetch(`${A}${path}`, {
    method,
    headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  return { status: r.status, body: await r.json() };
};
const get = req('GET');
const put = req('PUT');
const login = (username, store, password = PASSWORD) => post('/auth/login', { username, password, subdomain: store });
const tokenFor = async (username, store, password = PASSWORD) => (await login(username, store, password)).body.token;

const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', JSON.stringify(detail).slice(0, 400)); }
};

const userId = async (store, username) =>
  (await db.query('SELECT u.id FROM users u JOIN tenants t ON t.id = u.tenant_id WHERE t.subdomain = $1 AND u.username = $2', [store, username])).rows[0].id;
const openLinks = async (id) =>
  (await db.query('SELECT COUNT(*)::int AS n FROM password_reset_tokens WHERE user_id = $1 AND used_at IS NULL', [id])).rows[0].n;
/** A reset link made the way the server makes them; returns the token that goes in the link */
const makeLink = async (id, minutes = 60) => {
  const token = crypto.randomBytes(32).toString('base64url');
  const hash = crypto.createHash('sha256').update(token).digest('hex');
  await db.query(
    `INSERT INTO password_reset_tokens (tenant_id, user_id, token_hash, expires_at)
     SELECT tenant_id, id, $2, NOW() + make_interval(mins => $3) FROM users WHERE id = $1`,
    [id, hash, minutes]
  );
  return token;
};

try {
  const admin = await tokenFor('atarlineAdmin', 'atarline');
  const empId = await userId('atarline', 'atarlineEmployee');

  // ---------- Forgot password ----------
  const unknown = await post('/auth/forgot-password', { store_id: 'nosuchstore', login: 'nobody' });
  check('forgot: unknown store gets the same answer', unknown.status === 200 && unknown.body.ok === true, unknown);
  const missing = await post('/auth/forgot-password', { store_id: 'atarline' });
  check('forgot: needs a username or email', missing.status === 400, missing);

  const byName = await post('/auth/forgot-password', { store_id: 'ATARLINE ', login: 'atarlineEmployee' });
  check('forgot: by username', byName.status === 200 && (await openLinks(empId)) === 1, { byName, links: await openLinks(empId) });
  await post('/auth/forgot-password', { store_id: 'atarline', login: 'EMPLOYEE@atarline.com' });
  check('forgot: asking again right away sends no second email', (await openLinks(empId)) === 1, await openLinks(empId));

  // A login with no email gets no link (but the same answer)
  const noEmail = await post('/auth/register', { username: 'counter2', password: 'Counter123', full_name: 'Counter Two' }, admin);
  check('admin adds a login without email', noEmail.status === 201 && noEmail.body.email === null && noEmail.body.role === 'employee', noEmail);
  const forgotNoEmail = await post('/auth/forgot-password', { store_id: 'atarline', login: 'counter2' });
  check('forgot: no email on file, same answer, no link', forgotNoEmail.status === 200 && (await openLinks(noEmail.body.id)) === 0, forgotNoEmail);

  const superId = await userId('system', 'David');
  await post('/auth/forgot-password', { store_id: 'system', login: 'David' });
  check('forgot: never for the superadmin', (await openLinks(superId)) === 0);

  // ---------- Using a link ----------
  const bad = await post('/auth/reset-password/check', { token: 'x'.repeat(43) });
  check('link: a made-up link is refused', bad.status === 400 && /expired/i.test(bad.body.error), bad);
  const expired = await makeLink(empId, -1);
  check('link: an expired link is refused', (await post('/auth/reset-password/check', { token: expired })).status === 400);

  const empSession = await tokenFor('atarlineEmployee', 'atarline');
  const link = await makeLink(empId);
  const who = await post('/auth/reset-password/check', { token: link });
  check('link: says which store and login', who.status === 200 && who.body.username === 'atarlineEmployee' && who.body.store_id === 'atarline' && who.body.store_name, who);
  const short = await post('/auth/reset-password', { token: link, password: 'short' });
  check('reset: password must be 8+ characters', short.status === 400 && /8 characters/.test(short.body.error), short);
  const done = await post('/auth/reset-password', { token: link, password: 'NewPass456' });
  check('reset: sets the new password', done.status === 200 && done.body.username === 'atarlineEmployee', done);
  check('reset: every open link for that login is used up', (await openLinks(empId)) === 0, await openLinks(empId));
  check('reset: the link works only once', (await post('/auth/reset-password', { token: link, password: 'Another789' })).status === 400);
  check('reset: the old password stops working', (await login('atarlineEmployee', 'atarline')).status === 401);
  const oldSession = await get('/dashboard', null, empSession);
  check('reset: logs out sessions from before', oldSession.status === 401 && /password was changed/i.test(oldSession.body.error), oldSession);
  const newLogin = await login('atarlineEmployee', 'atarline', 'NewPass456');
  check('reset: the new password logs in', newLogin.status === 200, newLogin);
  let emp = newLogin.body.token;
  check('reset: the new session works', (await get('/dashboard', null, emp)).status === 200);

  // ---------- My account ----------
  const me = await get('/auth/me', null, emp);
  check('me: shows my login', me.status === 200 && me.body.username === 'atarlineEmployee' && me.body.email === 'employee@atarline.com', me);
  const wrongCurrent = await post('/auth/change-password', { current_password: 'nope', new_password: 'Changed123' }, emp);
  check('change password: needs the right current password', wrongCurrent.status === 400 && /current password/i.test(wrongCurrent.body.error), wrongCurrent);
  const same = await post('/auth/change-password', { current_password: 'NewPass456', new_password: 'NewPass456' }, emp);
  check('change password: must be a different password', same.status === 400, same);
  const otherDevice = emp;
  const changed = await post('/auth/change-password', { current_password: 'NewPass456', new_password: 'Changed123' }, emp);
  check('change password: gives back a fresh login', changed.status === 200 && typeof changed.body.token === 'string', changed);
  check('change password: the fresh login works', (await get('/dashboard', null, changed.body.token)).status === 200);
  check('change password: other devices are logged out', (await get('/dashboard', null, otherDevice)).status === 401);
  emp = changed.body.token;

  const emailNoPw = await put('/auth/me/email', { email: 'me@example.com' }, emp);
  check('my email: needs the current password', emailNoPw.status === 400, emailNoPw);
  const emailBad = await put('/auth/me/email', { email: 'not an email', current_password: 'Changed123' }, emp);
  check('my email: checks the address', emailBad.status === 400, emailBad);
  const emailTaken = await put('/auth/me/email', { email: 'Admin@Atarline.com', current_password: 'Changed123' }, emp);
  check('my email: can\'t use another login\'s email', emailTaken.status === 400 && /already uses/.test(emailTaken.body.error), emailTaken);
  const emailOk = await put('/auth/me/email', { email: 'Staff@Example.com', current_password: 'Changed123' }, emp);
  check('my email: saved (lowercase)', emailOk.status === 200 && emailOk.body.email === 'staff@example.com', emailOk);

  // ---------- Admins manage logins ----------
  const staffTries = await post(`/users/${noEmail.body.id}/password`, { password: 'Whatever123' }, emp);
  check('staff can\'t set others\' passwords', staffTries.status === 403, staffTries);
  const ownViaAdmin = await post(`/users/${await userId('atarline', 'atarlineAdmin')}/password`, { password: 'Whatever123' }, admin);
  check('admin: own password goes through My account', ownViaAdmin.status === 400, ownViaAdmin);
  const counterSession = await tokenFor('counter2', 'atarline', 'Counter123');
  const setPw = await post(`/users/${noEmail.body.id}/password`, { password: 'Temp12345' }, admin);
  check('admin: sets a new password for staff', setPw.status === 200, setPw);
  check('admin set password: their old session ends', (await get('/dashboard', null, counterSession)).status === 401);
  check('admin set password: the new one logs in', (await login('counter2', 'atarline', 'Temp12345')).status === 200);

  const edit = await put(`/users/${noEmail.body.id}`, { full_name: 'Counter Two B', email: 'counter2@example.com' }, admin);
  check('admin: edits name and email', edit.status === 200 && edit.body.full_name === 'Counter Two B' && edit.body.email === 'counter2@example.com', edit);
  const dupName = await post('/auth/register', { username: 'counter2', password: 'Counter123' }, admin);
  check('admin: a taken username is a readable error', dupName.status === 400 && /already taken/.test(dupName.body.error), dupName);
  const weak = await post('/auth/register', { username: 'counter3', password: 'short' }, admin);
  check('admin: new logins need an 8+ character password', weak.status === 400, weak);

  // Second admin, roles, and keeping an admin
  const admin2 = await post('/auth/register', { username: 'manager', password: 'Manager123', role: 'admin', email: 'manager@example.com' }, admin);
  check('admin: adds another admin', admin2.status === 201 && admin2.body.role === 'admin', admin2);
  const ownRole = await put(`/users/${await userId('atarline', 'atarlineAdmin')}`, { role: 'employee' }, admin);
  check('admin: can\'t change their own role', ownRole.status === 400, ownRole);
  const disableSelf = await post(`/users/${await userId('atarline', 'atarlineAdmin')}/disable`, {}, admin);
  check('admin: can\'t turn off their own login', disableSelf.status === 400, disableSelf);

  // Turning a login off
  const counterNow = await tokenFor('counter2', 'atarline', 'Temp12345');
  const off = await post(`/users/${noEmail.body.id}/disable`, {}, admin);
  check('admin: turns a login off', off.status === 200 && off.body.disabled_at, off);
  const offSession = await get('/dashboard', null, counterNow);
  check('turned off: their session ends', offSession.status === 401 && /turned off/.test(offSession.body.error), offSession);
  const offLogin = await login('counter2', 'atarline', 'Temp12345');
  check('turned off: login says so (after the right password)', offLogin.status === 403 && /turned off/.test(offLogin.body.error), offLogin);
  check('turned off: a wrong password still says only "invalid"', (await login('counter2', 'atarline', 'Wrong12345')).status === 401);
  await post('/auth/forgot-password', { store_id: 'atarline', login: 'counter2' });
  check('turned off: no reset link', (await openLinks(noEmail.body.id)) === 0);
  const list = await get('/users', null, admin);
  const listed = list.body.find((u) => u.username === 'counter2');
  check('turned off: listed last, marked', listed?.disabled_at && list.body[list.body.length - 1].username === 'counter2', list.body.map((u) => u.username));
  const on = await post(`/users/${noEmail.body.id}/enable`, {}, admin);
  check('admin: turns it back on', on.status === 200 && on.body.disabled_at === null && (await login('counter2', 'atarline', 'Temp12345')).status === 200, on);

  // Other stores
  const qf = await tokenFor('qfAdmin', 'quickfix');
  check('other store: can\'t edit this store\'s logins', (await put(`/users/${empId}`, { full_name: 'X' }, qf)).status === 404);
  check('other store: can\'t set this store\'s passwords', (await post(`/users/${empId}/password`, { password: 'Hacked1234' }, qf)).status === 404);
  check('other store: can\'t turn off this store\'s logins', (await post(`/users/${empId}/disable`, {}, qf)).status === 404);

  // The superadmin can't leave a store without an admin
  const sa = await tokenFor('David', 'system');
  const qfAdminId = await userId('quickfix', 'qfAdmin');
  const lastAdmin = await put(`/users/${qfAdminId}`, { role: 'employee' }, sa);
  check('a store keeps at least one admin', lastAdmin.status === 400 && /at least one admin/.test(lastAdmin.body.error), lastAdmin);
  const lastAdminOff = await post(`/users/${qfAdminId}/disable`, {}, sa);
  check('a store keeps at least one admin who can log in', lastAdminOff.status === 400, lastAdminOff);

  // Undo what other tests rely on: the employee's seed password
  await db.query(`UPDATE users SET password_hash = (SELECT password_hash FROM users WHERE username = 'atarlineAdmin'), email = 'employee@atarline.com' WHERE id = $1`, [empId]);
} finally {
  await db.end();
}

if (failures) {
  console.log(`\n${failures} FAILED`);
  process.exit(1);
}
console.log('\nAll password checks passed');
