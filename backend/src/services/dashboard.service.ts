import { can } from '../utils/transaction.js';
import type { PoolClient } from 'pg';
import { fromCents, toCents } from '../utils/money.js';
import { localDate } from '../utils/billCycle.js';
import { listDueAccounts } from './billPayment.service.js';

// ==========================================
// Home dashboard
// ==========================================
// Answers what someone at the counter asks first thing:
//   How is today going compared with a normal day?   → store money and sales today vs the same day last week
//   Who is waiting on us?                            → repairs ready for pickup, late repairs
//   Who should we call?                              → bills overdue and due soon (saved carrier accounts)
//   What do we need to reorder?                      → products at or below their minimum stock
//   What has been selling? (and the last 14 days)    → daily store money, top products for 30 days
// "Store money" is counted as in the end-of-day report: sales before tax, minus refunds, plus bill payment
// fees. Commission is for admins; with blind closing, staff don't see money totals either.

export type Actor = { tenantId: string; userId: number; role?: string; costsVisible?: boolean; permissions?: string[] };

const DAYS = 14;

export const getDashboard = async (db: PoolClient, actor: Actor) => {
    const { tenantId } = actor;
    const admin = can(actor, 'day.history');
    const settings = (await db.query(
        'SELECT timezone, blind_close, enabled_modules FROM store_settings WHERE tenant_id = $1',
        [tenantId]
    )).rows[0] ?? {};
    const tz: string = settings.timezone ?? 'America/New_York';
    const today = localDate(tz);
    const showMoney = admin || settings.blind_close !== true;
    const modules = settings.enabled_modules ?? {};

    // ---- the last 14 days, one row per day in the store's time zone
    const days = (await db.query(
        `WITH days AS (
             SELECT d::date AS day FROM generate_series($2::date - ($4::int - 1), $2::date, '1 day') AS d
         ),
         s AS (
             SELECT (created_at AT TIME ZONE $3)::date AS day,
                    SUM(subtotal) AS subtotal,
                    COUNT(*) FILTER (WHERE refund_of_sale_id IS NULL) AS sales
             FROM sales
             WHERE tenant_id = $1 AND created_at >= ($2::date - ($4::int - 1))::timestamp AT TIME ZONE $3
             GROUP BY 1
         ),
         b AS (
             SELECT (paid_at AT TIME ZONE $3)::date AS day,
                    SUM(customer_fee) AS fees, SUM(amount_paid) AS carrier, SUM(commission_amount) AS commission,
                    COUNT(*) AS bills
             FROM payment_history
             WHERE tenant_id = $1 AND status = 'Paid' AND paid_at >= ($2::date - ($4::int - 1))::timestamp AT TIME ZONE $3
             GROUP BY 1
         )
         SELECT to_char(days.day, 'YYYY-MM-DD') AS day,
                COALESCE(s.subtotal, 0) AS subtotal, COALESCE(s.sales, 0) AS sales,
                COALESCE(b.fees, 0) AS fees, COALESCE(b.carrier, 0) AS carrier,
                COALESCE(b.commission, 0) AS commission, COALESCE(b.bills, 0) AS bills
         FROM days LEFT JOIN s ON s.day = days.day LEFT JOIN b ON b.day = days.day
         ORDER BY days.day`,
        [tenantId, today, tz, DAYS]
    )).rows.map((r) => ({
        day: r.day as string,
        store_money_cents: toCents(r.subtotal) + toCents(r.fees),
        sales: Number(r.sales),
        bill_payments: Number(r.bills),
        carrier_money_cents: toCents(r.carrier),
        commission_cents: toCents(r.commission),
    }));
    const todayRow = days[days.length - 1]!;
    const lastWeek = days[days.length - 8] ?? null;

    // ---- commission this month (admins)
    const month = can(actor, 'money.costs') && actor.costsVisible !== false
        ? (await db.query(
            `SELECT COALESCE(SUM(commission_amount), 0) AS commission, COUNT(*) AS count
             FROM payment_history
             WHERE tenant_id = $1 AND status = 'Paid'
               AND paid_at >= (date_trunc('month', $2::date))::timestamp AT TIME ZONE $3`,
            [tenantId, today, tz]
        )).rows[0]
        : null;

    // ---- repairs
    const repairsOn = modules.repairs !== false;
    const ready = repairsOn
        ? (await db.query(
            `SELECT rt.id, rt.ticket_number, c.full_name AS client_name, c.phone_number AS client_phone,
                    NULLIF(TRIM(CONCAT_WS(' ', d.manufacturer, d.model)), '') AS device_label,
                    (rt.charge_amount - rt.amount_paid) AS balance, rt.completed_at,
                    GREATEST(0, ($2::date - (rt.completed_at AT TIME ZONE 'UTC' AT TIME ZONE $3)::date)) AS days_waiting
             FROM repair_tickets rt
             JOIN clients c ON c.id = rt.client_id AND c.tenant_id = rt.tenant_id
             LEFT JOIN client_devices d ON d.id = rt.device_id AND d.tenant_id = rt.tenant_id
             WHERE rt.tenant_id = $1 AND rt.status = 'Done'
             ORDER BY rt.completed_at ASC NULLS LAST`,
            [tenantId, today, tz]
        )).rows
        : [];
    const repairCounts = repairsOn
        ? (await db.query(
            `SELECT COUNT(*) FILTER (WHERE status IN ('Intake', 'In Progress', 'Waiting for Parts')) AS in_progress,
                    COUNT(*) FILTER (WHERE status = 'Waiting for Parts') AS waiting_parts,
                    COUNT(*) FILTER (WHERE status IN ('Intake', 'In Progress', 'Waiting for Parts')
                                     AND promised_at IS NOT NULL AND promised_at < NOW()) AS late
             FROM repair_tickets WHERE tenant_id = $1`,
            [tenantId]
        )).rows[0]
        : { in_progress: 0, waiting_parts: 0, late: 0 };

    // ---- bills to call about
    const billsOn = modules.bill_payments !== false;
    const due = billsOn ? await listDueAccounts(db, tenantId) : [];

    // ---- stock
    const lowStock = (await db.query(
        `SELECT id, name, barcode, stock_quantity, min_stock_level
         FROM products
         WHERE tenant_id = $1 AND is_active AND COALESCE(min_stock_level, 0) > 0 AND stock_quantity <= min_stock_level
         ORDER BY (stock_quantity::float / NULLIF(min_stock_level, 0)) ASC, name
         LIMIT 50`,
        [tenantId]
    )).rows;

    const topProducts = (await db.query(
        `SELECT COALESCE(p.name, si.description) AS name, SUM(si.quantity)::int AS quantity,
                SUM(si.price_at_sale * si.quantity) AS sold
         FROM sale_items si
         JOIN sales s ON s.id = si.sale_id AND s.tenant_id = si.tenant_id
         LEFT JOIN products p ON p.id = si.product_id
         WHERE si.tenant_id = $1 AND s.refund_of_sale_id IS NULL AND si.repair_ticket_id IS NULL
           AND s.created_at >= ($2::date - 29)::timestamp AT TIME ZONE $3
         GROUP BY 1 ORDER BY 2 DESC, 3 DESC LIMIT 5`,
        [tenantId, today, tz]
    )).rows;

    const closed = (await db.query(
        'SELECT closed_at FROM day_closes WHERE tenant_id = $1 AND business_day = $2',
        [tenantId, today]
    )).rows[0] ?? null;

    const money = (cents: number) => (showMoney ? fromCents(cents) : null);

    return {
        today,
        timezone: tz,
        show_money: showMoney,
        is_admin: admin,
        day_closed_at: closed?.closed_at ?? null,
        today_summary: {
            store_money: money(todayRow.store_money_cents),
            store_money_last_week: lastWeek ? money(lastWeek.store_money_cents) : null,
            sales: todayRow.sales,
            sales_last_week: lastWeek?.sales ?? null,
            bill_payments: todayRow.bill_payments,
            carrier_money: money(todayRow.carrier_money_cents),
        },
        commission_this_month: month ? { amount: fromCents(toCents(month.commission)), payments: Number(month.count) } : null,
        days: days.map((d) => ({
            day: d.day,
            store_money: money(d.store_money_cents),
            sales: d.sales,
            bill_payments: d.bill_payments,
        })),
        repairs: repairsOn
            ? {
                ready_count: ready.length,
                in_progress: Number(repairCounts.in_progress),
                waiting_parts: Number(repairCounts.waiting_parts),
                late: Number(repairCounts.late),
                ready: ready.slice(0, 8).map((r) => ({
                    id: r.id, ticket_number: r.ticket_number, client_name: r.client_name, client_phone: r.client_phone,
                    device_label: r.device_label, balance: fromCents(toCents(r.balance)), days_waiting: Number(r.days_waiting),
                })),
            }
            : null,
        bills: billsOn
            ? {
                overdue_count: due.filter((a: any) => a.status === 'overdue').length,
                due_soon_count: due.filter((a: any) => a.status === 'due_soon').length,
                accounts: due.slice(0, 8).map((a: any) => ({
                    id: a.id, client_id: a.client_id, client_name: a.client_name, client_phone: a.client_phone,
                    carrier: a.carrier, account_number: a.account_number, plan_amount: Number(a.plan_amount ?? 0),
                    status: a.status, next_due_date: a.next_due_date, days_until_due: a.days_until_due, days_overdue: a.days_overdue,
                })),
            }
            : null,
        low_stock: { count: lowStock.length, items: lowStock.slice(0, 8) },
        top_products: topProducts.map((p) => ({ name: p.name, quantity: p.quantity, sold: showMoney ? fromCents(toCents(p.sold)) : null })),
    };
};
