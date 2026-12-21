import type { PoolClient } from 'pg';
import { HttpError } from '../utils/httpError.js';
import { fromCents } from '../utils/money.js';
import { optionalText, requiredText, amountOrThrow } from '../utils/validate.js';
import { checkImei } from '../utils/imei.js';
import { checkLimit } from '../middleware/featureGate.middleware.js';
import { storeBarcode } from '../utils/barcode.js';

// ==========================================
// Inventory
// ==========================================
// Two kinds of products:
//   * counted: cases, chargers, parts. stock_quantity goes up and down.
//   * tracked by IMEI (track_imei): phones and devices. Each one is a row in product_units with its own
//     IMEI, condition, carrier lock, cost and price; stock_quantity is the number of units in stock.
// Products are archived, not deleted, because old sales and repairs point at them.
// All functions run inside the caller's transaction.

export type Actor = { tenantId: string; userId: number; role?: string };

export const UNIT_CONDITIONS = ['New', 'Open box', 'Like new', 'Good', 'Fair', 'Refurbished'] as const;

const PRODUCT_COLUMNS = `p.id, p.name, p.barcode, p.category, p.is_generic, p.price, p.cost, p.stock_quantity,
    p.min_stock_level, p.properties, p.track_imei, p.is_taxable, p.is_active, p.created_at, p.updated_at`;

const optionalBool = (value: unknown, field: string): boolean | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'boolean') throw new HttpError(400, `${field} must be true or false`);
    return value;
};

const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === '23505';

// ---------- products ----------

export type ProductFilters = { q?: unknown; category?: unknown; include_inactive?: unknown; low_stock?: unknown };

export const listProducts = async (db: PoolClient, tenantId: string, filters: ProductFilters) => {
    const params: unknown[] = [tenantId];
    const where = ['p.tenant_id = $1'];
    if (filters.include_inactive !== 'true') where.push('p.is_active');
    if (typeof filters.category === 'string' && filters.category) {
        params.push(filters.category);
        where.push(`p.category = $${params.length}`);
    }
    if (filters.low_stock === 'true') where.push('p.stock_quantity <= p.min_stock_level');
    const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : '';
    if (q) {
        params.push(`%${q}%`);
        where.push(`(p.name ILIKE $${params.length} OR p.barcode ILIKE $${params.length} OR p.category ILIKE $${params.length})`);
    }
    const res = await db.query(
        `SELECT ${PRODUCT_COLUMNS} FROM products p WHERE ${where.join(' AND ')}
         ORDER BY p.is_active DESC, LOWER(p.name) LIMIT 1000`,
        params
    );
    return res.rows;
};

export const getProduct = async (db: PoolClient, tenantId: string, id: number) => {
    const res = await db.query(`SELECT ${PRODUCT_COLUMNS} FROM products p WHERE p.id = $1 AND p.tenant_id = $2`, [id, tenantId]);
    if (!res.rows[0]) throw new HttpError(404, 'Product not found');
    return res.rows[0];
};

export const productFields = (body: any, partial: boolean) => {
    const f: Record<string, unknown> = {};
    const has = (key: string) => !partial || body[key] !== undefined;

    if (has('name')) f.name = requiredText(body.name, 'Name', 255);
    if (has('barcode')) f.barcode = optionalText(body.barcode, 'Barcode', 100);
    if (has('category')) f.category = optionalText(body.category, 'Category', 50) ?? 'Other';
    if (has('price')) f.price = fromCents(amountOrThrow(body.price ?? 0, 'Price'));
    if (has('cost')) f.cost = fromCents(amountOrThrow(body.cost ?? 0, 'Cost'));
    if (has('min_stock_level')) {
        const n = Number(body.min_stock_level ?? 0);
        if (!Number.isInteger(n) || n < 0 || n > 100000) throw new HttpError(400, 'Low-stock level must be a whole number');
        f.min_stock_level = n;
    }
    if (has('is_taxable')) f.is_taxable = optionalBool(body.is_taxable, 'is_taxable') ?? true;
    if (has('is_generic')) f.is_generic = optionalBool(body.is_generic, 'is_generic') ?? false;
    if (partial && body.is_active !== undefined) f.is_active = optionalBool(body.is_active, 'is_active');
    if (has('properties')) {
        const props = body.properties ?? {};
        if (typeof props !== 'object' || Array.isArray(props)) throw new HttpError(400, 'properties must be an object');
        f.properties = JSON.stringify(props);
    }
    return f;
};

export const createProduct = async (db: PoolClient, tenantId: string, body: any) => {
    body = body ?? {};
    const limitError = await checkLimit(tenantId, 'maxProducts');
    if (limitError) throw new HttpError(403, limitError.error);

    const f = productFields(body, false);
    const trackImei = optionalBool(body.track_imei, 'track_imei') ?? false;
    // Tracked products start empty: their stock is the units received
    let stock = 0;
    if (!trackImei) {
        stock = Number(body.stock_quantity ?? 0);
        if (!Number.isInteger(stock) || stock < 0) throw new HttpError(400, 'Stock must be a whole number of 0 or more');
    }
    try {
        const res = await db.query(
            `INSERT INTO products (tenant_id, name, barcode, category, price, cost, min_stock_level, is_taxable,
                                   is_generic, properties, track_imei, stock_quantity)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12) RETURNING id`,
            [tenantId, f.name, f.barcode, f.category, f.price, f.cost, f.min_stock_level, f.is_taxable,
             f.is_generic, f.properties, trackImei, stock]
        );
        if (!f.barcode && wantsBarcode(body)) return assignStoreBarcode(db, tenantId, res.rows[0].id);
        return getProduct(db, tenantId, res.rows[0].id);
    } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, `Barcode ${f.barcode} is already used by another product`);
        throw err;
    }
};

const wantsBarcode = (body: any) => optionalBool(body?.generate_barcode, 'generate_barcode') === true;

/**
 * Gives a product without a barcode the store's next own barcode (see utils/barcode.ts), so it can get a
 * label and be scanned at checkout. One barcode per product: every item of that product shares it (e.g. all
 * wallet cases for one phone model). A code someone already typed in by hand for another product is skipped.
 */
export const assignStoreBarcode = async (db: PoolClient, tenantId: string, id: number) => {
    const product = await getProduct(db, tenantId, id);
    if (product.barcode) throw new HttpError(409, `${product.name} already has barcode ${product.barcode}`);
    // Lock the product row so two clicks can't give it two codes
    await db.query('SELECT id FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, tenantId]);
    for (let attempt = 0; attempt < 50; attempt++) {
        // The counter row is locked until the transaction ends, so two products never get the same number
        const counter = await db.query(
            `UPDATE store_settings SET next_store_barcode = next_store_barcode + 1
             WHERE tenant_id = $1 RETURNING next_store_barcode - 1 AS n`,
            [tenantId]
        );
        if (!counter.rows[0]) throw new HttpError(500, 'Store settings are missing');
        const code = storeBarcode(Number(counter.rows[0].n));
        const taken = await db.query('SELECT 1 FROM products WHERE tenant_id = $1 AND barcode = $2', [tenantId, code]);
        if (taken.rows.length) continue;
        await db.query('UPDATE products SET barcode = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3', [code, id, tenantId]);
        return getProduct(db, tenantId, id);
    }
    throw new HttpError(409, 'Could not find a free store barcode. Check for barcodes typed in by hand that start with 20.');
};

export const updateProduct = async (db: PoolClient, tenantId: string, id: number, body: any) => {
    await getProduct(db, tenantId, id);
    const f = productFields(body ?? {}, true);
    // Stock changes go through adjustStock (counted) or units (tracked), so they are deliberate
    const entries = Object.entries(f);
    const generate = wantsBarcode(body);
    if (entries.length === 0 && !generate) throw new HttpError(400, 'Nothing to update');
    if (entries.length === 0) return assignStoreBarcode(db, tenantId, id);
    const sets = entries.map(([key], i) => `${key} = $${i + 1}`);
    try {
        await db.query(
            `UPDATE products SET ${sets.join(', ')}, updated_at = NOW()
             WHERE id = $${entries.length + 1} AND tenant_id = $${entries.length + 2}`,
            [...entries.map(([, v]) => v), id, tenantId]
        );
    } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, `Barcode ${f.barcode} is already used by another product`);
        throw err;
    }
    const updated = await getProduct(db, tenantId, id);
    if (generate && !updated.barcode) return assignStoreBarcode(db, tenantId, id);
    return updated;
};

/** Archive (hide from lists and checkout). Old sales keep pointing at it. */
export const archiveProduct = async (db: PoolClient, tenantId: string, id: number) => {
    const res = await db.query(
        'UPDATE products SET is_active = FALSE, updated_at = NOW() WHERE id = $1 AND tenant_id = $2 RETURNING id',
        [id, tenantId]
    );
    if (!res.rows[0]) throw new HttpError(404, 'Product not found');
    return { archived: true };
};

/** Counted products only: set the quantity on the shelf (after a count) or add a delivery. */
export const adjustStock = async (db: PoolClient, tenantId: string, id: number, body: any) => {
    const res = await db.query('SELECT track_imei, stock_quantity FROM products WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, tenantId]);
    const product = res.rows[0];
    if (!product) throw new HttpError(404, 'Product not found');
    if (product.track_imei) throw new HttpError(400, 'Stock for this product is its IMEI units: receive or remove units instead');

    let next: number;
    if (body?.set_quantity !== undefined) next = Number(body.set_quantity);
    else if (body?.add !== undefined) next = product.stock_quantity + Number(body.add);
    else throw new HttpError(400, 'Send add (a delivery) or set_quantity (after a count)');
    if (!Number.isInteger(next) || next < 0) throw new HttpError(400, 'Stock must end up a whole number of 0 or more');

    await db.query('UPDATE products SET stock_quantity = $1, updated_at = NOW() WHERE id = $2 AND tenant_id = $3', [next, id, tenantId]);
    return getProduct(db, tenantId, id);
};

// ---------- units (phones tracked by IMEI) ----------

const UNIT_SELECT = `
    SELECT u.id, u.product_id, u.imei, u.condition, u.carrier_lock, u.color, u.storage, u.cost, u.price,
           u.battery_health, u.activation_lock, u.imei_status, u.source,
           COALESCE(u.price, p.price) AS sale_price, u.notes, u.status, u.received_at, u.sold_at, u.removed_reason,
           u.sale_id, s.receipt_number, p.name AS product_name
    FROM product_units u
    JOIN products p ON p.id = u.product_id
    LEFT JOIN sales s ON s.id = u.sale_id`;

export const listUnits = async (db: PoolClient, tenantId: string, productId: number, status: unknown) => {
    await getProduct(db, tenantId, productId);
    const params: unknown[] = [tenantId, productId];
    let where = 'u.tenant_id = $1 AND u.product_id = $2';
    if (typeof status === 'string' && ['in_stock', 'sold', 'removed'].includes(status)) {
        params.push(status);
        where += ` AND u.status = $3`;
    }
    const res = await db.query(`${UNIT_SELECT} WHERE ${where} ORDER BY u.status = 'in_stock' DESC, u.received_at DESC LIMIT 500`, params);
    return res.rows;
};

const refreshUnitStock = async (db: PoolClient, tenantId: string, productId: number) => {
    await db.query(
        `UPDATE products SET stock_quantity =
            (SELECT COUNT(*) FROM product_units WHERE product_id = $1 AND tenant_id = $2 AND status = 'in_stock'),
            updated_at = NOW()
         WHERE id = $1 AND tenant_id = $2`,
        [productId, tenantId]
    );
};

const unitCondition = (value: unknown): string => {
    if (value === undefined || value === null || value === '') return 'New';
    if (typeof value !== 'string' || !(UNIT_CONDITIONS as readonly string[]).includes(value)) {
        throw new HttpError(400, `Condition must be one of: ${UNIT_CONDITIONS.join(', ')}`);
    }
    return value;
};

export const ACTIVATION_LOCKS = ['Off', 'On'] as const;
export const IMEI_STATUSES = ['Clean', 'Blacklisted', 'Unpaid balance'] as const;

/** One of a fixed list, or null when empty (not checked) */
const oneOfOrNull = (value: unknown, allowed: readonly string[], label: string): string | null => {
    if (value === undefined || value === null || value === '') return null;
    if (typeof value !== 'string' || !allowed.includes(value)) throw new HttpError(400, `${label} must be one of: ${allowed.join(', ')}`);
    return value;
};

const batteryHealth = (value: unknown): number | null => {
    if (value === undefined || value === null || value === '') return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 0 || n > 100) throw new HttpError(400, 'Battery health must be a whole number from 0 to 100');
    return n;
};

const unitDetails = (body: any) => ({
    condition: unitCondition(body.condition),
    carrier_lock: optionalText(body.carrier_lock, 'Carrier lock', 50) ?? 'Unlocked',
    color: optionalText(body.color, 'Color', 50),
    storage: optionalText(body.storage, 'Storage', 20),
    cost: body.cost === undefined || body.cost === null || body.cost === '' ? null : fromCents(amountOrThrow(body.cost, 'Cost')),
    price: body.price === undefined || body.price === null || body.price === '' ? null : fromCents(amountOrThrow(body.price, 'Price')),
    notes: optionalText(body.notes, 'Notes', 500),
    battery_health: batteryHealth(body.battery_health),
    activation_lock: oneOfOrNull(body.activation_lock, ACTIVATION_LOCKS, 'iCloud / Google lock'),
    imei_status: oneOfOrNull(body.imei_status, IMEI_STATUSES, 'IMEI check'),
    source: optionalText(body.source, 'Bought from', 100),
});

/**
 * Receive phones: { imeis: ["...", "..."], condition, carrier_lock, color, storage, cost, price }.
 * All are checked first; nothing is saved if any IMEI is invalid or already in stock.
 */
export const receiveUnits = async (db: PoolClient, actor: Actor, productId: number, body: any) => {
    const product = await getProduct(db, actor.tenantId, productId);
    if (!product.track_imei) throw new HttpError(400, 'This product is counted, not tracked by IMEI');
    if (!Array.isArray(body?.imeis) || body.imeis.length === 0) throw new HttpError(400, 'Scan or type at least one IMEI');
    if (body.imeis.length > 200) throw new HttpError(400, 'At most 200 units at a time');

    const details = unitDetails(body);
    const imeis: string[] = [];
    const problems: string[] = [];
    for (const raw of body.imeis) {
        const checked = checkImei(raw);
        if ('error' in checked) problems.push(checked.error);
        else if (imeis.includes(checked.imei)) problems.push(`${checked.imei} is in the list twice`);
        else imeis.push(checked.imei);
    }
    if (problems.length) throw new HttpError(400, problems.join(' · '));

    const existing = await db.query(
        `SELECT u.imei, p.name FROM product_units u JOIN products p ON p.id = u.product_id
         WHERE u.tenant_id = $1 AND u.imei = ANY($2) AND u.status <> 'sold'`,
        [actor.tenantId, imeis]
    );
    if (existing.rows.length) {
        throw new HttpError(409, existing.rows.map((r) => `${r.imei} is already in inventory (${r.name})`).join(' · '));
    }

    for (const imei of imeis) {
        await db.query(
            `INSERT INTO product_units (tenant_id, product_id, imei, condition, carrier_lock, color, storage, cost, price, notes, received_by,
                                        battery_health, activation_lock, imei_status, source)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15)`,
            [actor.tenantId, productId, imei, details.condition, details.carrier_lock, details.color, details.storage,
             details.cost ?? product.cost, details.price, details.notes, actor.userId,
             details.battery_health, details.activation_lock, details.imei_status, details.source]
        );
    }
    await refreshUnitStock(db, actor.tenantId, productId);
    return { received: imeis.length, product: await getProduct(db, actor.tenantId, productId) };
};

const lockUnit = async (db: PoolClient, tenantId: string, unitId: number) => {
    const res = await db.query('SELECT * FROM product_units WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [unitId, tenantId]);
    if (!res.rows[0]) throw new HttpError(404, 'Unit not found');
    return res.rows[0];
};

export const updateUnit = async (db: PoolClient, tenantId: string, unitId: number, body: any) => {
    const unit = await lockUnit(db, tenantId, unitId);
    if (unit.status !== 'in_stock') throw new HttpError(409, 'Only units in stock can be edited');
    // Fields not sent keep their current value
    const d = unitDetails({ ...unit, ...(body ?? {}) });
    await db.query(
        `UPDATE product_units SET condition = $1, carrier_lock = $2, color = $3, storage = $4, cost = $5, price = $6, notes = $7,
                battery_health = $10, activation_lock = $11, imei_status = $12, source = $13
         WHERE id = $8 AND tenant_id = $9`,
        [d.condition, d.carrier_lock, d.color, d.storage, d.cost, d.price, d.notes, unitId, tenantId,
         d.battery_health, d.activation_lock, d.imei_status, d.source]
    );
    const res = await db.query(`${UNIT_SELECT} WHERE u.id = $1 AND u.tenant_id = $2`, [unitId, tenantId]);
    return res.rows[0];
};

/** Take a unit out of stock without selling it (lost, damaged, returned to supplier). */
export const removeUnit = async (db: PoolClient, tenantId: string, unitId: number, body: any) => {
    const reason = requiredText(body?.reason, 'Reason', 500);
    const unit = await lockUnit(db, tenantId, unitId);
    if (unit.status !== 'in_stock') throw new HttpError(409, 'Only units in stock can be removed');
    await db.query(
        `UPDATE product_units SET status = 'removed', removed_reason = $1 WHERE id = $2 AND tenant_id = $3`,
        [reason, unitId, tenantId]
    );
    await refreshUnitStock(db, tenantId, unit.product_id);
    return { removed: true };
};

export { refreshUnitStock };

// ---------- checkout lookup ----------

/**
 * What a scanned code is: an IMEI in stock, a product barcode, or nothing.
 * A product tracked by IMEI found by barcode comes with its units in stock, so staff pick the exact phone.
 */
export const lookupCode = async (db: PoolClient, tenantId: string, code: unknown) => {
    const raw = typeof code === 'string' ? code.trim() : '';
    if (!raw) throw new HttpError(400, 'Nothing scanned');

    const imei = raw.replace(/[\s-]/g, '').toUpperCase();
    const unitRes = await db.query(
        `${UNIT_SELECT} WHERE u.tenant_id = $1 AND u.imei = $2 ORDER BY (u.status = 'in_stock') DESC, u.received_at DESC LIMIT 1`,
        [tenantId, imei]
    );
    const unit = unitRes.rows[0];
    if (unit) {
        if (unit.status === 'sold') {
            return { type: 'sold_unit', unit, message: `${unit.imei} was already sold${unit.receipt_number ? ` on receipt #${unit.receipt_number}` : ''}` };
        }
        if (unit.status === 'removed') return { type: 'removed_unit', unit, message: `${unit.imei} was taken out of stock` };
        return { type: 'unit', unit, product: await getProduct(db, tenantId, unit.product_id) };
    }

    const productRes = await db.query(
        `SELECT ${PRODUCT_COLUMNS} FROM products p WHERE p.tenant_id = $1 AND p.barcode = $2 AND p.is_active`,
        [tenantId, raw]
    );
    const product = productRes.rows[0];
    if (product) {
        if (product.track_imei) {
            const units = await listUnits(db, tenantId, product.id, 'in_stock');
            return { type: 'product_units', product, units };
        }
        return { type: 'product', product };
    }
    return { type: 'not_found', message: `Nothing found for ${raw}` };
};
