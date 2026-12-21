import type { PoolClient } from 'pg';
import { HttpError, isPositiveInt } from '../utils/httpError.js';
import { toCents, fromCents, formatMoney } from '../utils/money.js';
import { amountOrThrow, optionalDay, optionalId, optionalText, requiredText } from '../utils/validate.js';
import { refreshUnitStock } from './product.service.js';

// ==========================================
// Sales (the counter's cash register)
// ==========================================
// Every money movement at the counter goes through here, so it shows in the sales history and the
// end-of-day report: product sales, phones sold by IMEI, repair payments, and refunds (a refund is a sale
// with negative amounts, linked to the original). Carrier bill payments are separate (not store revenue).
//
// A line is priced from the database (a price can be changed for a discount; the list price is kept),
// taxed with the store's tax rate if the product is taxable, then its side effects run once the sale
// exists: stock goes down, the phone is marked sold, the repair's paid amount goes up.
// Everything runs inside the caller's transaction.

export type SaleItemInput =
  | { product_id: number; quantity: number; price?: number | string }
  | { product_unit_id: number; price?: number | string }
  | { repair_ticket_id: number; amount: number | string };

export type SaleInput = {
  tenantId: string;
  userId: number;
  clientId: number | null;
  paymentMethod: unknown;
  items: unknown[];
  note?: unknown;
  /** Admins can sell below (or above) the shelf price; staff sell at the listed price */
  canChangePrice?: boolean;
};

type Line = {
  product_id: number | null;
  product_unit_id: number | null;
  repair_ticket_id: number | null;
  description: string;
  quantity: number;
  unit_price_cents: number;
  list_price_cents: number | null;
  tax_cents: number;
  refund_of_item_id?: number | null;
  /** Runs after the sale and its line are saved */
  apply?: (saleId: number, itemId: number) => Promise<void>;
};

// The payment method must be one the store has set up in its settings
export const assertPaymentMethod = async (db: PoolClient, tenantId: string, method: unknown): Promise<string> => {
  const settingsRes = await db.query('SELECT payment_methods FROM store_settings WHERE tenant_id = $1', [tenantId]);
  const allowed: string[] = settingsRes.rows[0]?.payment_methods ?? ['Cash', 'Card'];
  if (typeof method !== 'string' || !allowed.includes(method)) {
    throw new HttpError(400, `Payment method must be one of: ${allowed.join(', ')}`);
  }
  return method;
};

const taxRate = async (db: PoolClient, tenantId: string): Promise<number> => {
  const res = await db.query('SELECT tax_rate FROM tenants WHERE id = $1', [tenantId]);
  return Number(res.rows[0]?.tax_rate ?? 0);
};

/** Tax on a line, rounded to the cent. */
export const lineTaxCents = (unitPriceCents: number, quantity: number, rate: number, taxable: boolean): number =>
  taxable ? Math.round(unitPriceCents * quantity * rate) : 0;

/** A price typed at the counter (a discount), or the list price. Changing it needs "Change prices at checkout". */
const salePrice = (override: unknown, listCents: number, canChangePrice: boolean): number => {
  if (override === undefined || override === null || override === '') return listCents;
  const cents = amountOrThrow(override, 'Price');
  if (cents !== listCents && !canChangePrice) throw new HttpError(403, 'Your role doesn\'t allow changing prices');
  return cents;
};

// ---------- line builders ----------

// A counted product (case, charger...): stock goes down.
const productLine = async (db: PoolClient, tenantId: string, rate: number, item: any, canChangePrice: boolean): Promise<Line> => {
  if (!isPositiveInt(item.product_id)) throw new HttpError(400, 'Each product line needs a valid product_id');
  const quantity = item.quantity ?? 1;
  if (!isPositiveInt(quantity) || quantity > 1000) throw new HttpError(400, 'Quantity must be a whole number greater than 0');

  // FOR UPDATE locks the row so two checkouts can't sell the same last item
  const res = await db.query(
    `SELECT id, name, price, stock_quantity, is_taxable, track_imei, is_active
     FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [item.product_id, tenantId]
  );
  const product = res.rows[0];
  if (!product) throw new HttpError(404, `Product ${item.product_id} not found`);
  if (!product.is_active) throw new HttpError(409, `"${product.name}" is archived`);
  if (product.track_imei) throw new HttpError(400, `"${product.name}" is sold by IMEI: scan or pick the exact phone`);
  if (product.stock_quantity < quantity) {
    throw new HttpError(409, `Not enough stock for "${product.name}" (${product.stock_quantity} left)`);
  }

  const listCents = toCents(product.price);
  const priceCents = salePrice(item.price, listCents, canChangePrice);
  return {
    product_id: product.id,
    product_unit_id: null,
    repair_ticket_id: null,
    description: product.name,
    quantity,
    unit_price_cents: priceCents,
    list_price_cents: listCents,
    tax_cents: lineTaxCents(priceCents, quantity, rate, product.is_taxable),
    apply: async () => {
      await db.query(
        'UPDATE products SET stock_quantity = stock_quantity - $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3',
        [quantity, product.id, tenantId]
      );
    },
  };
};

// One exact phone (IMEI): marked sold and, when the customer is known, added to their devices.
const unitLine = async (db: PoolClient, tenantId: string, rate: number, clientId: number | null, item: any, canChangePrice: boolean): Promise<Line> => {
  if (!isPositiveInt(item.product_unit_id)) throw new HttpError(400, 'Each phone line needs a valid product_unit_id');
  const res = await db.query(
    `SELECT u.id, u.imei, u.status, u.price, u.color, u.condition, u.carrier_lock,
            p.id AS product_id, p.name, p.category, p.price AS product_price, p.is_taxable, p.properties
     FROM product_units u JOIN products p ON p.id = u.product_id
     WHERE u.id = $1 AND u.tenant_id = $2 FOR UPDATE OF u`,
    [item.product_unit_id, tenantId]
  );
  const unit = res.rows[0];
  if (!unit) throw new HttpError(404, 'Phone not found');
  if (unit.status !== 'in_stock') throw new HttpError(409, `${unit.imei} is not in stock (${unit.status})`);

  const listCents = toCents(unit.price ?? unit.product_price);
  const priceCents = salePrice(item.price, listCents, canChangePrice);
  const condition = unit.condition && unit.condition !== 'New' ? ` (${unit.condition})` : '';
  return {
    product_id: unit.product_id,
    product_unit_id: unit.id,
    repair_ticket_id: null,
    description: `${unit.name}${condition}`,
    quantity: 1,
    unit_price_cents: priceCents,
    list_price_cents: listCents,
    tax_cents: lineTaxCents(priceCents, 1, rate, unit.is_taxable),
    apply: async (saleId) => {
      let deviceId: number | null = null;
      if (clientId) {
        const device = await db.query(
          `INSERT INTO client_devices (tenant_id, client_id, device_type, manufacturer, model, imei_serial, color)
           VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
          [tenantId, clientId, unit.category === 'Phone' ? 'Phone' : unit.category || 'Phone',
           unit.properties?.brand ?? null, unit.name, unit.imei, unit.color]
        );
        deviceId = device.rows[0].id;
      }
      await db.query(
        `UPDATE product_units SET status = 'sold', sale_id = $1, sold_at = NOW(), client_device_id = $2
         WHERE id = $3 AND tenant_id = $4`,
        [saleId, deviceId, unit.id, tenantId]
      );
      await refreshUnitStock(db, tenantId, unit.product_id);
    },
  };
};

// A repair payment: pays some or all of the ticket's remaining balance. Not taxed (the quote is the price).
const repairPaymentLine = async (db: PoolClient, tenantId: string, userId: number, clientId: number | null, item: any): Promise<Line> => {
  if (!isPositiveInt(item.repair_ticket_id)) throw new HttpError(400, 'Each repair payment needs a valid repair_ticket_id');
  const amountCents = toCents(item.amount);
  if (!Number.isFinite(amountCents) || amountCents <= 0) throw new HttpError(400, 'Repair payment amount must be greater than 0');

  const ticketRes = await db.query(
    `SELECT id, ticket_number, client_id, status, charge_amount, amount_paid
     FROM repair_tickets WHERE id = $1 AND tenant_id = $2 FOR UPDATE`,
    [item.repair_ticket_id, tenantId]
  );
  const ticket = ticketRes.rows[0];
  if (!ticket) throw new HttpError(404, `Repair ticket ${item.repair_ticket_id} not found`);
  if (ticket.status === 'Cancelled') throw new HttpError(400, `Repair ticket #${ticket.ticket_number} is cancelled`);
  if (clientId !== null && ticket.client_id !== clientId) {
    throw new HttpError(400, `Repair ticket #${ticket.ticket_number} belongs to a different customer`);
  }

  const balanceCents = toCents(ticket.charge_amount) - toCents(ticket.amount_paid);
  if (amountCents > balanceCents) {
    throw new HttpError(400, `Payment is more than the ${formatMoney(balanceCents)} left to pay on repair ticket #${ticket.ticket_number}`);
  }

  return {
    product_id: null,
    product_unit_id: null,
    repair_ticket_id: ticket.id,
    description: `Repair ticket #${ticket.ticket_number} payment`,
    quantity: 1,
    unit_price_cents: amountCents,
    list_price_cents: null,
    tax_cents: 0,
    apply: async () => {
      await db.query(
        'UPDATE repair_tickets SET amount_paid = amount_paid + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3',
        [fromCents(amountCents), ticket.id, tenantId]
      );
      await db.query(
        `INSERT INTO repair_ticket_events (tenant_id, ticket_id, user_id, event_type, note) VALUES ($1, $2, $3, 'payment', $4)`,
        [tenantId, ticket.id, userId, `Paid ${formatMoney(amountCents)}`]
      );
    },
  };
};

// ---------- saving ----------

type InsertInput = {
  tenantId: string;
  userId: number;
  clientId: number | null;
  paymentMethod: string;
  lines: Line[];
  refundOfSaleId?: number | null;
  note?: string | null;
};

/** Saves a sale (or refund) with its lines, gives it the next receipt number, then runs each line's side effects. */
export const insertSale = async (db: PoolClient, input: InsertInput): Promise<number> => {
  const { tenantId, lines } = input;
  const subtotalCents = lines.reduce((sum, l) => sum + l.unit_price_cents * l.quantity, 0);
  const taxCents = lines.reduce((sum, l) => sum + l.tax_cents, 0);

  const numberRes = await db.query(
    `UPDATE store_settings SET next_sale_receipt_number = next_sale_receipt_number + 1
     WHERE tenant_id = $1 RETURNING next_sale_receipt_number - 1 AS receipt_number`,
    [tenantId]
  );
  if (!numberRes.rows[0]) throw new HttpError(500, 'Store settings are missing');

  // The employee is whoever is logged in, never a value from the request
  const saleRes = await db.query(
    `INSERT INTO sales (tenant_id, user_id, client_id, receipt_number, subtotal, tax_amount, total_amount,
                        payment_method, refund_of_sale_id, note)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10) RETURNING id`,
    [tenantId, input.userId, input.clientId, numberRes.rows[0].receipt_number, fromCents(subtotalCents),
     fromCents(taxCents), fromCents(subtotalCents + taxCents), input.paymentMethod, input.refundOfSaleId ?? null,
     input.note ?? null]
  );
  const saleId: number = saleRes.rows[0].id;

  for (const line of lines) {
    const itemRes = await db.query(
      `INSERT INTO sale_items (tenant_id, sale_id, product_id, product_unit_id, repair_ticket_id, description,
                               quantity, price_at_sale, list_price, tax_amount, refund_of_item_id)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [tenantId, saleId, line.product_id, line.product_unit_id, line.repair_ticket_id, line.description, line.quantity,
       fromCents(line.unit_price_cents), line.list_price_cents === null ? null : fromCents(line.list_price_cents),
       fromCents(line.tax_cents), line.refund_of_item_id ?? null]
    );
    if (line.apply) await line.apply(saleId, itemRes.rows[0].id);
  }
  return saleId;
};

/** Checkout: prices, checks and saves a sale. Returns the full receipt. */
export const recordSale = async (db: PoolClient, input: SaleInput) => {
  const { tenantId, userId, clientId, items } = input;

  if (!Array.isArray(items) || items.length === 0) throw new HttpError(400, 'A sale needs at least one item');
  if (items.length > 200) throw new HttpError(400, 'Too many items in one sale');

  const paymentMethod = await assertPaymentMethod(db, tenantId, input.paymentMethod);

  // Customer (optional) must belong to this store
  if (clientId !== null) {
    const clientRes = await db.query('SELECT id FROM clients WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);
    if (clientRes.rows.length === 0) throw new HttpError(404, 'Client not found');
  }

  const unitIds = (items as any[]).map((i) => i?.product_unit_id).filter((id) => id !== undefined);
  if (new Set(unitIds).size !== unitIds.length) throw new HttpError(400, 'The same phone is in the cart twice');

  const rate = await taxRate(db, tenantId);
  const canChangePrice = input.canChangePrice === true;
  const lines: Line[] = [];
  for (const item of items as any[]) {
    if (item?.product_unit_id !== undefined) lines.push(await unitLine(db, tenantId, rate, clientId, item, canChangePrice));
    else if (item?.product_id !== undefined) lines.push(await productLine(db, tenantId, rate, item, canChangePrice));
    else if (item?.repair_ticket_id !== undefined) lines.push(await repairPaymentLine(db, tenantId, userId, clientId, item));
    else throw new HttpError(400, 'Each item needs a product_id, product_unit_id or repair_ticket_id');
  }

  const saleId = await insertSale(db, {
    tenantId, userId, clientId, paymentMethod, lines,
    note: optionalText(input.note, 'Note', 500),
  });
  if (clientId) await db.query('UPDATE clients SET last_visit = NOW() WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);
  return getSale(db, tenantId, saleId);
};

// ---------- reading ----------

const SALE_SELECT = `
  SELECT s.id, s.receipt_number, s.created_at, s.client_id, s.subtotal, s.tax_amount, s.total_amount,
         s.payment_method, s.refund_of_sale_id, s.note,
         orig.receipt_number AS refund_of_receipt_number,
         c.full_name AS client_name, c.phone_number AS client_phone,
         COALESCE(u.full_name, u.username) AS employee_name
  FROM sales s
  LEFT JOIN sales orig ON orig.id = s.refund_of_sale_id
  LEFT JOIN clients c ON c.id = s.client_id AND c.tenant_id = s.tenant_id
  LEFT JOIN users u ON u.id = s.user_id`;

export const getSale = async (db: PoolClient, tenantId: string, id: unknown) => {
  const saleId = optionalId(id, 'Sale');
  if (!saleId) throw new HttpError(404, 'Sale not found');
  const saleRes = await db.query(`${SALE_SELECT} WHERE s.id = $1 AND s.tenant_id = $2`, [saleId, tenantId]);
  const sale = saleRes.rows[0];
  if (!sale) throw new HttpError(404, 'Sale not found');

  const items = await db.query(
    `SELECT si.id, si.product_id, si.product_unit_id, si.repair_ticket_id, si.description, si.quantity,
            si.price_at_sale, si.list_price, si.tax_amount, si.refunded_quantity, si.refund_of_item_id,
            (si.price_at_sale * si.quantity) AS line_total,
            pu.imei, pu.carrier_lock, pu.color, pu.storage, rt.ticket_number
     FROM sale_items si
     LEFT JOIN product_units pu ON pu.id = si.product_unit_id
     LEFT JOIN repair_tickets rt ON rt.id = si.repair_ticket_id
     WHERE si.sale_id = $1 AND si.tenant_id = $2 ORDER BY si.id`,
    [saleId, tenantId]
  );
  const refunds = await db.query(
    `SELECT id, receipt_number, created_at, total_amount, payment_method, note
     FROM sales WHERE refund_of_sale_id = $1 AND tenant_id = $2 ORDER BY created_at`,
    [saleId, tenantId]
  );
  return { ...sale, items: items.rows, refunds: refunds.rows };
};

export type SaleFilters = { from?: unknown; to?: unknown; q?: unknown; client_id?: unknown };

export const listSales = async (db: PoolClient, tenantId: string, filters: SaleFilters) => {
  const params: unknown[] = [tenantId];
  const where = ['s.tenant_id = $1'];

  const from = optionalDay(filters.from, 'from');
  const to = optionalDay(filters.to, 'to');
  if (from || to) {
    const tzRes = await db.query('SELECT timezone FROM store_settings WHERE tenant_id = $1', [tenantId]);
    params.push(tzRes.rows[0]?.timezone ?? 'America/New_York');
    const tz = `$${params.length}`;
    if (from) {
      params.push(from);
      where.push(`s.created_at >= ($${params.length}::date)::timestamp AT TIME ZONE ${tz}`);
    }
    if (to) {
      params.push(to);
      where.push(`s.created_at < ($${params.length}::date + 1)::timestamp AT TIME ZONE ${tz}`);
    }
  }
  const clientId = optionalId(filters.client_id, 'client_id');
  if (clientId) {
    params.push(clientId);
    where.push(`s.client_id = $${params.length}`);
  }
  const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : '';
  if (q) {
    const conditions: string[] = [];
    if (/^#?\d{1,9}$/.test(q)) {
      params.push(Number(q.replace('#', '')));
      conditions.push(`s.receipt_number = $${params.length}`);
    }
    params.push(`%${q}%`);
    conditions.push(`c.full_name ILIKE $${params.length}`);
    conditions.push(`EXISTS (SELECT 1 FROM sale_items si WHERE si.sale_id = s.id AND si.description ILIKE $${params.length})`);
    const imei = q.replace(/[\s-]/g, '').toUpperCase();
    if (imei.length >= 5) {
      params.push(imei);
      conditions.push(`EXISTS (SELECT 1 FROM sale_items si JOIN product_units pu ON pu.id = si.product_unit_id
                               WHERE si.sale_id = s.id AND pu.imei = $${params.length})`);
    }
    const digits = q.replace(/\D/g, '');
    if (digits.length >= 4) {
      params.push(`%${digits}%`);
      conditions.push(`regexp_replace(COALESCE(c.phone_number, ''), '\\D', '', 'g') LIKE $${params.length}`);
    }
    where.push(`(${conditions.join(' OR ')})`);
  }

  const res = await db.query(
    `${SALE_SELECT.replace('FROM sales s', `, (SELECT string_agg(si.description, ', ' ORDER BY si.id) FROM sale_items si WHERE si.sale_id = s.id) AS summary
       FROM sales s`)}
     WHERE ${where.join(' AND ')} ORDER BY s.created_at DESC, s.id DESC LIMIT 500`,
    params
  );
  return res.rows;
};

// ---------- refunds ----------

/**
 * Refund some or all lines of a sale: { items: [{ sale_item_id, quantity }], payment_method, reason }.
 * Stock goes back, a phone goes back in stock, a repair payment comes off the ticket.
 * The refund is a new sale with negative amounts (including the tax that was charged), linked to the original.
 */
export const refundSale = async (db: PoolClient, actor: { tenantId: string; userId: number }, saleId: unknown, body: any) => {
  const { tenantId } = actor;
  const id = optionalId(saleId, 'Sale');
  if (!id) throw new HttpError(404, 'Sale not found');
  const saleRes = await db.query('SELECT id, client_id, refund_of_sale_id FROM sales WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, tenantId]);
  const sale = saleRes.rows[0];
  if (!sale) throw new HttpError(404, 'Sale not found');
  if (sale.refund_of_sale_id) throw new HttpError(400, 'This is already a refund');

  const reason = requiredText(body?.reason, 'Reason', 500);
  const paymentMethod = await assertPaymentMethod(db, tenantId, body?.payment_method);
  if (!Array.isArray(body?.items) || body.items.length === 0) throw new HttpError(400, 'Choose what to refund');

  const lines: Line[] = [];
  const seen = new Set<number>();
  for (const request of body.items) {
    const itemId = optionalId(request?.sale_item_id, 'sale_item_id');
    if (!itemId || seen.has(itemId)) throw new HttpError(400, 'Each line can be refunded once per refund');
    seen.add(itemId);
    const quantity = request.quantity ?? 1;

    const itemRes = await db.query('SELECT * FROM sale_items WHERE id = $1 AND sale_id = $2 AND tenant_id = $3 FOR UPDATE', [itemId, id, tenantId]);
    const item = itemRes.rows[0];
    if (!item) throw new HttpError(404, 'That line is not on this sale');
    const left = item.quantity - item.refunded_quantity;
    if (!isPositiveInt(quantity) || quantity > left) {
      throw new HttpError(400, left === 0 ? `"${item.description}" was already refunded` : `Only ${left} of "${item.description}" can be refunded`);
    }

    const priceCents = toCents(item.price_at_sale);
    const taxPart = Math.round((toCents(item.tax_amount) * quantity) / item.quantity);
    lines.push({
      product_id: item.product_id,
      product_unit_id: item.product_unit_id,
      repair_ticket_id: item.repair_ticket_id,
      description: `Refund: ${item.description}`,
      quantity,
      unit_price_cents: -priceCents,
      list_price_cents: null,
      tax_cents: -taxPart,
      refund_of_item_id: item.id,
      apply: async () => {
        await db.query('UPDATE sale_items SET refunded_quantity = refunded_quantity + $1 WHERE id = $2', [quantity, item.id]);
        if (item.product_unit_id) {
          // The phone comes back into stock (it can be sold again)
          const unitRes = await db.query(
            `UPDATE product_units SET status = 'in_stock', sale_id = NULL, sold_at = NULL, client_device_id = NULL
             WHERE id = $1 AND tenant_id = $2 AND status = 'sold' RETURNING product_id`,
            [item.product_unit_id, tenantId]
          );
          if (unitRes.rows[0]) await refreshUnitStock(db, tenantId, unitRes.rows[0].product_id);
        } else if (item.product_id) {
          await db.query(
            'UPDATE products SET stock_quantity = stock_quantity + $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3',
            [quantity, item.product_id, tenantId]
          );
        } else if (item.repair_ticket_id) {
          const cents = priceCents * quantity;
          const ticket = await db.query(
            `UPDATE repair_tickets SET amount_paid = amount_paid - $1, updated_at = NOW()
             WHERE id = $2 AND tenant_id = $3 AND amount_paid >= $1 RETURNING id`,
            [fromCents(cents), item.repair_ticket_id, tenantId]
          );
          if (!ticket.rows[0]) throw new HttpError(409, 'That repair has less paid on it than this refund');
          await db.query(
            `INSERT INTO repair_ticket_events (tenant_id, ticket_id, user_id, event_type, note) VALUES ($1, $2, $3, 'refund', $4)`,
            [tenantId, item.repair_ticket_id, actor.userId, `Refunded ${formatMoney(cents)} (${paymentMethod}): ${reason}`]
          );
        }
      },
    });
  }

  const refundId = await insertSale(db, {
    tenantId, userId: actor.userId, clientId: sale.client_id, paymentMethod, lines,
    refundOfSaleId: id, note: reason,
  });
  return getSale(db, tenantId, refundId);
};
