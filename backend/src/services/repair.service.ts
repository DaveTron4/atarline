import type { PoolClient } from 'pg';
import { HttpError, isPositiveInt } from '../utils/httpError.js';
import { toCents, fromCents, formatMoney, parseAmountCents } from '../utils/money.js';
import { encryptField, decryptField } from '../utils/crypto.js';
import { optionalText, requiredText, optionalDate, amountOrThrow } from '../utils/validate.js';
import { checkLimit } from '../middleware/featureGate.middleware.js';
import { assertPaymentMethod, insertSale, recordSale } from './sale.service.js';

// ==========================================
// Repair tickets
// ==========================================
// The life of a repair:
//   Intake → In Progress ⇄ Waiting for Parts → Done ("ready for pickup") → Picked Up
//   Cancelled can happen any time before pickup.
// Payments (deposit at intake, payments later, final payment at pickup) go through recordSale,
// so they appear in the sales history like any other money taken at the counter.
// All functions run inside the caller's transaction.

export const STATUSES = ['Intake', 'In Progress', 'Waiting for Parts', 'Done', 'Picked Up', 'Cancelled'] as const;
export type RepairStatus = (typeof STATUSES)[number];
const ACTIVE_STATUSES: RepairStatus[] = ['Intake', 'In Progress', 'Waiting for Parts', 'Done'];

export type Actor = { tenantId: string; userId: number };

const logEvent = async (
  db: PoolClient,
  actor: Actor,
  ticketId: number,
  eventType: string,
  extra: { from?: string | null; to?: string | null; note?: string | null } = {}
) => {
  await db.query(
    `INSERT INTO repair_ticket_events (tenant_id, ticket_id, user_id, event_type, from_status, to_status, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7)`,
    [actor.tenantId, ticketId, actor.userId, eventType, extra.from ?? null, extra.to ?? null, extra.note ?? null]
  );
};

// Locks the ticket row for the rest of the transaction
const lockTicket = async (db: PoolClient, tenantId: string, ticketId: unknown) => {
  if (!isPositiveInt(Number(ticketId))) throw new HttpError(404, 'Repair ticket not found');
  const res = await db.query('SELECT * FROM repair_tickets WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [
    Number(ticketId),
    tenantId,
  ]);
  if (res.rows.length === 0) throw new HttpError(404, 'Repair ticket not found');
  return res.rows[0];
};

const assertTechnician = async (db: PoolClient, tenantId: string, technicianId: unknown): Promise<number | null> => {
  if (technicianId === undefined || technicianId === null || technicianId === '') return null;
  if (!isPositiveInt(Number(technicianId))) throw new HttpError(400, 'Invalid technician');
  const res = await db.query('SELECT id FROM users WHERE id = $1 AND tenant_id = $2', [Number(technicianId), tenantId]);
  if (res.rows.length === 0) throw new HttpError(404, 'Technician not found');
  return Number(technicianId);
};

// ==========================================
// Intake
// ==========================================
// Body:
//   client_id  OR  client: { full_name, phone_number?, email? }          (new walk-in customer)
//   device_id  OR  device: { model, manufacturer?, device_type?, imei_serial?, color?, device_passcode? }
//   issue_description, condition_notes?, internal_notes?
//   quoted_price?  (the all-in price given to the customer; becomes the amount to pay)
//   promised_at?, technician_id?
//   deposit?: { amount, payment_method }
export const createTicket = async (db: PoolClient, actor: Actor, body: any) => {
  const { tenantId } = actor;

  // ---- Customer ----
  let clientId: number;
  if (body.client_id !== undefined && body.client_id !== null) {
    clientId = Number(body.client_id);
    const res = await db.query('SELECT id FROM clients WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);
    if (!isPositiveInt(clientId) || res.rows.length === 0) throw new HttpError(404, 'Client not found');
  } else if (body.client && typeof body.client === 'object') {
    const limitError = await checkLimit(tenantId, 'maxClients');
    if (limitError) throw new HttpError(403, limitError.message);
    const res = await db.query(
      `INSERT INTO clients (tenant_id, full_name, phone_number, email, last_visit, email_opt_in, email_opt_in_at, consent_source)
       VALUES ($1, $2, $3, $4, NOW(), $5, CASE WHEN $5 THEN NOW() END, CASE WHEN $5 THEN 'store' END) RETURNING id`,
      [
        tenantId,
        requiredText(body.client.full_name, 'Customer name', 100),
        optionalText(body.client.phone_number, 'Phone number', 20),
        optionalText(body.client.email, 'Email', 100),
        body.client.email_opt_in === true,
      ]
    );
    clientId = res.rows[0].id;
  } else {
    throw new HttpError(400, 'Choose a customer or enter a new one');
  }

  // ---- Device ----
  let deviceId: number;
  if (body.device_id !== undefined && body.device_id !== null) {
    deviceId = Number(body.device_id);
    const res = await db.query('SELECT id FROM client_devices WHERE id = $1 AND client_id = $2 AND tenant_id = $3', [
      deviceId,
      clientId,
      tenantId,
    ]);
    if (!isPositiveInt(deviceId) || res.rows.length === 0) throw new HttpError(404, 'Device not found for this customer');
  } else if (body.device && typeof body.device === 'object') {
    const d = body.device;
    const res = await db.query(
      `INSERT INTO client_devices (tenant_id, client_id, device_type, manufacturer, model, imei_serial, color, device_passcode)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8) RETURNING id`,
      [
        tenantId,
        clientId,
        optionalText(d.device_type, 'Device type', 50),
        optionalText(d.manufacturer, 'Manufacturer', 50),
        requiredText(d.model, 'Device model', 100),
        optionalText(d.imei_serial, 'IMEI / serial', 100),
        optionalText(d.color, 'Color', 50),
        encryptField(optionalText(d.device_passcode, 'Passcode', 100)),
      ]
    );
    deviceId = res.rows[0].id;
  } else {
    throw new HttpError(400, 'Choose a device or enter a new one');
  }

  // ---- Ticket ----
  const issue = requiredText(body.issue_description, 'Problem description', 2000);
  const quotedCents = amountOrThrow(body.quoted_price ?? body.charge_amount ?? body.estimated_cost ?? 0, 'Quoted price');
  const technicianId = await assertTechnician(db, tenantId, body.technician_id);

  // Ticket numbers count up per store. The UPDATE locks the store's settings row,
  // so two intakes at the same moment can't get the same number.
  const numberRes = await db.query(
    `UPDATE store_settings SET next_repair_ticket_number = next_repair_ticket_number + 1
     WHERE tenant_id = $1 RETURNING next_repair_ticket_number - 1 AS ticket_number`,
    [tenantId]
  );
  if (numberRes.rows.length === 0) throw new Error(`Store settings missing for tenant ${tenantId}`);
  const ticketNumber = numberRes.rows[0].ticket_number;

  const ticketRes = await db.query(
    `INSERT INTO repair_tickets
       (tenant_id, ticket_number, client_id, device_id, issue_description, condition_notes, internal_notes,
        status, estimated_cost, charge_amount, promised_at, technician_id, created_by)
     VALUES ($1, $2, $3, $4, $5, $6, $7, 'Intake', $8, $8, $9, $10, $11)
     RETURNING id`,
    [
      tenantId,
      ticketNumber,
      clientId,
      deviceId,
      issue,
      optionalText(body.condition_notes, 'Condition notes', 2000),
      optionalText(body.internal_notes, 'Internal notes', 2000),
      fromCents(quotedCents),
      optionalDate(body.promised_at, 'Promised date'),
      technicianId,
      actor.userId,
    ]
  );
  const ticketId: number = ticketRes.rows[0].id;
  await logEvent(db, actor, ticketId, 'created', { to: 'Intake' });
  await db.query('UPDATE clients SET last_visit = NOW() WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);

  // ---- Deposit ----
  let sale = null;
  if (body.deposit && body.deposit.amount !== undefined && body.deposit.amount !== null && body.deposit.amount !== '') {
    const depositCents = amountOrThrow(body.deposit.amount, 'Deposit');
    if (depositCents > 0) {
      sale = await recordSale(db, {
        tenantId,
        userId: actor.userId,
        clientId,
        paymentMethod: body.deposit.payment_method,
        items: [{ repair_ticket_id: ticketId, amount: fromCents(depositCents) }],
      });
    }
  }

  return { ticketId, sale };
};

// ==========================================
// Editing details
// ==========================================
// Only the fields sent are changed. Status, payments and parts have their own actions.
export const updateTicket = async (db: PoolClient, actor: Actor, ticketId: unknown, body: any) => {
  const ticket = await lockTicket(db, actor.tenantId, ticketId);
  if (ticket.status === 'Picked Up') throw new HttpError(400, 'This repair has been picked up and can no longer be edited');

  const sets: string[] = [];
  const values: unknown[] = [];
  const set = (column: string, value: unknown) => {
    values.push(value);
    sets.push(`${column} = $${values.length}`);
  };

  if (body.issue_description !== undefined) set('issue_description', requiredText(body.issue_description, 'Problem description', 2000));
  if (body.condition_notes !== undefined) set('condition_notes', optionalText(body.condition_notes, 'Condition notes', 2000));
  if (body.internal_notes !== undefined) set('internal_notes', optionalText(body.internal_notes, 'Internal notes', 2000));
  if (body.promised_at !== undefined) set('promised_at', optionalDate(body.promised_at, 'Promised date'));
  if (body.technician_id !== undefined) set('technician_id', await assertTechnician(db, actor.tenantId, body.technician_id));
  if (body.estimated_cost !== undefined) set('estimated_cost', fromCents(amountOrThrow(body.estimated_cost, 'Estimate')));

  // The price to pay can change (e.g. an extra problem found), but never below what's already paid
  const priceInput = body.quoted_price ?? body.charge_amount;
  if (priceInput !== undefined) {
    const cents = amountOrThrow(priceInput, 'Price');
    if (cents < toCents(ticket.amount_paid)) {
      throw new HttpError(400, `The price can't be less than the ${formatMoney(toCents(ticket.amount_paid))} already paid`);
    }
    set('charge_amount', fromCents(cents));
    if (cents !== toCents(ticket.charge_amount)) {
      await logEvent(db, actor, ticket.id, 'updated', {
        note: `Price changed from ${formatMoney(toCents(ticket.charge_amount))} to ${formatMoney(cents)}`,
      });
    }
  }

  if (body.device_id !== undefined) {
    const res = await db.query('SELECT id FROM client_devices WHERE id = $1 AND client_id = $2 AND tenant_id = $3', [
      Number(body.device_id),
      ticket.client_id,
      actor.tenantId,
    ]);
    if (res.rows.length === 0) throw new HttpError(404, 'Device not found for this customer');
    set('device_id', Number(body.device_id));
  }

  if (sets.length === 0) return;
  values.push(ticket.id, actor.tenantId);
  await db.query(
    `UPDATE repair_tickets SET ${sets.join(', ')}, updated_at = NOW()
     WHERE id = $${values.length - 1} AND tenant_id = $${values.length}`,
    values
  );
};

// ==========================================
// Status
// ==========================================
export const changeStatus = async (db: PoolClient, actor: Actor, ticketId: unknown, status: unknown, note?: unknown) => {
  if (typeof status !== 'string' || !(STATUSES as readonly string[]).includes(status)) {
    throw new HttpError(400, `Status must be one of: ${STATUSES.join(', ')}`);
  }
  if (status === 'Picked Up') throw new HttpError(400, 'Use "Mark picked up" so the final payment is handled');

  const ticket = await lockTicket(db, actor.tenantId, ticketId);
  if (ticket.status === 'Picked Up') throw new HttpError(400, 'This repair has already been picked up');
  if (ticket.status === status) return;
  if (status === 'Cancelled' && toCents(ticket.amount_paid) > 0) {
    throw new HttpError(
      400,
      `${formatMoney(toCents(ticket.amount_paid))} has been paid on this ticket. Refund it before cancelling.`
    );
  }

  // completed_at = when it became ready for pickup; cleared if it goes back to being worked on
  const completedSql =
    status === 'Done' ? 'NOW()' : status === 'Cancelled' ? 'completed_at' : 'NULL';
  await db.query(
    `UPDATE repair_tickets SET status = $1, completed_at = ${completedSql}, updated_at = NOW()
     WHERE id = $2 AND tenant_id = $3`,
    [status, ticket.id, actor.tenantId]
  );
  await logEvent(db, actor, ticket.id, 'status', {
    from: ticket.status,
    to: status,
    note: optionalText(note, 'Note', 500),
  });
};

// ==========================================
// Parts
// ==========================================
// Using a part takes it out of inventory and records what it cost the store.
export const addPart = async (db: PoolClient, actor: Actor, ticketId: unknown, body: any) => {
  const ticket = await lockTicket(db, actor.tenantId, ticketId);
  if (!ACTIVE_STATUSES.includes(ticket.status)) throw new HttpError(400, `Parts can't be added to a ${ticket.status.toLowerCase()} ticket`);

  const quantity = body.quantity === undefined ? 1 : Number(body.quantity);
  if (!isPositiveInt(quantity)) throw new HttpError(400, 'Quantity must be a whole number greater than 0');
  if (!isPositiveInt(Number(body.product_id))) throw new HttpError(400, 'Choose a part from inventory');

  const productRes = await db.query(
    'SELECT id, name, cost, stock_quantity, track_imei, is_active FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
    [Number(body.product_id), actor.tenantId]
  );
  const product = productRes.rows[0];
  if (!product) throw new HttpError(404, 'Part not found in inventory');
  if (!product.is_active) throw new HttpError(400, `"${product.name}" is archived`);
  // Phones tracked by IMEI are counted by their units, so they can't be used up as a part
  if (product.track_imei) throw new HttpError(400, `"${product.name}" is tracked by IMEI and can't be used as a part`);
  if (product.stock_quantity < quantity) {
    throw new HttpError(409, `Not enough stock for "${product.name}" (${product.stock_quantity} left)`);
  }

  await db.query('UPDATE products SET stock_quantity = stock_quantity - $1 WHERE id = $2 AND tenant_id = $3', [
    quantity,
    product.id,
    actor.tenantId,
  ]);
  await db.query(
    `INSERT INTO repair_ticket_parts (tenant_id, ticket_id, product_id, quantity, unit_cost, added_by)
     VALUES ($1, $2, $3, $4, $5, $6)`,
    [actor.tenantId, ticket.id, product.id, quantity, product.cost ?? 0, actor.userId]
  );
  await refreshPartsCost(db, actor.tenantId, ticket.id);
  await logEvent(db, actor, ticket.id, 'part_added', { note: `${quantity} × ${product.name}` });
};

// Removing a part (e.g. it wasn't needed) puts it back in stock.
export const removePart = async (db: PoolClient, actor: Actor, ticketId: unknown, partId: unknown) => {
  const ticket = await lockTicket(db, actor.tenantId, ticketId);
  if (ticket.status === 'Picked Up') throw new HttpError(400, 'This repair has been picked up; its parts can no longer change');

  const partRes = await db.query(
    `DELETE FROM repair_ticket_parts
     WHERE id = $1 AND ticket_id = $2 AND tenant_id = $3
     RETURNING product_id, quantity`,
    [Number(partId), ticket.id, actor.tenantId]
  );
  const part = partRes.rows[0];
  if (!part) throw new HttpError(404, 'Part not found on this ticket');

  const productRes = await db.query(
    'UPDATE products SET stock_quantity = stock_quantity + $1 WHERE id = $2 AND tenant_id = $3 RETURNING name',
    [part.quantity, part.product_id, actor.tenantId]
  );
  await refreshPartsCost(db, actor.tenantId, ticket.id);
  await logEvent(db, actor, ticket.id, 'part_removed', {
    note: `${part.quantity} × ${productRes.rows[0]?.name ?? 'part'} returned to stock`,
  });
};

const refreshPartsCost = async (db: PoolClient, tenantId: string, ticketId: number) => {
  await db.query(
    `UPDATE repair_tickets SET parts_cost = COALESCE((
        SELECT SUM(quantity * unit_cost) FROM repair_ticket_parts WHERE ticket_id = $1 AND tenant_id = $2
     ), 0), updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2`,
    [ticketId, tenantId]
  );
};

// ==========================================
// Payments
// ==========================================
export const takePayment = async (db: PoolClient, actor: Actor, ticketId: unknown, body: any) => {
  const ticket = await lockTicket(db, actor.tenantId, ticketId);
  const cents = amountOrThrow(body.amount, 'Amount');
  if (cents === 0) throw new HttpError(400, 'Amount must be greater than 0');
  return recordSale(db, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    clientId: ticket.client_id,
    paymentMethod: body.payment_method,
    items: [{ repair_ticket_id: ticket.id, amount: fromCents(cents) }],
  });
};

// Gives money back to the customer (e.g. a deposit when the repair is cancelled).
// Recorded as a negative sale, so it comes out of the day's totals for that payment method.
export const refundPayment = async (db: PoolClient, actor: Actor, ticketId: unknown, body: any) => {
  const ticket = await lockTicket(db, actor.tenantId, ticketId);
  if (ticket.status === 'Picked Up') throw new HttpError(400, 'This repair was picked up: refund it from its sale receipt (Checkout → Sales)');

  const cents = amountOrThrow(body.amount, 'Refund amount');
  if (cents === 0) throw new HttpError(400, 'Refund amount must be greater than 0');
  const paidCents = toCents(ticket.amount_paid);
  if (cents > paidCents) throw new HttpError(400, `Only ${formatMoney(paidCents)} has been paid on this ticket`);
  const paymentMethod = await assertPaymentMethod(db, actor.tenantId, body.payment_method);

  await db.query('UPDATE repair_tickets SET amount_paid = amount_paid - $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3', [
    fromCents(cents),
    ticket.id,
    actor.tenantId,
  ]);

  await insertSale(db, {
    tenantId: actor.tenantId,
    userId: actor.userId,
    clientId: ticket.client_id,
    paymentMethod,
    note: optionalText(body.reason, 'Reason', 300),
    lines: [{
      product_id: null,
      product_unit_id: null,
      repair_ticket_id: ticket.id,
      description: `Refund: repair ticket #${ticket.ticket_number}`,
      quantity: 1,
      unit_price_cents: -cents,
      list_price_cents: null,
      tax_cents: 0,
    }],
  });
  await logEvent(db, actor, ticket.id, 'refund', {
    note: `Refunded ${formatMoney(cents)} (${paymentMethod})${body.reason ? `: ${optionalText(body.reason, 'Reason', 300)}` : ''}`,
  });
};

// ==========================================
// Pickup
// ==========================================
// Optionally takes the final payment, then marks the ticket picked up.
// If money is still owed, the store must confirm it's letting the customer pay later (allow_balance).
export const pickUp = async (db: PoolClient, actor: Actor, ticketId: unknown, body: any) => {
  let ticket = await lockTicket(db, actor.tenantId, ticketId);
  if (ticket.status === 'Picked Up') throw new HttpError(400, 'This repair has already been picked up');
  if (ticket.status === 'Cancelled') throw new HttpError(400, 'This repair was cancelled');

  let sale = null;
  if (body.payment && body.payment.amount !== undefined && body.payment.amount !== null && body.payment.amount !== '') {
    const cents = amountOrThrow(body.payment.amount, 'Payment');
    if (cents > 0) {
      sale = await recordSale(db, {
        tenantId: actor.tenantId,
        userId: actor.userId,
        clientId: ticket.client_id,
        paymentMethod: body.payment.payment_method,
        items: [{ repair_ticket_id: ticket.id, amount: fromCents(cents) }],
      });
      ticket = await lockTicket(db, actor.tenantId, ticket.id);
    }
  }

  const balanceCents = toCents(ticket.charge_amount) - toCents(ticket.amount_paid);
  if (balanceCents > 0 && body.allow_balance !== true) {
    throw new HttpError(409, `${formatMoney(balanceCents)} is still owed on this repair`);
  }

  await db.query(
    `UPDATE repair_tickets
     SET status = 'Picked Up', picked_up_at = NOW(), completed_at = COALESCE(completed_at, NOW()), updated_at = NOW()
     WHERE id = $1 AND tenant_id = $2`,
    [ticket.id, actor.tenantId]
  );
  await logEvent(db, actor, ticket.id, 'status', {
    from: ticket.status,
    to: 'Picked Up',
    note: balanceCents > 0 ? `Picked up with ${formatMoney(balanceCents)} still owed` : null,
  });
  await db.query('UPDATE clients SET last_visit = NOW() WHERE id = $1 AND tenant_id = $2', [ticket.client_id, actor.tenantId]);

  return { sale };
};

// ==========================================
// Reading
// ==========================================
const LIST_COLUMNS = `
  rt.id, rt.ticket_number, rt.status, rt.issue_description, rt.client_id, rt.device_id,
  rt.estimated_cost, rt.charge_amount, rt.amount_paid, (rt.charge_amount - rt.amount_paid) AS balance,
  rt.parts_cost, rt.promised_at, rt.created_at, rt.completed_at, rt.picked_up_at, rt.technician_id,
  c.full_name AS client_name, c.phone_number AS client_phone,
  NULLIF(TRIM(CONCAT_WS(' ', d.manufacturer, d.model)), '') AS device_label,
  d.imei_serial AS device_imei,
  COALESCE(tech.full_name, tech.username) AS technician_name`;

const LIST_JOINS = `
  FROM repair_tickets rt
  JOIN clients c ON c.id = rt.client_id AND c.tenant_id = rt.tenant_id
  LEFT JOIN client_devices d ON d.id = rt.device_id AND d.tenant_id = rt.tenant_id
  LEFT JOIN users tech ON tech.id = rt.technician_id AND tech.tenant_id = rt.tenant_id`;

// Filters: status=Intake,Done   active=true   client_id=5   q=search text or ticket number
export const listTickets = async (db: PoolClient, tenantId: string, query: any) => {
  const where = ['rt.tenant_id = $1'];
  const values: unknown[] = [tenantId];

  if (typeof query.status === 'string' && query.status) {
    const statuses = query.status.split(',').filter((s: string) => (STATUSES as readonly string[]).includes(s));
    values.push(statuses);
    where.push(`rt.status = ANY($${values.length})`);
  }
  if (query.active === 'true') {
    values.push(ACTIVE_STATUSES);
    where.push(`rt.status = ANY($${values.length})`);
  }
  if (query.client_id) {
    const clientId = Number(query.client_id);
    if (!Number.isInteger(clientId) || clientId <= 0 || clientId > 2_147_483_647) throw new HttpError(400, 'Client ID is not valid');
    values.push(clientId);
    where.push(`rt.client_id = $${values.length}`);
  }
  if (typeof query.q === 'string' && query.q.trim()) {
    const q = query.q.trim();
    values.push(`%${q}%`);
    const like = `$${values.length}`;
    const conditions = [
      `c.full_name ILIKE ${like}`,
      `c.phone_number ILIKE ${like}`,
      `d.model ILIKE ${like}`,
      `d.imei_serial ILIKE ${like}`,
      `rt.issue_description ILIKE ${like}`,
    ];
    // Phone numbers are typed many ways (404-555-1234, (404) 555 1234): also compare digits only
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 3) {
      values.push(`%${digits}%`);
      conditions.push(`regexp_replace(COALESCE(c.phone_number, ''), '\\D', '', 'g') LIKE $${values.length}`);
    }
    // A short number may be a ticket number (long ones are phone numbers or IMEIs)
    if (/^#?\d{1,9}$/.test(q)) {
      values.push(Number(q.replace('#', '')));
      conditions.push(`rt.ticket_number = $${values.length}`);
    }
    where.push(`(${conditions.join(' OR ')})`);
  }

  const res = await db.query(
    `SELECT ${LIST_COLUMNS} ${LIST_JOINS} WHERE ${where.join(' AND ')}
     ORDER BY rt.created_at DESC LIMIT 500`,
    values
  );
  return res.rows;
};

export const getTicket = async (db: PoolClient, tenantId: string, ticketId: unknown) => {
  if (!isPositiveInt(Number(ticketId))) throw new HttpError(404, 'Repair ticket not found');
  const id = Number(ticketId);

  const ticketRes = await db.query(
    `SELECT ${LIST_COLUMNS},
            rt.condition_notes, rt.internal_notes, rt.updated_at,
            c.email AS client_email, c.email_opt_in AS client_email_opt_in,
            d.device_type, d.manufacturer, d.model, d.color AS device_color, d.device_passcode,
            COALESCE(creator.full_name, creator.username) AS created_by_name
     ${LIST_JOINS}
     LEFT JOIN users creator ON creator.id = rt.created_by AND creator.tenant_id = rt.tenant_id
     WHERE rt.id = $1 AND rt.tenant_id = $2`,
    [id, tenantId]
  );
  const ticket = ticketRes.rows[0];
  if (!ticket) throw new HttpError(404, 'Repair ticket not found');
  ticket.device_passcode = decryptField(ticket.device_passcode);

  const [parts, payments, events] = await Promise.all([
    db.query(
      `SELECT p.id, p.product_id, p.quantity, p.unit_cost, p.created_at, pr.name AS product_name, pr.barcode
       FROM repair_ticket_parts p
       JOIN products pr ON pr.id = p.product_id AND pr.tenant_id = p.tenant_id
       WHERE p.ticket_id = $1 AND p.tenant_id = $2 ORDER BY p.id`,
      [id, tenantId]
    ),
    db.query(
      `SELECT s.id AS sale_id, s.created_at, s.payment_method, si.price_at_sale AS amount,
              COALESCE(u.full_name, u.username) AS employee
       FROM sale_items si
       JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
       LEFT JOIN users u ON u.id = s.user_id
       WHERE si.repair_ticket_id = $1 AND si.tenant_id = $2 ORDER BY s.created_at, s.id`,
      [id, tenantId]
    ),
    db.query(
      `SELECT e.id, e.event_type, e.from_status, e.to_status, e.note, e.created_at,
              COALESCE(u.full_name, u.username) AS user_name
       FROM repair_ticket_events e
       LEFT JOIN users u ON u.id = e.user_id
       WHERE e.ticket_id = $1 AND e.tenant_id = $2 ORDER BY e.created_at, e.id`,
      [id, tenantId]
    ),
  ]);

  return { ...ticket, parts: parts.rows, payments: payments.rows, events: events.rows };
};
