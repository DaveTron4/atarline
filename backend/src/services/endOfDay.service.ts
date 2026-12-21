import { can } from '../utils/transaction.js';
import type { PoolClient } from 'pg';
import { HttpError } from '../utils/httpError.js';
import { fromCents, toCents } from '../utils/money.js';
import { amountOrThrow, optionalDay, optionalText } from '../utils/validate.js';
import { localDate } from '../utils/billCycle.js';

// ==========================================
// End of day
// ==========================================
// One business day (midnight to midnight in the store's time zone), split three ways:
//   * the store's money: sales (products, phones, repair payments, minus refunds) and bill payment fees.
//     Sales tax is shown apart: it is collected for the state.
//   * carrier money: customers' bills collected at the counter. It isn't the store's; it was (or will be)
//     paid to the carrier through the dealer site or a payment service.
//   * commission expected from the carriers for those payments (paid to the store later).
// Then the cash drawer: starting cash + cash taken in (sales and bills) - cash paid out = what should be
// there; the count at closing gives over/short. A closed day keeps a snapshot of its totals.
// Each store chooses (store_settings): how a day starts (a fixed amount, or what was left at the last close),
// and blind closing (people who can't see past days count without seeing the expected cash).
// Who can close the day, change a closed day and see totals per person comes from their role (config/permissions.ts).
// All amounts are worked out in cents and returned as numbers in dollars.

export type Actor = { tenantId: string; userId: number; role?: string; costsVisible?: boolean; permissions?: string[] };

const manages = (actor: Actor) => can(actor, 'day.history');
const isCash = (method: string | null | undefined) => (method ?? '').trim().toLowerCase() === 'cash';
const sumCents = (rows: any[], key: string) => rows.reduce((s, r) => s + toCents(r[key]), 0);

// A row's time falls on the day ($2) in the store's time zone ($3)
const onDay = (column: string) =>
    `${column} >= ($2::date)::timestamp AT TIME ZONE $3 AND ${column} < ($2::date + 1)::timestamp AT TIME ZONE $3`;

const storeClock = async (db: PoolClient, tenantId: string) => {
    const res = await db.query(
        `SELECT timezone, drawer_starting_cash, drawer_start_mode, blind_close
         FROM store_settings WHERE tenant_id = $1`,
        [tenantId]
    );
    const row = res.rows[0] ?? {};
    const timezone: string = row.timezone ?? 'America/New_York';
    return {
        timezone,
        today: localDate(timezone),
        startingCashCents: toCents(row.drawer_starting_cash),
        startMode: (row.drawer_start_mode ?? 'fixed') as 'fixed' | 'carry_over',
        blind: row.blind_close === true,
    };
};
type Clock = Awaited<ReturnType<typeof storeClock>>;

/** Cash in the drawer when a day that isn't closed yet started */
const startingCashFor = async (db: PoolClient, tenantId: string, day: string, clock: Clock) => {
    if (clock.startMode === 'carry_over') {
        // What was left after the last close before this day: counted minus the deposit taken out
        const prev = await db.query(
            `SELECT counted_cash, deposit FROM day_closes WHERE tenant_id = $1 AND business_day < $2
             ORDER BY business_day DESC LIMIT 1`,
            [tenantId, day]
        );
        if (prev.rows[0]) return toCents(prev.rows[0].counted_cash) - toCents(prev.rows[0].deposit);
    }
    return clock.startingCashCents;
};

const canClose = (actor: Actor, alreadyClosed: boolean) =>
    can(actor, alreadyClosed ? 'day.edit' : 'day.close');

const pickDay = (value: unknown, today: string): string => {
    const day = optionalDay(value, 'day') ?? today;
    if (day > today) throw new HttpError(400, 'That day hasn\'t happened yet');
    return day;
};

/** The day's numbers (without the close). Commission is left in; callers hide it from staff. */
const buildReport = async (db: PoolClient, tenantId: string, day: string, timezone: string) => {
    const params = [tenantId, day, timezone];

    // ---- sales (refunds are sales with negative amounts)
    const salesByMethod = (await db.query(
        `SELECT payment_method,
                COUNT(*) FILTER (WHERE refund_of_sale_id IS NULL) AS sale_count,
                COUNT(*) FILTER (WHERE refund_of_sale_id IS NOT NULL) AS refund_count,
                COALESCE(SUM(subtotal), 0) AS subtotal, COALESCE(SUM(tax_amount), 0) AS tax,
                COALESCE(SUM(total_amount), 0) AS total,
                COALESCE(SUM(total_amount) FILTER (WHERE refund_of_sale_id IS NOT NULL), 0) AS refunds
         FROM sales WHERE tenant_id = $1 AND ${onDay('created_at')}
         GROUP BY payment_method ORDER BY payment_method`,
        params
    )).rows;

    const lines = (await db.query(
        `SELECT CASE WHEN si.repair_ticket_id IS NOT NULL THEN 'repair_payments'
                     WHEN si.product_unit_id IS NOT NULL THEN 'phones'
                     ELSE 'products' END AS kind,
                COALESCE(SUM(si.quantity) FILTER (WHERE s.refund_of_sale_id IS NULL), 0) AS quantity,
                COALESCE(SUM(si.price_at_sale * si.quantity) FILTER (WHERE s.refund_of_sale_id IS NULL), 0) AS sold,
                COALESCE(SUM(si.price_at_sale * si.quantity) FILTER (WHERE s.refund_of_sale_id IS NOT NULL), 0) AS refunded,
                COALESCE(SUM(GREATEST(si.list_price - si.price_at_sale, 0) * si.quantity)
                         FILTER (WHERE s.refund_of_sale_id IS NULL AND si.list_price IS NOT NULL), 0) AS discounts
         FROM sale_items si JOIN sales s ON s.id = si.sale_id
         WHERE s.tenant_id = $1 AND ${onDay('s.created_at')}
         GROUP BY 1`,
        params
    )).rows;
    const kind = (k: string) => {
        const r = lines.find((l) => l.kind === k);
        return {
            quantity: Number(r?.quantity ?? 0),
            sold: fromCents(toCents(r?.sold)),
            refunded: fromCents(toCents(r?.refunded)),
            net: fromCents(toCents(r?.sold) + toCents(r?.refunded)),
        };
    };

    const salesSubtotalCents = sumCents(salesByMethod, 'subtotal');
    const salesTaxCents = sumCents(salesByMethod, 'tax');
    const salesTotalCents = sumCents(salesByMethod, 'total');

    // ---- carrier bill payments (voided ones don't count)
    const bills = (await db.query(
        `SELECT COALESCE(carrier_name, 'Other') AS carrier, COUNT(*) AS count,
                COALESCE(SUM(amount_paid), 0) AS bills, COALESCE(SUM(customer_fee), 0) AS fees,
                COALESCE(SUM(commission_amount), 0) AS commission,
                COUNT(*) FILTER (WHERE COALESCE(confirmation_number, '') = '') AS missing_confirmation
         FROM payment_history WHERE tenant_id = $1 AND status = 'Paid' AND ${onDay('paid_at')}
         GROUP BY 1 ORDER BY 1`,
        params
    )).rows;
    const billsByMethod = (await db.query(
        `SELECT COALESCE(payment_method, 'Other') AS payment_method, COUNT(*) AS count,
                COALESCE(SUM(amount_paid + customer_fee), 0) AS collected
         FROM payment_history WHERE tenant_id = $1 AND status = 'Paid' AND ${onDay('paid_at')}
         GROUP BY 1`,
        params
    )).rows;
    const voided = await db.query(
        `SELECT COUNT(*) AS count FROM payment_history WHERE tenant_id = $1 AND status = 'Voided' AND ${onDay('paid_at')}`,
        params
    );

    const billCents = sumCents(bills, 'bills');
    const feeCents = sumCents(bills, 'fees');
    const commissionCents = sumCents(bills, 'commission');

    // ---- by payment method (sales and bill payments together: what each method should add up to)
    const methods = new Map<string, { sales: number; bills: number }>();
    for (const r of salesByMethod) methods.set(r.payment_method, { sales: toCents(r.total), bills: 0 });
    for (const r of billsByMethod) {
        const m = methods.get(r.payment_method) ?? { sales: 0, bills: 0 };
        m.bills += toCents(r.collected);
        methods.set(r.payment_method, m);
    }
    const byMethod = [...methods.entries()]
        .map(([method, m]) => ({ method, sales: fromCents(m.sales), bill_payments: fromCents(m.bills), total: fromCents(m.sales + m.bills) }))
        .sort((a, b) => (isCash(b.method) ? 1 : 0) - (isCash(a.method) ? 1 : 0) || a.method.localeCompare(b.method));
    const cash = [...methods.entries()].filter(([m]) => isCash(m));
    const cashSalesCents = cash.reduce((s, [, m]) => s + m.sales, 0);
    const cashBillsCents = cash.reduce((s, [, m]) => s + m.bills, 0);

    // ---- by employee
    const people = (await db.query(
        `SELECT u.id, COALESCE(u.full_name, u.username) AS name,
                (SELECT COUNT(*) FROM sales s WHERE s.tenant_id = $1 AND s.user_id = u.id AND s.refund_of_sale_id IS NULL AND ${onDay('s.created_at')}) AS sale_count,
                (SELECT COALESCE(SUM(s.total_amount), 0) FROM sales s WHERE s.tenant_id = $1 AND s.user_id = u.id AND ${onDay('s.created_at')}) AS sales_total,
                (SELECT COUNT(*) FROM payment_history ph WHERE ph.tenant_id = $1 AND ph.user_id = u.id AND ph.status = 'Paid' AND ${onDay('ph.paid_at')}) AS bill_count,
                (SELECT COALESCE(SUM(ph.amount_paid + ph.customer_fee), 0) FROM payment_history ph WHERE ph.tenant_id = $1 AND ph.user_id = u.id AND ph.status = 'Paid' AND ${onDay('ph.paid_at')}) AS bills_collected
         FROM users u WHERE u.tenant_id = $1`,
        params
    )).rows
        .filter((r) => Number(r.sale_count) > 0 || Number(r.bill_count) > 0 || toCents(r.sales_total) !== 0)
        .map((r) => ({
            user_id: r.id,
            name: r.name,
            sale_count: Number(r.sale_count),
            sales_total: fromCents(toCents(r.sales_total)),
            bill_count: Number(r.bill_count),
            bills_collected: fromCents(toCents(r.bills_collected)),
        }))
        .sort((a, b) => b.sales_total + b.bills_collected - (a.sales_total + a.bills_collected));

    return {
        day,
        timezone,
        split: {
            store_money: fromCents(salesSubtotalCents + feeCents),   // sales after refunds, before tax, + bill fees
            sales_tax: fromCents(salesTaxCents),
            carrier_money: fromCents(billCents),
            commission_expected: fromCents(commissionCents),
        },
        sales: {
            count: salesByMethod.reduce((s, r) => s + Number(r.sale_count), 0),
            refund_count: salesByMethod.reduce((s, r) => s + Number(r.refund_count), 0),
            refunds: fromCents(sumCents(salesByMethod, 'refunds')),
            discounts: fromCents(sumCents(lines, 'discounts')),
            subtotal: fromCents(salesSubtotalCents),
            tax: fromCents(salesTaxCents),
            total: fromCents(salesTotalCents),
            phones: kind('phones'),
            products: kind('products'),
            repair_payments: kind('repair_payments'),
        },
        bill_payments: {
            count: bills.reduce((s, r) => s + Number(r.count), 0),
            voided_count: Number(voided.rows[0].count),
            bills: fromCents(billCents),
            fees: fromCents(feeCents),
            collected: fromCents(billCents + feeCents),
            commission: fromCents(commissionCents),
            missing_confirmation: bills.reduce((s, r) => s + Number(r.missing_confirmation), 0),
            by_carrier: bills.map((r) => ({
                carrier: r.carrier,
                count: Number(r.count),
                bills: fromCents(toCents(r.bills)),
                fees: fromCents(toCents(r.fees)),
                commission: fromCents(toCents(r.commission)),
            })),
        },
        by_method: byMethod,
        cash_in: { sales: fromCents(cashSalesCents), bill_payments: fromCents(cashBillsCents), total: fromCents(cashSalesCents + cashBillsCents) },
        by_employee: people,
    };
};

type Report = Awaited<ReturnType<typeof buildReport>>;

/** Everyone sees the money they handle; what the store earns from carriers needs "See costs, profit and commissions", per-person totals "See totals and history". */
const forRole = <T extends Partial<Report>>(report: T, actor: Actor): T => {
    const seesCommission = can(actor, 'money.costs') && actor.costsVisible !== false;
    if (seesCommission && manages(actor)) return report;
    const copy: any = structuredClone(report);
    if (!seesCommission && copy.split) delete copy.split.commission_expected;
    if (!seesCommission && copy.bill_payments) {
        delete copy.bill_payments.commission;
        copy.bill_payments.by_carrier = copy.bill_payments.by_carrier.map(({ commission, ...rest }: any) => rest);
    }
    if (!manages(actor)) delete copy.by_employee;
    return copy;
};

const CLOSE_SELECT = `
    SELECT dc.id, to_char(dc.business_day, 'YYYY-MM-DD') AS business_day, dc.opening_cash, dc.cash_out, dc.deposit, dc.expected_cash,
           dc.counted_cash, dc.over_short, dc.note, dc.closed_at, dc.updated_at, dc.totals,
           COALESCE(cu.full_name, cu.username) AS closed_by_name, COALESCE(uu.full_name, uu.username) AS updated_by_name
    FROM day_closes dc
    LEFT JOIN users cu ON cu.id = dc.closed_by
    LEFT JOIN users uu ON uu.id = dc.updated_by`;

const getClose = async (db: PoolClient, tenantId: string, day: string, lock = false) => {
    const res = await db.query(
        lock
            ? 'SELECT * FROM day_closes WHERE tenant_id = $1 AND business_day = $2 FOR UPDATE'
            : `${CLOSE_SELECT} WHERE dc.tenant_id = $1 AND dc.business_day = $2`,
        [tenantId, day]
    );
    return res.rows[0] ?? null;
};

/** GET: the day's report, the drawer, and the close if the day was closed */
export const getDayReport = async (db: PoolClient, actor: Actor, dayInput: unknown) => {
    const clock = await storeClock(db, actor.tenantId);
    const day = pickDay(dayInput, clock.today);
    const close = await getClose(db, actor.tenantId, day);
    const openingCents = close ? toCents(close.opening_cash) : await startingCashFor(db, actor.tenantId, day, clock);
    const preferences = { start_mode: clock.startMode, blind_close: clock.blind };
    const can_close = canClose(actor, !!close);

    // Blind close: people who can't see past days only count the drawer. No totals, so the count isn't steered by them.
    if (clock.blind && !manages(actor)) {
        return {
            day,
            timezone: clock.timezone,
            is_today: day === clock.today,
            blind: true,
            preferences,
            can_close,
            drawer: { starting_cash: fromCents(openingCents) },
            close: close && {
                id: close.id,
                opening_cash: Number(close.opening_cash),
                counted_cash: Number(close.counted_cash),
                deposit: Number(close.deposit),
                note: close.note,
                closed_at: close.closed_at,
                closed_by_name: close.closed_by_name,
            },
        };
    }

    const report = await buildReport(db, actor.tenantId, day, clock.timezone);
    const cashOutCents = close ? toCents(close.cash_out) : 0;
    const expectedCents = openingCents + toCents(report.cash_in.total) - cashOutCents;

    return forRole({
        ...report,
        is_today: day === clock.today,
        blind: false,
        preferences,
        can_close,
        drawer: {
            starting_cash: fromCents(openingCents),
            cash_in: report.cash_in.total,
            cash_out: fromCents(cashOutCents),
            expected: fromCents(expectedCents),
        },
        close: close && {
            id: close.id,
            opening_cash: Number(close.opening_cash),
            cash_out: Number(close.cash_out),
            deposit: Number(close.deposit),
            expected_cash: Number(close.expected_cash),
            counted_cash: Number(close.counted_cash),
            over_short: Number(close.over_short),
            note: close.note,
            closed_at: close.closed_at,
            closed_by_name: close.closed_by_name,
            updated_at: close.updated_at,
            updated_by_name: close.updated_by_name,
            // Something on the day changed after it was closed (e.g. a bill payment was voided)
            changed_since: toCents(close.expected_cash) !== expectedCents,
        },
    }, actor);
};

/**
 * Close the day: { counted_cash, opening_cash?, cash_out?, deposit?, note? }.
 * Closing needs "Close the day"; changing a closed day needs "Change a closed day".
 */
export const closeDay = async (db: PoolClient, actor: Actor, dayInput: unknown, body: any) => {
    const clock = await storeClock(db, actor.tenantId);
    const day = pickDay(dayInput ?? body?.day, clock.today);

    const existing = await getClose(db, actor.tenantId, day, true);
    if (existing && !can(actor, 'day.edit')) throw new HttpError(409, 'This day is already closed. Ask someone who can change a closed day.');
    if (!canClose(actor, !!existing)) throw new HttpError(403, 'Your role doesn\'t allow closing the day');

    if (body?.counted_cash === undefined || body?.counted_cash === null || body?.counted_cash === '') {
        throw new HttpError(400, 'Count the cash in the drawer and enter the total');
    }
    const countedCents = amountOrThrow(body.counted_cash, 'Counted cash');
    const openingCents = body?.opening_cash === undefined || body?.opening_cash === null || body?.opening_cash === ''
        ? (existing ? toCents(existing.opening_cash) : await startingCashFor(db, actor.tenantId, day, clock))
        : amountOrThrow(body.opening_cash, 'Starting cash');
    const cashOutCents = body?.cash_out === undefined || body?.cash_out === null || body?.cash_out === ''
        ? 0
        : amountOrThrow(body.cash_out, 'Cash paid out');
    const depositCents = body?.deposit === undefined || body?.deposit === null || body?.deposit === ''
        ? 0
        : amountOrThrow(body.deposit, 'Deposit');
    if (depositCents > countedCents) throw new HttpError(400, 'The deposit can\'t be more than the cash counted');
    const note = optionalText(body?.note, 'Note', 1000);
    if (cashOutCents > 0 && !note) throw new HttpError(400, 'Say what the cash paid out was for');

    const report = await buildReport(db, actor.tenantId, day, clock.timezone);
    const expectedCents = openingCents + toCents(report.cash_in.total) - cashOutCents;
    const values = [fromCents(openingCents), fromCents(cashOutCents), fromCents(expectedCents), fromCents(countedCents),
        fromCents(countedCents - expectedCents), note, JSON.stringify(report), actor.userId, fromCents(depositCents)];

    if (existing) {
        await db.query(
            `UPDATE day_closes SET opening_cash = $1, cash_out = $2, expected_cash = $3, counted_cash = $4, over_short = $5,
                    note = $6, totals = $7, updated_by = $8, deposit = $9, updated_at = NOW()
             WHERE id = $10 AND tenant_id = $11`,
            [...values, existing.id, actor.tenantId]
        );
    } else {
        await db.query(
            `INSERT INTO day_closes (opening_cash, cash_out, expected_cash, counted_cash, over_short, note, totals, closed_by,
                                     deposit, tenant_id, business_day)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)`,
            [...values, actor.tenantId, day]
        );
    }
    return getDayReport(db, actor, day);
};

/** Closed days, newest first (admins): ?from=&to= (default: the last 31 days) */
export const listCloses = async (db: PoolClient, tenantId: string, filters: { from?: unknown; to?: unknown }) => {
    const clock = await storeClock(db, tenantId);
    const to = optionalDay(filters.to, 'to') ?? clock.today;
    const from = optionalDay(filters.from, 'from')
        ?? new Date(Date.parse(`${to}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
    const res = await db.query(
        `${CLOSE_SELECT} WHERE dc.tenant_id = $1 AND dc.business_day BETWEEN $2 AND $3 ORDER BY dc.business_day DESC`,
        [tenantId, from, to]
    );
    return res.rows.map(({ totals, ...row }) => ({
        ...row,
        opening_cash: Number(row.opening_cash),
        cash_out: Number(row.cash_out),
        deposit: Number(row.deposit),
        expected_cash: Number(row.expected_cash),
        counted_cash: Number(row.counted_cash),
        over_short: Number(row.over_short),
        store_money: totals?.split?.store_money ?? null,
        carrier_money: totals?.split?.carrier_money ?? null,
        commission_expected: totals?.split?.commission_expected ?? null,
        sales_tax: totals?.split?.sales_tax ?? null,
    }));
};
