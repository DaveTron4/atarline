// Exercises inventory (phones by IMEI) and checkout end to end against a running server with seed data.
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

const emp = call(await login('atarlineEmployee', 'atarline'));
const admin = call(await login('atarlineAdmin', 'atarline'));
const qf = call(await login('qfAdmin', 'quickfix'));

const products = async () => Object.fromEntries((await emp('GET', '/products')).body.map((p) => [p.barcode, p]));
let byCode = await products();
const galaxy = byCode['887276123456'];
const wallet = byCode['GEN-WAL-S24'];
check('phones sold by IMEI count their units', galaxy?.track_imei && galaxy.stock_quantity === 3, galaxy);

// --- Scanning
let r = await emp('GET', '/products/lookup?code=3512-345678-90124');
check('scan an IMEI in stock finds that exact phone', r.body.type === 'unit' && r.body.unit.imei === '351234567890124', r.body);
const unitA = r.body.unit;
r = await emp('GET', '/products/lookup?code=887276123456');
check('scan the box barcode of an IMEI product lists its phones', r.body.type === 'product_units' && r.body.units.length === 3, r.body);
const likeNew = r.body.units.find((u) => u.imei === '355555000011118');
check('a unit can have its own price', Number(likeNew.sale_price) === 149.99, likeNew);
r = await emp('GET', '/products/lookup?code=GEN-WAL-S24');
check('scan a counted product', r.body.type === 'product' && r.body.product.id === wallet.id, r.body);
r = await emp('GET', '/products/lookup?code=NOPE123');
check('unknown code', r.body.type === 'not_found', r.body);
r = await qf('GET', '/products/lookup?code=351234567890124');
check('another store cannot find this store\'s phones', r.body.type === 'not_found', r.body);

// --- Products
r = await emp('POST', '/products', { name: 'X', price: 1 });
check('only admins add products', r.status === 403, r.body);
r = await admin('POST', '/products', { name: 'Dup', barcode: 'GEN-WAL-S24', price: 5 });
check('barcodes are unique within a store', r.status === 409, r.body);
r = await qf('POST', '/products', { name: 'Their wallet', barcode: 'GEN-WAL-S24', price: 9, stock_quantity: 3 });
check('another store can use the same barcode', r.status === 201, r.body);
r = await admin('POST', '/products', { name: 'Moto G Play 2024', barcode: 'MOTO-GP24', category: 'Phone', price: 99.99, cost: 60, track_imei: true, stock_quantity: 50 });
check('IMEI product starts with no stock', r.status === 201 && r.body.stock_quantity === 0 && r.body.track_imei, r.body);
const moto = r.body;
r = await admin('POST', `/products/${moto.id}/units`, { imeis: ['359876543210991', '359876543210990'] });
check('a mistyped IMEI is refused and nothing is saved', r.status === 400 && /check digit/.test(r.body.error), r.body);
r = await admin('POST', `/products/${moto.id}/units`, { imeis: ['351234567890124'] });
check('an IMEI already in stock is refused', r.status === 409, r.body);
r = await admin('POST', `/products/${moto.id}/units`, { imeis: ['359876543210991', 'R58N12ABCDE'], condition: 'New', carrier_lock: 'Unlocked' });
check('receive phones by IMEI (and serials)', r.status === 201 && r.body.received === 2 && r.body.product.stock_quantity === 2, r.body);
r = await admin('POST', `/products/${moto.id}/stock`, { add: 5 });
check('IMEI stock is not adjusted by hand', r.status === 400, r.body);
r = await admin('POST', `/products/${wallet.id}/stock`, { add: 4 });
check('admin receives counted stock', r.status === 200 && r.body.stock_quantity === 14, r.body);
await admin('POST', `/products/${wallet.id}/stock`, { set_quantity: 10 });
r = await qf('GET', `/products/${moto.id}/units`);
check('another store cannot list these units', r.status === 404, r.body);

r = await emp('POST', '/repairs/1/parts', { product_id: galaxy.id, quantity: 1 });
check('a phone tracked by IMEI cannot be used as a repair part', r.status === 400, r.body);

// --- Checkout
const john = (await emp('GET', '/clients')).body.find((c) => c.full_name === 'John Doe');
const devicesBefore = (await emp('GET', `/devices/client/${john.id}`)).body;

r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: galaxy.id, quantity: 1 }] });
check('a phone sold by IMEI cannot be sold as a plain product', r.status === 400, r.body);
r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_unit_id: unitA.id }, { product_unit_id: unitA.id }] });
check('the same phone twice is refused', r.status === 400, r.body);
r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_unit_id: unitA.id }, { product_id: wallet.id, quantity: 999 }] });
check('a failed sale changes nothing', r.status === 409, r.body);
byCode = await products();
check('… the phone is still in stock', byCode['887276123456'].stock_quantity === 3, byCode['887276123456']);

r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: wallet.id, quantity: 1, price: 10 }] });
check('only admins change a price', r.status === 403, r.body);
r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: wallet.id, quantity: 1, price: 15 }] });
check('staff can send the listed price', r.status === 201, r.body);
await admin('POST', `/sales/${r.body.sale?.id}/refund`, { payment_method: 'Cash', reason: 'test', items: [{ sale_item_id: r.body.sale?.items[0].id, quantity: 1 }] });

r = await admin('POST', '/sales', {
  client_id: john.id, payment_method: 'Card',
  items: [
    { product_unit_id: unitA.id },
    { product_id: wallet.id, quantity: 2, price: 12 },
    { repair_ticket_id: 1, amount: 49 },
  ],
});
const sale = r.body.sale;
check('checkout: phone + discounted cases + repair payment', r.status === 201 && sale.receipt_number > 1, r.body);
check('tax only on taxable products, not the repair payment', Number(sale.subtotal) === 252.99 && Number(sale.tax_amount) === 16.32 && Number(sale.total_amount) === 269.31, sale);
const phoneLine = sale.items.find((i) => i.product_unit_id === unitA.id);
const caseLine = sale.items.find((i) => i.product_id === wallet.id);
const repairLine = sale.items.find((i) => i.repair_ticket_id === 1);
check('receipt shows the IMEI and the list price', phoneLine.imei === '351234567890124' && Number(caseLine.list_price) === 15, sale.items);

byCode = await products();
check('stock went down (phone and cases)', byCode['887276123456'].stock_quantity === 2 && byCode['GEN-WAL-S24'].stock_quantity === 8, byCode['GEN-WAL-S24']);
const devicesAfter = (await emp('GET', `/devices/client/${john.id}`)).body;
check('the phone was added to the customer\'s devices', devicesAfter.length === devicesBefore.length + 1 && devicesAfter.some((d) => d.imei_serial === '351234567890124'), devicesAfter);
let ticket = (await emp('GET', '/repairs/1')).body;
check('the repair payment went on the ticket', ticket.amount_paid === '49.00', ticket.amount_paid);
r = await emp('GET', '/products/lookup?code=351234567890124');
check('scanning a sold phone says where it was sold', r.body.type === 'sold_unit' && r.body.message.includes(`receipt #${sale.receipt_number}`), r.body);
r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_unit_id: unitA.id }] });
check('a sold phone cannot be sold again', r.status === 409, r.body);

// --- Sales history
r = await emp('GET', '/sales?q=351234567890124');
check('find a sale by IMEI', r.status === 200 && r.body.some((s) => s.id === sale.id), r.body);
r = await emp('GET', `/sales?q=%23${sale.receipt_number}`);
check('find a sale by receipt number', r.body.length === 1 && r.body[0].id === sale.id, r.body);
r = await qf('GET', `/sales/${sale.id}`);
check('another store cannot open this sale', r.status === 404, r.body);

// --- Refunds
r = await emp('POST', `/sales/${sale.id}/refund`, { payment_method: 'Card', reason: 'x', items: [{ sale_item_id: phoneLine.id }] });
check('only admins refund', r.status === 403, r.body);
r = await admin('POST', `/sales/${sale.id}/refund`, { payment_method: 'Card', items: [{ sale_item_id: phoneLine.id }] });
check('a refund needs a reason', r.status === 400, r.body);
r = await admin('POST', `/sales/${sale.id}/refund`, {
  payment_method: 'Card', reason: 'Changed mind',
  items: [{ sale_item_id: phoneLine.id }, { sale_item_id: caseLine.id, quantity: 1 }],
});
const refund = r.body;
check('refund the phone and one case, with their tax', r.status === 201 && Number(refund.total_amount) === -207.35 && refund.refund_of_receipt_number === sale.receipt_number, refund);
byCode = await products();
check('the phone and the case went back in stock', byCode['887276123456'].stock_quantity === 3 && byCode['GEN-WAL-S24'].stock_quantity === 9, byCode['887276123456']);
r = await emp('GET', '/products/lookup?code=351234567890124');
check('the returned phone can be sold again', r.body.type === 'unit', r.body);
r = await admin('POST', `/sales/${sale.id}/refund`, { payment_method: 'Card', reason: 'again', items: [{ sale_item_id: phoneLine.id }] });
check('a line cannot be refunded twice', r.status === 400, r.body);
r = await admin('POST', `/sales/${sale.id}/refund`, { payment_method: 'Card', reason: 'too many', items: [{ sale_item_id: caseLine.id, quantity: 2 }] });
check('cannot refund more than is left on a line', r.status === 400, r.body);
r = await admin('POST', `/sales/${sale.id}/refund`, { payment_method: 'Cash', reason: 'Paid twice', items: [{ sale_item_id: repairLine.id }] });
ticket = (await emp('GET', '/repairs/1')).body;
check('refunding a repair payment takes it off the ticket', r.status === 201 && ticket.amount_paid === '0.00', ticket.amount_paid);
r = await admin('POST', `/sales/${refund.id}/refund`, { payment_method: 'Card', reason: 'x', items: [{ sale_item_id: refund.items[0].id }] });
check('a refund cannot be refunded', r.status === 400, r.body);
r = await emp('GET', `/sales/${sale.id}`);
check('the sale lists its refunds', r.body.refunds.length === 2, r.body.refunds);

// --- Removing a unit, tax setting
const units = (await emp('GET', `/products/${moto.id}/units?status=in_stock`)).body;
r = await admin('POST', `/products/units/${units[0].id}/remove`, { reason: 'Damaged in store' });
byCode = await products();
check('admin removes a damaged phone from stock', r.status === 200 && byCode['MOTO-GP24'].stock_quantity === 1, r.body);

r = await admin('PUT', '/settings', { tax_rate: 0.5 });
check('tax rate must be sensible', r.status === 400, r.body);
r = await admin('PUT', '/settings', { tax_rate: 0.07 });
check('admin changes the tax rate', r.status === 200 && Number(r.body.store.tax_rate) === 0.07, r.body.store);
r = await emp('POST', '/sales', { payment_method: 'Cash', items: [{ product_id: wallet.id, quantity: 1 }] });
check('new sales use the new rate', Number(r.body.sale.tax_amount) === 1.05, r.body.sale);
await admin('PUT', '/settings', { tax_rate: 0.08 });

r = await admin('DELETE', `/products/${moto.id}`);
byCode = await products();
check('deleting archives (hidden from lists)', r.status === 200 && !byCode['MOTO-GP24'], r.body);

console.log(failures ? `\n${failures} FAILED` : '\nALL PASSED');
process.exitCode = failures ? 1 : 0;
