import type { PoolClient } from 'pg';
import { can } from '../utils/transaction.js';
import { HttpError } from '../utils/httpError.js';
import { toCents, fromCents } from '../utils/money.js';
import { encryptField, decryptField } from '../utils/crypto.js';
import {
    optionalText, requiredText, amountOrThrow, positiveAmountOrThrow, optionalDay, optionalId,
} from '../utils/validate.js';
import { billCycle, localDate, type BillStatus } from '../utils/billCycle.js';
import { assertPaymentMethod } from './sale.service.js';

// ==========================================
// Carrier bill payments
// ==========================================
// The store takes the customer's money and pays the carrier for them, on the carrier's dealer site or
// through a payment service. The carrier later pays the store a commission.
//
// This money is not the store's revenue, so bill payments are kept apart from sales. Only the fee the
// store charges the customer (customer_fee) and the commission are the store's.
//
//   carriers               each store's list, with commission and default fee
//   bill_payment_services  where the store sends payments
//   subscriptions          a customer's carrier account (number, PIN, plan amount, due day)
//   payment_history        the bill payments themselves (voided ones are kept)
//
// All functions run inside the caller's transaction.

export type Actor = { tenantId: string; userId: number; role?: string };

export const SERVICE_TYPES = ['Phone', 'Internet', 'TV', 'Other'] as const;
const COMMISSION_TYPES = ['percent', 'flat', 'none'] as const;

// ---------- store settings used here ----------

export const getBillSettings = async (db: PoolClient, tenantId: string) => {
    const res = await db.query(
        'SELECT timezone, bill_due_soon_days FROM store_settings WHERE tenant_id = $1',
        [tenantId]
    );
    return {
        timezone: (res.rows[0]?.timezone as string) ?? 'America/New_York',
        dueSoonDays: (res.rows[0]?.bill_due_soon_days as number) ?? 3,
    };
};

const oneOf = <T extends string>(value: unknown, allowed: readonly T[], field: string, fallback?: T): T => {
    if ((value === undefined || value === null || value === '') && fallback !== undefined) return fallback;
    if (typeof value !== 'string' || !(allowed as readonly string[]).includes(value)) {
        throw new HttpError(400, `${field} must be one of: ${allowed.join(', ')}`);
    }
    return value as T;
};

const optionalBool = (value: unknown, field: string): boolean | null => {
    if (value === undefined || value === null) return null;
    if (typeof value !== 'boolean') throw new HttpError(400, `${field} must be true or false`);
    return value;
};

const isUniqueViolation = (err: unknown) => (err as { code?: string })?.code === '23505';

/** Only digits for phone numbers, so "(404) 555-0199" and "4045550199" match. Other account numbers stay as typed. */
export const normalizeAccountNumber = (value: string): string => {
    const digits = value.replace(/\D/g, '');
    return /^[\d\s().+-]+$/.test(value) && digits.length >= 7 ? digits : value.trim();
};

// ==========================================
// Carriers
// ==========================================

const CARRIER_COLUMNS = 'id, name, service_type, commission_type, commission_value, customer_fee, is_active';

export const listCarriers = async (db: PoolClient, tenantId: string, includeInactive = false) => {
    const res = await db.query(
        `SELECT ${CARRIER_COLUMNS} FROM carriers
         WHERE tenant_id = $1 ${includeInactive ? '' : 'AND is_active'}
         ORDER BY is_active DESC, LOWER(name)`,
        [tenantId]
    );
    return res.rows;
};

const carrierFields = (body: any, partial: boolean) => {
    const fields: Record<string, unknown> = {};
    if (!partial || body.name !== undefined) fields.name = requiredText(body.name, 'Carrier name', 100);
    if (!partial || body.service_type !== undefined) {
        fields.service_type = oneOf(body.service_type, SERVICE_TYPES, 'Service type', partial ? undefined : 'Phone');
    }
    if (!partial || body.commission_type !== undefined) {
        fields.commission_type = oneOf(body.commission_type, COMMISSION_TYPES, 'Commission type', partial ? undefined : 'percent');
    }
    if (!partial || body.commission_value !== undefined) {
        fields.commission_value = fromCents(amountOrThrow(body.commission_value ?? 0, 'Commission'));
    }
    if (!partial || body.customer_fee !== undefined) {
        fields.customer_fee = fromCents(amountOrThrow(body.customer_fee ?? 0, 'Customer fee'));
    }
    if (partial && body.is_active !== undefined) fields.is_active = optionalBool(body.is_active, 'is_active');
    if (fields.commission_type === 'percent' && Number(fields.commission_value) > 100) {
        throw new HttpError(400, 'A percentage commission must be 100 or less');
    }
    return fields;
};

export const createCarrier = async (db: PoolClient, tenantId: string, body: any) => {
    const f = carrierFields(body ?? {}, false);
    try {
        const res = await db.query(
            `INSERT INTO carriers (tenant_id, name, service_type, commission_type, commission_value, customer_fee)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${CARRIER_COLUMNS}`,
            [tenantId, f.name, f.service_type, f.commission_type, f.commission_value, f.customer_fee]
        );
        return res.rows[0];
    } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, `${f.name} is already in your carriers`);
        throw err;
    }
};

export const updateCarrier = async (db: PoolClient, tenantId: string, id: number, body: any) => {
    const f = carrierFields(body ?? {}, true);
    const entries = Object.entries(f);
    if (entries.length === 0) throw new HttpError(400, 'Nothing to update');

    // A percentage above 100 can also come from changing only the type
    if (f.commission_type === undefined && f.commission_value !== undefined) {
        const current = await db.query('SELECT commission_type FROM carriers WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
        if (current.rows[0]?.commission_type === 'percent' && Number(f.commission_value) > 100) {
            throw new HttpError(400, 'A percentage commission must be 100 or less');
        }
    }

    // Column names come from carrierFields, never from the request
    const sets = entries.map(([key], i) => `${key} = $${i + 1}`);
    try {
        const res = await db.query(
            `UPDATE carriers SET ${sets.join(', ')}, updated_at = NOW()
             WHERE id = $${entries.length + 1} AND tenant_id = $${entries.length + 2}
             RETURNING ${CARRIER_COLUMNS}`,
            [...entries.map(([, v]) => v), id, tenantId]
        );
        if (!res.rows[0]) throw new HttpError(404, 'Carrier not found');
        // Keep the name shown on accounts in step with the carrier
        if (f.name) await db.query('UPDATE subscriptions SET carrier = $1 WHERE carrier_id = $2 AND tenant_id = $3', [f.name, id, tenantId]);
        return res.rows[0];
    } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, `${f.name} is already in your carriers`);
        throw err;
    }
};

/** The carrier with this id, or found by name. Only admins add carriers (Setup), so a name must already exist. */
const resolveCarrier = async (db: PoolClient, tenantId: string, carrierId: unknown, carrierName: unknown) => {
    const id = optionalId(carrierId, 'Carrier');
    if (id) {
        const res = await db.query(`SELECT ${CARRIER_COLUMNS} FROM carriers WHERE id = $1 AND tenant_id = $2`, [id, tenantId]);
        if (!res.rows[0]) throw new HttpError(404, 'Carrier not found');
        return res.rows[0];
    }
    const name = optionalText(carrierName, 'Carrier', 100);
    if (!name) throw new HttpError(400, 'Choose a carrier');
    const existing = await db.query(
        `SELECT ${CARRIER_COLUMNS} FROM carriers WHERE tenant_id = $1 AND LOWER(name) = LOWER($2)`,
        [tenantId, name]
    );
    if (existing.rows[0]) return existing.rows[0];
    throw new HttpError(400, `${name} isn't in your carriers yet. An admin can add it under Bill pay → Setup.`);
};

// ==========================================
// Payment services (where the store sends the money)
// ==========================================

export const listServices = async (db: PoolClient, tenantId: string, includeInactive = false) => {
    const res = await db.query(
        `SELECT id, name, is_active FROM bill_payment_services
         WHERE tenant_id = $1 ${includeInactive ? '' : 'AND is_active'}
         ORDER BY is_active DESC, LOWER(name)`,
        [tenantId]
    );
    return res.rows;
};

export const createService = async (db: PoolClient, tenantId: string, body: any) => {
    const name = requiredText(body?.name, 'Name', 100);
    try {
        const res = await db.query(
            'INSERT INTO bill_payment_services (tenant_id, name) VALUES ($1, $2) RETURNING id, name, is_active',
            [tenantId, name]
        );
        return res.rows[0];
    } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, `${name} is already in your list`);
        throw err;
    }
};

export const updateService = async (db: PoolClient, tenantId: string, id: number, body: any) => {
    const name = body?.name !== undefined ? requiredText(body.name, 'Name', 100) : null;
    const isActive = optionalBool(body?.is_active, 'is_active');
    try {
        const res = await db.query(
            `UPDATE bill_payment_services SET name = COALESCE($1, name), is_active = COALESCE($2, is_active)
             WHERE id = $3 AND tenant_id = $4 RETURNING id, name, is_active`,
            [name, isActive, id, tenantId]
        );
        if (!res.rows[0]) throw new HttpError(404, 'Payment service not found');
        return res.rows[0];
    } catch (err) {
        if (isUniqueViolation(err)) throw new HttpError(409, `${name} is already in your list`);
        throw err;
    }
};

// ==========================================
// Customer carrier accounts
// ==========================================

export type AccountFilters = { client_id?: unknown; q?: unknown; status?: unknown; include_inactive?: unknown };

// The PIN is never listed; staff open it on purpose (GET /subscriptions/:id/pin).
const accountQuery = (where: string) => `
    SELECT s.id, s.client_id, s.carrier_id, s.carrier, s.service_type, s.account_number, s.account_name,
           (s.account_pin IS NOT NULL) AS has_pin, s.plan_amount, s.payment_due_day, s.is_active, s.notes,
           s.created_at,
           c.full_name AS client_name, c.phone_number AS client_phone,
           to_char(s.created_at::timestamptz AT TIME ZONE $2, 'YYYY-MM-DD') AS created_date,
           last.paid_at AS last_payment_at, last.amount_paid AS last_payment_amount,
           to_char(last.paid_at AT TIME ZONE $2, 'YYYY-MM-DD') AS last_payment_date
    FROM subscriptions s
    LEFT JOIN clients c ON c.id = s.client_id AND c.tenant_id = s.tenant_id
    LEFT JOIN LATERAL (
        SELECT paid_at, amount_paid FROM payment_history ph
        WHERE ph.subscription_id = s.id AND ph.tenant_id = s.tenant_id AND ph.status = 'Paid'
        ORDER BY paid_at DESC LIMIT 1
    ) last ON TRUE
    WHERE s.tenant_id = $1 ${where}`;

const withCycle = (row: any, today: string, dueSoonDays: number) => {
    const { created_date, last_payment_date, ...account } = row;
    const cycle = row.is_active
        ? billCycle({ dueDay: row.payment_due_day, lastPaidDate: last_payment_date, createdDate: created_date, today, dueSoonDays })
        : { status: 'inactive' as const, next_due_date: null, days_until_due: null, days_overdue: null };
    return { ...account, ...cycle };
};

export const listAccounts = async (db: PoolClient, tenantId: string, filters: AccountFilters) => {
    const { timezone, dueSoonDays } = await getBillSettings(db, tenantId);
    const params: unknown[] = [tenantId, timezone];
    const where: string[] = [];

    const clientId = optionalId(filters.client_id, 'client_id');
    if (clientId) {
        params.push(clientId);
        where.push(`s.client_id = $${params.length}`);
    }
    if (filters.include_inactive !== 'true') where.push('s.is_active');

    const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : '';
    if (q) {
        params.push(`%${q}%`);
        const like = `$${params.length}`;
        const conditions = [`c.full_name ILIKE ${like}`, `s.account_number ILIKE ${like}`, `s.account_name ILIKE ${like}`, `s.carrier ILIKE ${like}`];
        const digits = q.replace(/\D/g, '');
        if (digits.length >= 3) {
            params.push(`%${digits}%`);
            conditions.push(`regexp_replace(COALESCE(c.phone_number, ''), '\\D', '', 'g') LIKE $${params.length}`);
            conditions.push(`regexp_replace(COALESCE(s.account_number, ''), '\\D', '', 'g') LIKE $${params.length}`);
        }
        where.push(`(${conditions.join(' OR ')})`);
    }

    const res = await db.query(
        `${accountQuery(where.length ? 'AND ' + where.join(' AND ') : '')} ORDER BY s.is_active DESC, c.full_name, s.id LIMIT 500`,
        params
    );
    const today = localDate(timezone);
    let accounts = res.rows.map((row) => withCycle(row, today, dueSoonDays));

    if (typeof filters.status === 'string' && filters.status) {
        const wanted = filters.status.split(',') as BillStatus[];
        accounts = accounts.filter((a) => wanted.includes(a.status as BillStatus));
    }
    return accounts;
};

/** Accounts that need attention: overdue first (longest first), then due soonest. */
export const listDueAccounts = async (db: PoolClient, tenantId: string) => {
    const accounts = await listAccounts(db, tenantId, { status: 'overdue,due_soon' });
    return accounts.sort((a, b) => {
        if (a.status !== b.status) return a.status === 'overdue' ? -1 : 1;
        if (a.status === 'overdue') return (b.days_overdue ?? 0) - (a.days_overdue ?? 0);
        return (a.days_until_due ?? 0) - (b.days_until_due ?? 0);
    });
};

export const getAccount = async (db: PoolClient, tenantId: string, id: number) => {
    const { timezone, dueSoonDays } = await getBillSettings(db, tenantId);
    const res = await db.query(`${accountQuery('AND s.id = $3')}`, [tenantId, timezone, id]);
    if (!res.rows[0]) throw new HttpError(404, 'Account not found');
    return withCycle(res.rows[0], localDate(timezone), dueSoonDays);
};

export const getAccountPin = async (db: PoolClient, tenantId: string, id: number) => {
    const res = await db.query('SELECT account_pin FROM subscriptions WHERE id = $1 AND tenant_id = $2', [id, tenantId]);
    if (!res.rows[0]) throw new HttpError(404, 'Account not found');
    return { pin: decryptField(res.rows[0].account_pin) };
};

const dueDayOrNull = (value: unknown): number | null => {
    if (value === undefined || value === null || value === '') return null;
    const n = Number(value);
    if (!Number.isInteger(n) || n < 1 || n > 31) throw new HttpError(400, 'Due day must be a day of the month (1-31)');
    return n;
};

export const createAccount = async (db: PoolClient, tenantId: string, body: any) => {
    body = body ?? {};
    const clientId = optionalId(body.client_id, 'Customer');
    if (!clientId) throw new HttpError(400, 'Choose the customer this account belongs to');
    const client = await db.query('SELECT id FROM clients WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);
    if (!client.rows[0]) throw new HttpError(404, 'Customer not found');

    const carrier = await resolveCarrier(db, tenantId, body.carrier_id, body.carrier);
    const accountNumber = optionalText(body.account_number, 'Account number', 50);

    const res = await db.query(
        `INSERT INTO subscriptions
            (tenant_id, client_id, carrier_id, carrier, service_type, account_number, account_name, account_pin,
             plan_amount, payment_due_day, notes, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, 'Unpaid')
         RETURNING id`,
        [
            tenantId, clientId, carrier.id, carrier.name,
            oneOf(body.service_type, SERVICE_TYPES, 'Service type', carrier.service_type),
            accountNumber ? normalizeAccountNumber(accountNumber) : null,
            optionalText(body.account_name, 'Name on account', 100),
            encryptField(optionalText(body.account_pin, 'PIN', 50)),
            fromCents(amountOrThrow(body.plan_amount ?? 0, 'Plan amount')),
            dueDayOrNull(body.payment_due_day),
            optionalText(body.notes, 'Notes', 1000),
        ]
    );
    return getAccount(db, tenantId, res.rows[0].id);
};

export const updateAccount = async (db: PoolClient, tenantId: string, id: number, body: any) => {
    body = body ?? {};
    const current = await db.query('SELECT id FROM subscriptions WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, tenantId]);
    if (!current.rows[0]) throw new HttpError(404, 'Account not found');

    const sets: string[] = [];
    const values: unknown[] = [];
    const set = (column: string, value: unknown) => {
        values.push(value);
        sets.push(`${column} = $${values.length}`);
    };

    if (body.carrier_id !== undefined || body.carrier !== undefined) {
        const carrier = await resolveCarrier(db, tenantId, body.carrier_id, body.carrier);
        set('carrier_id', carrier.id);
        set('carrier', carrier.name);
    }
    if (body.service_type !== undefined) set('service_type', oneOf(body.service_type, SERVICE_TYPES, 'Service type'));
    if (body.account_number !== undefined) {
        const n = optionalText(body.account_number, 'Account number', 50);
        set('account_number', n ? normalizeAccountNumber(n) : null);
    }
    if (body.account_name !== undefined) set('account_name', optionalText(body.account_name, 'Name on account', 100));
    // Leave the PIN alone unless one is sent; an empty string removes it
    if (body.account_pin !== undefined) set('account_pin', encryptField(optionalText(body.account_pin, 'PIN', 50)));
    if (body.plan_amount !== undefined) set('plan_amount', fromCents(amountOrThrow(body.plan_amount, 'Plan amount')));
    if (body.payment_due_day !== undefined) set('payment_due_day', dueDayOrNull(body.payment_due_day));
    if (body.notes !== undefined) set('notes', optionalText(body.notes, 'Notes', 1000));
    if (body.is_active !== undefined) set('is_active', optionalBool(body.is_active, 'is_active'));

    if (sets.length === 0) throw new HttpError(400, 'Nothing to update');
    values.push(id, tenantId);
    await db.query(
        `UPDATE subscriptions SET ${sets.join(', ')}, updated_at = NOW()
         WHERE id = $${values.length - 1} AND tenant_id = $${values.length}`,
        values
    );
    return getAccount(db, tenantId, id);
};

// ==========================================
// Bill payments
// ==========================================

/** What the carrier owes the store for a payment of `amountCents`. */
export const commissionCents = (carrier: { commission_type: string; commission_value: string | number }, amountCents: number): number => {
    if (carrier.commission_type === 'percent') return Math.round((amountCents * Number(carrier.commission_value)) / 100);
    if (carrier.commission_type === 'flat') return toCents(carrier.commission_value);
    return 0;
};

const PAYMENT_SELECT = `
    SELECT ph.id, ph.receipt_number, ph.status, ph.paid_at, ph.subscription_id, ph.client_id,
           ph.carrier_id, ph.carrier_name, ph.account_number, ph.payment_service_id, ph.payment_service_name,
           ph.amount_paid, ph.customer_fee, (ph.amount_paid + ph.customer_fee) AS total_collected,
           ph.payment_method, ph.confirmation_number, ph.commission_amount, ph.notes,
           ph.voided_at, ph.void_reason,
           c.full_name AS client_name, c.phone_number AS client_phone,
           COALESCE(u.full_name, u.username) AS employee_name,
           COALESCE(vu.full_name, vu.username) AS voided_by_name
    FROM payment_history ph
    LEFT JOIN clients c ON c.id = ph.client_id AND c.tenant_id = ph.tenant_id
    LEFT JOIN users u ON u.id = ph.user_id
    LEFT JOIN users vu ON vu.id = ph.voided_by`;

export const getPayment = async (db: PoolClient, tenantId: string, id: number) => {
    const res = await db.query(`${PAYMENT_SELECT} WHERE ph.tenant_id = $1 AND ph.id = $2`, [tenantId, id]);
    if (!res.rows[0]) throw new HttpError(404, 'Payment not found');
    return res.rows[0];
};

export const createPayment = async (db: PoolClient, actor: Actor, body: any) => {
    body = body ?? {};
    const { tenantId } = actor;

    // Which account: a saved one, or a carrier + number typed in for a walk-in
    let subscriptionId = optionalId(body.subscription_id, 'Account');
    let clientId = optionalId(body.client_id, 'Customer');
    let carrier: any;
    let accountNumber: string | null;

    if (subscriptionId) {
        const acc = await db.query(
            'SELECT id, client_id, carrier_id, carrier, account_number, is_active FROM subscriptions WHERE id = $1 AND tenant_id = $2',
            [subscriptionId, tenantId]
        );
        const account = acc.rows[0];
        if (!account) throw new HttpError(404, 'Account not found');
        if (!account.is_active) throw new HttpError(409, 'This account is inactive. Turn it back on to take a payment.');
        carrier = await resolveCarrier(db, tenantId, account.carrier_id, account.carrier);
        accountNumber = account.account_number;
        clientId = account.client_id;
    } else {
        carrier = await resolveCarrier(db, tenantId, body.carrier_id, undefined);
        const typed = requiredText(body.account_number, 'Account or phone number', 50);
        accountNumber = normalizeAccountNumber(typed);
        if (clientId) {
            const client = await db.query('SELECT id FROM clients WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);
            if (!client.rows[0]) throw new HttpError(404, 'Customer not found');
        }
    }
    if (!carrier.is_active) throw new HttpError(409, `${carrier.name} is turned off in your carriers`);

    const amountCents = positiveAmountOrThrow(body.amount, 'Bill amount');
    const feeCents = body.customer_fee === undefined || body.customer_fee === null || body.customer_fee === ''
        ? toCents(carrier.customer_fee)
        : amountOrThrow(body.customer_fee, 'Fee');
    const paymentMethod = await assertPaymentMethod(db, tenantId, body.payment_method);

    let serviceName: string | null = null;
    const serviceId = optionalId(body.payment_service_id, 'Payment service');
    if (serviceId) {
        const svc = await db.query('SELECT name, is_active FROM bill_payment_services WHERE id = $1 AND tenant_id = $2', [serviceId, tenantId]);
        if (!svc.rows[0]) throw new HttpError(404, 'Payment service not found');
        serviceName = svc.rows[0].name;
    }

    // Save the account for next time (and for reminders), when the customer is known
    if (!subscriptionId && body.save_account === true) {
        if (!clientId) throw new HttpError(400, 'Choose a customer to save this account to');
        const created = await createAccount(db, tenantId, {
            client_id: clientId,
            carrier_id: carrier.id,
            account_number: accountNumber,
            account_pin: body.account_pin,
            plan_amount: fromCents(amountCents),
            payment_due_day: body.payment_due_day,
        });
        subscriptionId = created.id;
    }

    const numberRes = await db.query(
        `UPDATE store_settings SET next_bill_receipt_number = next_bill_receipt_number + 1
         WHERE tenant_id = $1 RETURNING next_bill_receipt_number - 1 AS receipt_number`,
        [tenantId]
    );
    if (!numberRes.rows[0]) throw new HttpError(500, 'Store settings are missing');

    const inserted = await db.query(
        `INSERT INTO payment_history
            (tenant_id, receipt_number, subscription_id, client_id, carrier_id, carrier_name, account_number,
             payment_service_id, payment_service_name, amount_paid, customer_fee, payment_method,
             confirmation_number, commission_amount, user_id, notes, status)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15, $16, 'Paid')
         RETURNING id`,
        [
            tenantId, numberRes.rows[0].receipt_number, subscriptionId, clientId, carrier.id, carrier.name, accountNumber,
            serviceId, serviceName, fromCents(amountCents), fromCents(feeCents), paymentMethod,
            optionalText(body.confirmation_number, 'Confirmation number', 100),
            fromCents(commissionCents(carrier, amountCents)), actor.userId,
            optionalText(body.notes, 'Notes', 500),
        ]
    );

    if (subscriptionId) {
        await db.query(
            `UPDATE subscriptions SET last_payment_at = NOW(), status = 'Paid' WHERE id = $1 AND tenant_id = $2`,
            [subscriptionId, tenantId]
        );
    }
    if (clientId) {
        await db.query('UPDATE clients SET last_visit = NOW() WHERE id = $1 AND tenant_id = $2', [clientId, tenantId]);
    }
    return getPayment(db, tenantId, inserted.rows[0].id);
};

export type PaymentFilters = {
    from?: unknown; to?: unknown; q?: unknown; carrier_id?: unknown; client_id?: unknown;
    subscription_id?: unknown; status?: unknown; missing_confirmation?: unknown;
};

/** Start of `from` and end of `to` (the store's local dates) as conditions on paid_at. */
const dateRange = (params: unknown[], where: string[], from: string | null, to: string | null, timezone: string) => {
    if (!from && !to) return;
    params.push(timezone);
    const tzParam = `$${params.length}`;
    if (from) {
        params.push(from);
        where.push(`ph.paid_at >= ($${params.length}::date)::timestamp AT TIME ZONE ${tzParam}`);
    }
    if (to) {
        params.push(to);
        where.push(`ph.paid_at < ($${params.length}::date + 1)::timestamp AT TIME ZONE ${tzParam}`);
    }
};

export const listPayments = async (db: PoolClient, tenantId: string, filters: PaymentFilters) => {
    const { timezone } = await getBillSettings(db, tenantId);
    const params: unknown[] = [tenantId];
    const where: string[] = ['ph.tenant_id = $1'];

    dateRange(params, where, optionalDay(filters.from, 'from'), optionalDay(filters.to, 'to'), timezone);

    for (const [key, column] of [['carrier_id', 'ph.carrier_id'], ['client_id', 'ph.client_id'], ['subscription_id', 'ph.subscription_id']] as const) {
        const id = optionalId(filters[key], key);
        if (id) {
            params.push(id);
            where.push(`${column} = $${params.length}`);
        }
    }
    if (filters.status === 'Paid' || filters.status === 'Voided') {
        params.push(filters.status);
        where.push(`ph.status = $${params.length}`);
    }
    if (filters.missing_confirmation === 'true') {
        where.push(`ph.status = 'Paid' AND COALESCE(ph.confirmation_number, '') = ''`);
    }

    const q = typeof filters.q === 'string' ? filters.q.trim().slice(0, 100) : '';
    if (q) {
        params.push(`%${q}%`);
        const like = `$${params.length}`;
        const conditions = [`c.full_name ILIKE ${like}`, `ph.account_number ILIKE ${like}`, `ph.confirmation_number ILIKE ${like}`, `ph.carrier_name ILIKE ${like}`];
        if (/^#?\d{1,9}$/.test(q)) {
            params.push(Number(q.replace('#', '')));
            conditions.push(`ph.receipt_number = $${params.length}`);
        }
        const digits = q.replace(/\D/g, '');
        if (digits.length >= 3) {
            params.push(`%${digits}%`);
            conditions.push(`regexp_replace(COALESCE(ph.account_number, ''), '\\D', '', 'g') LIKE $${params.length}`);
            conditions.push(`regexp_replace(COALESCE(c.phone_number, ''), '\\D', '', 'g') LIKE $${params.length}`);
        }
        where.push(`(${conditions.join(' OR ')})`);
    }

    const res = await db.query(
        `${PAYMENT_SELECT} WHERE ${where.join(' AND ')} ORDER BY ph.paid_at DESC, ph.id DESC LIMIT 500`,
        params
    );
    return res.rows;
};

export const setConfirmation = async (db: PoolClient, actor: Actor, id: number, body: any) => {
    const confirmation = requiredText(body?.confirmation_number, 'Confirmation number', 100);
    const res = await db.query(
        'SELECT status, confirmation_number FROM payment_history WHERE id = $1 AND tenant_id = $2 FOR UPDATE',
        [id, actor.tenantId]
    );
    const payment = res.rows[0];
    if (!payment) throw new HttpError(404, 'Payment not found');
    if (payment.status !== 'Paid') throw new HttpError(409, 'This payment was voided');
    // Anyone taking payments can fill in a missing number; changing one that was entered needs "Void bill payments"
    if (payment.confirmation_number && !can(actor, 'bills.void')) {
        throw new HttpError(403, 'Your role doesn\'t allow changing a confirmation number');
    }
    await db.query('UPDATE payment_history SET confirmation_number = $1 WHERE id = $2 AND tenant_id = $3', [confirmation, id, actor.tenantId]);
    return getPayment(db, actor.tenantId, id);
};

export const voidPayment = async (db: PoolClient, actor: Actor, id: number, body: any) => {
    const reason = requiredText(body?.reason, 'Reason', 500);
    const res = await db.query('SELECT status FROM payment_history WHERE id = $1 AND tenant_id = $2 FOR UPDATE', [id, actor.tenantId]);
    if (!res.rows[0]) throw new HttpError(404, 'Payment not found');
    if (res.rows[0].status !== 'Paid') throw new HttpError(409, 'This payment is already voided');
    await db.query(
        `UPDATE payment_history SET status = 'Voided', voided_at = NOW(), voided_by = $1, void_reason = $2
         WHERE id = $3 AND tenant_id = $4`,
        [actor.userId, reason, id, actor.tenantId]
    );
    return getPayment(db, actor.tenantId, id);
};

// ==========================================
// Commission report
// ==========================================
// What the store collected for each carrier, and the commission it should receive, so the store can
// check the carrier's statement. Grouped by carrier and by where the payment was sent.

export const commissionReport = async (db: PoolClient, tenantId: string, query: { from?: unknown; to?: unknown }) => {
    const { timezone } = await getBillSettings(db, tenantId);
    const today = localDate(timezone);
    const from = optionalDay(query.from, 'from') ?? `${today.slice(0, 8)}01`;   // default: this month
    const to = optionalDay(query.to, 'to') ?? today;
    if (from > to) throw new HttpError(400, 'The start date must be before the end date');

    const params: unknown[] = [tenantId];
    const where = [`ph.tenant_id = $1`];
    dateRange(params, where, from, to, timezone);
    const paid = [...where, `ph.status = 'Paid'`].join(' AND ');

    const totals = `COUNT(*)::int AS payments, COALESCE(SUM(ph.amount_paid), 0) AS bill_total,
                    COALESCE(SUM(ph.customer_fee), 0) AS fees, COALESCE(SUM(ph.commission_amount), 0) AS commission`;
    const run = (groupBy: string, label: string) => db.query(
        `SELECT ${groupBy} AS ${label}, ${totals} FROM payment_history ph WHERE ${paid}
         GROUP BY ${groupBy} ORDER BY SUM(ph.amount_paid) DESC`,
        params
    );

    const byCarrier = await run(`COALESCE(ph.carrier_name, 'Unknown')`, 'carrier');
    const byService = await run(`COALESCE(ph.payment_service_name, 'Not recorded')`, 'service');
    const overall = await db.query(`SELECT ${totals} FROM payment_history ph WHERE ${paid}`, params);
    const voided = await db.query(
        `SELECT COUNT(*)::int AS count FROM payment_history ph WHERE ${[...where, `ph.status = 'Voided'`].join(' AND ')}`,
        params
    );

    return {
        from, to, timezone,
        totals: overall.rows[0],
        voided_count: voided.rows[0].count,
        by_carrier: byCarrier.rows,
        by_service: byService.rows,
    };
};
