// Custom roles: presets, what a role allows (checked by the server on every request), and the safeguards that
// stop a store locking itself out or someone giving themselves more than they have.
// Usage: start the dev server on a freshly reset database (npm run db:reset), then npm run test:api
const A = process.env.API_URL ?? 'http://localhost:3000/api';
const PASSWORD = process.env.SEED_PASSWORD ?? 'Password123';
let failures = 0;
const check = (label, cond, detail) => {
  console.log(`${cond ? 'PASS' : 'FAIL'}  ${label}`);
  if (!cond) { failures++; console.log('      ', String(JSON.stringify(detail)).slice(0, 400)); }
};
const loginFull = async (username, subdomain = 'atarline', password = PASSWORD) => {
  const r = await fetch(`${A}/auth/login`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password, subdomain }) });
  const body = await r.json();
  if (!body.token) throw new Error(`Couldn't log in as ${username}: ${JSON.stringify(body)}`);
  return body;
};
const as = (token) => async (method, path, body) => {
  const r = await fetch(`${A}${path}`, { method, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, body: text ? JSON.parse(text) : null };
};
const run = Date.now().toString(36);

const ownerLogin = await loginFull('atarlineAdmin');
const owner = as(ownerLogin.token);
const staffLogin = await loginFull('atarlineEmployee');
const staff = as(staffLogin.token);

// ---------- Presets and what a login is told ----------
check('login: an Owner is told their role and that they can do everything',
  ownerLogin.user.roleName === 'Owner' && ownerLogin.user.permissions.length === 21, ownerLogin.user);
check('login: the seed employee is a Cashier with the Cashier permissions',
  staffLogin.user.roleName === 'Cashier' && staffLogin.user.permissions.includes('sales.checkout') && !staffLogin.user.permissions.includes('sales.refund'), staffLogin.user);
const me = (await staff('GET', '/auth/me')).body;
check('/auth/me gives the role and permissions', me.role_name === 'Cashier' && Array.isArray(me.permissions) && me.role_id > 0, me);

let r = await owner('GET', '/roles');
const roles = r.body.roles;
const byName = (n) => roles.find((x) => x.name === n);
check('a store starts with Owner, Manager, Cashier and Technician',
  r.status === 200 && ['Owner', 'Manager', 'Cashier', 'Technician'].every((n) => byName(n)), roles?.map((x) => x.name));
check('… Owner first, with everything', roles[0].name === 'Owner' && roles[0].is_owner && roles[0].permissions.length === 21, roles[0]);
check('… Managers can do everything but logins and billing',
  byName('Manager').permissions.length === 19 && !byName('Manager').permissions.includes('store.logins') && !byName('Manager').permissions.includes('store.billing'));
check('… each says how many logins have it', byName('Owner').user_count >= 1 && byName('Cashier').user_count >= 1, roles.map((x) => x.user_count));
check('… and the permission list comes with it', Array.isArray(r.body.groups) && r.body.groups.some((g) => g.permissions.some((p) => p.key === 'money.costs')));
check('staff can\'t see or change roles', (await staff('GET', '/roles')).status === 403 && (await staff('POST', '/roles', { name: 'x', permissions: [] })).status === 403);

// The other store's roles are its own
const qf = as((await loginFull('qfAdmin', 'quickfix')).token);
const qfRoles = (await qf('GET', '/roles')).body.roles;
check('another store sees only its own roles', qfRoles.every((x) => !roles.some((y) => y.id === x.id)), qfRoles);
check('another store can\'t change this store\'s roles', (await qf('PUT', `/roles/${byName('Cashier').id}`, { name: 'Hacked' })).status === 404);
check('another store can\'t delete this store\'s roles', (await qf('DELETE', `/roles/${byName('Technician').id}`)).status === 404);
check('another store can\'t give its logins this store\'s roles',
  (await qf('PUT', `/users/${(await qf('GET', '/users')).body.find((u) => !u.is_owner).id}`, { role_id: byName('Manager').id })).status === 400);

// ---------- A custom role ----------
r = await owner('POST', '/roles', { name: `Stock ${run}`, permissions: ['inventory.edit', 'inventory.stock', 'made.up'] });
check('an unknown permission is refused', r.status === 400, r.body);
r = await owner('POST', '/roles', { name: 'cashier', permissions: [] });
check('a second role with the same name (any case) is refused', r.status === 400, r.body);
r = await owner('POST', '/roles', { name: `  Stock   ${run} `, permissions: ['inventory.stock', 'inventory.edit'] });
const stock = r.body;
check('an Owner makes a role', r.status === 201 && stock.name === `Stock ${run}` && stock.permissions.join() === 'inventory.edit,inventory.stock', r.body);

r = await owner('POST', '/auth/register', { username: `clerk${run}`, password: PASSWORD, full_name: 'Stock Clerk', role_id: stock.id });
check('a login is made with that role', r.status === 201 && r.body.role_id === stock.id && r.body.role_name === stock.name && r.body.role === 'employee', r.body);
const clerkId = r.body.id;
const users = (await owner('GET', '/users')).body;
check('the logins list shows each role', users.some((u) => u.id === clerkId && u.role_name === stock.name), users);
const clerk = as((await loginFull(`clerk${run}`)).token);

r = await clerk('POST', '/products', { name: `Case ${run}`, price: 9.99, stock_quantity: 5 });
check('the role allows what it lists (add a product)', r.status === 201, r.body);
const productId = r.body.id ?? r.body.product?.id;
check('… and nothing else (no checkout)', (await clerk('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: productId, quantity: 1 }] })).status === 403);
check('… (no repairs)', (await clerk('POST', '/repairs', {})).status === 403);
check('… (no logins)', (await clerk('GET', '/users')).status === 403);

// Changes apply on the next request, without logging in again
await owner('PUT', `/roles/${stock.id}`, { permissions: ['inventory.stock', 'sales.checkout'] });
r = await clerk('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: productId, quantity: 1 }] });
check('a permission added to the role works at once', r.status === 201, r.body);
check('a permission taken away stops at once', (await clerk('POST', '/products', { name: 'x', price: 1 })).status === 403);

// Costs follow "See costs"
r = await clerk('GET', `/products/${productId}`);
check('without "See costs" the cost isn\'t sent', r.status === 200 && r.body.cost === undefined, r.body);
await owner('PUT', `/roles/${stock.id}`, { permissions: ['inventory.stock', 'money.costs'] });
r = await clerk('GET', `/products/${productId}`);
check('with "See costs" it is', r.status === 200 && r.body.cost !== undefined, r.body);
check('… and that login can set a cost PIN', (await clerk('PUT', '/auth/me/cost-pin', { pin: '2468', current_password: PASSWORD })).status === 200);
await clerk('DELETE', '/auth/me/cost-pin', { current_password: PASSWORD });

// ---------- Safeguards ----------
check('the Owner role can\'t be changed', (await owner('PUT', `/roles/${byName('Owner').id}`, { permissions: [] })).status === 400);
check('… or renamed', (await owner('PUT', `/roles/${byName('Owner').id}`, { name: 'Boss' })).status === 400);
check('… or deleted', (await owner('DELETE', `/roles/${byName('Owner').id}`)).status === 400);
r = await owner('DELETE', `/roles/${stock.id}`);
check('a role with logins can\'t be deleted without saying where they go', r.status === 400, r.body);
check('… not to itself', (await owner('DELETE', `/roles/${stock.id}?move_to=${stock.id}`)).status === 400);
check('… not to another store\'s role', (await owner('DELETE', `/roles/${stock.id}?move_to=${qfRoles[1].id}`)).status === 400);

// Someone who manages logins but isn't an Owner
r = await owner('POST', '/roles', { name: `Hiring ${run}`, permissions: ['store.logins', 'sales.checkout'] });
const hiring = r.body;
await owner('POST', '/auth/register', { username: `hr${run}`, password: PASSWORD, role_id: hiring.id });
const hr = as((await loginFull(`hr${run}`)).token);
const hrId = (await owner('GET', '/users')).body.find((u) => u.username === `hr${run}`).id;
const ownerId = users.find((u) => u.username === 'atarlineAdmin').id;
check('logins and roles, not an Owner: can see the logins', (await hr('GET', '/users')).status === 200);
check('… can\'t change their own role', (await hr('PUT', `/users/${hrId}`, { role_id: byName('Cashier').id })).status === 400);
check('… can\'t make anyone an Owner', (await hr('PUT', `/users/${clerkId}`, { role_id: byName('Owner').id })).status === 403);
check('… or with the older role: admin', (await hr('PUT', `/users/${clerkId}`, { role: 'admin' })).status === 403);
check('… can\'t add an Owner login', (await hr('POST', '/auth/register', { username: `boss${run}`, password: PASSWORD, role_id: byName('Owner').id })).status === 403);
check('… can\'t give a role that can do more than theirs', (await hr('PUT', `/users/${clerkId}`, { role_id: byName('Manager').id })).status === 403);
check('… can\'t reset an Owner\'s password', (await hr('POST', `/users/${ownerId}/password`, { password: 'Taken12345' })).status === 403);
check('… can\'t turn an Owner off', (await hr('POST', `/users/${ownerId}/disable`)).status === 403);
check('… can\'t make a role that can do more than theirs', (await hr('POST', '/roles', { name: `Big ${run}`, permissions: ['sales.refund'] })).status === 403);
check('… can\'t widen their own role', (await hr('PUT', `/roles/${hiring.id}`, { permissions: ['store.logins', 'sales.checkout', 'money.costs'] })).status === 403);
check('… can\'t change a role above theirs', (await hr('PUT', `/roles/${byName('Manager').id}`, { permissions: [] })).status === 403);
check('… can\'t take "Logins and roles" from their own role',
  (await hr('PUT', `/roles/${hiring.id}`, { permissions: ['sales.checkout'] })).status === 400);
r = await hr('POST', '/roles', { name: `Greeter ${run}`, permissions: ['sales.checkout'] });
check('… can make a role within what they have', r.status === 201, r.body);
check('… and give it out', (await hr('POST', '/auth/register', { username: `greet${run}`, password: PASSWORD, role_id: r.body.id })).status === 201);
const greeter = r.body;

// Delete with move: the clerk moves to the greeter role
r = await owner('DELETE', `/roles/${stock.id}?move_to=${greeter.id}`);
check('deleting a role moves its logins', r.status === 200 && r.body.moved === 1, r.body);
check('… they now have the new role', (await owner('GET', '/users')).body.find((u) => u.id === clerkId).role_id === greeter.id);
check('… and its permissions', (await clerk('GET', `/products/${productId}`)).body.cost === undefined);

// Nobody changes their own role (the last-Owner rule is in passwords.api.mjs)
check('an Owner can\'t change their own role', (await owner('PUT', `/users/${ownerId}`, { role_id: byName('Manager').id })).status === 400);

// Clean up what other tests count on
await owner('POST', `/users/${clerkId}/disable`);
await owner('POST', `/users/${hrId}/disable`);
await owner('POST', `/users/${(await owner('GET', '/users')).body.find((u) => u.username === `greet${run}`).id}/disable`);

console.log(failures ? `\n${failures} FAILED` : '\nAll custom role checks passed');
process.exit(failures ? 1 : 0);
