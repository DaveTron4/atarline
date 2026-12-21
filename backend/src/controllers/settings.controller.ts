import { logError } from '../config/errorReporting.js';
import type { Response } from 'express';
import type { AuthRequest } from '../models/authRequest.interface.js';
import { pool } from '../config/database.js';
import { isValidTimeZone } from '../utils/billCycle.js';
import { validateTemplates } from '../utils/reminderTemplates.js';

// ==========================================
// Store settings
// ==========================================
// Per-store configuration. Each store chooses how it works; defaults live in the migrations.
// The response also includes the store's profile (name, address...) used on receipts and claim slips.

export const MODULE_KEYS = ['repairs', 'bill_payments', 'serialized_inventory', 'trade_ins'] as const;

const SETTINGS_COLUMNS = 'receipt_paper_width_mm, receipt_footer, payment_methods, enabled_modules, repair_terms, ' +
    'timezone, bill_receipt_note, bill_due_soon_days, drawer_starting_cash, drawer_start_mode, day_close_by, blind_close, ' +
    'reminders_enabled, reminder_bill_due, reminder_bill_due_days, reminder_bill_overdue, reminder_bill_overdue_days, ' +
    'reminder_repair_ready, reminder_send_from, reminder_send_until, reminder_reply_to, reminder_templates, ' +
    'brand_primary, brand_accent, brand_alert, label_format, label_show_price, updated_at';

// Reminder settings, the store's colors and its product labels: column → how to check the value. Only the ones sent are changed.
const LABEL_FORMATS = ['roll_2x1', 'roll_225x125', 'sheet_5160'];
const REMINDER_FIELDS: Record<string, (v: unknown) => string | null> = {
    label_format: (v) => (typeof v === 'string' && LABEL_FORMATS.includes(v) ? null : `must be one of: ${LABEL_FORMATS.join(', ')}`),
    label_show_price: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    reminders_enabled: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    reminder_bill_due: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    reminder_bill_overdue: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    reminder_repair_ready: (v) => (typeof v === 'boolean' ? null : 'must be true or false'),
    reminder_bill_due_days: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 14 ? null : 'must be a whole number from 0 to 14'),
    reminder_bill_overdue_days: (v) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 30 ? null : 'must be a whole number from 1 to 30'),
    reminder_send_from: (v) => (Number.isInteger(v) && (v as number) >= 0 && (v as number) <= 23 ? null : 'must be an hour from 0 to 23'),
    reminder_send_until: (v) => (Number.isInteger(v) && (v as number) >= 1 && (v as number) <= 24 ? null : 'must be an hour from 1 to 24'),
    reminder_reply_to: (v) =>
        v === null || v === '' || (typeof v === 'string' && v.length <= 100 && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim()))
            ? null : 'must be an email address',
    reminder_templates: (v) => validateTemplates(v),
    // The store's colors (#RRGGBB)
    brand_primary: (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? null : 'must be a color like #1E8BF0'),
    brand_accent: (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? null : 'must be a color like #DEF01D'),
    brand_alert: (v) => (typeof v === 'string' && /^#[0-9a-fA-F]{6}$/.test(v) ? null : 'must be a color like #F0281D'),
};

// The store's own details (tenants table), with their maximum lengths
const STORE_PROFILE_FIELDS = {
    store_name: 255,
    contact_email: 100,
    contact_phone: 20,
    address_line1: 255,
    address_city: 100,
    address_state: 100,
    address_zip: 20,
} as const;
type ProfileField = keyof typeof STORE_PROFILE_FIELDS;

const getStoreProfile = async (tenantId: string) => {
    const result = await pool.query(
        `SELECT ${Object.keys(STORE_PROFILE_FIELDS).join(', ')}, subdomain AS store_id, tax_rate, currency
         FROM tenants WHERE id = $1`,
        [tenantId]
    );
    return result.rows[0] ?? null;
};

// GET /api/settings — any logged-in user (checkout and receipts need these)
const getSettings = async (req: AuthRequest, res: Response) => {
    try {
        if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

        const result = await pool.query(
            `SELECT ${SETTINGS_COLUMNS} FROM store_settings WHERE tenant_id = $1`,
            [req.user.tenant_id]
        );
        if (result.rows.length === 0) return res.status(404).json({ error: 'Store settings not found' });

        res.json({ ...result.rows[0], store: await getStoreProfile(req.user.tenant_id) });
    } catch (err) {
        logError('Error fetching store settings:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

// Returns an error message, or null if the update is valid
const validateSettings = (body: any): string | null => {
    const { receipt_paper_width_mm, receipt_footer, payment_methods, enabled_modules, repair_terms, store,
            timezone, bill_receipt_note, bill_due_soon_days } = body;

    if (body.tax_rate !== undefined &&
        (typeof body.tax_rate !== 'number' || !Number.isFinite(body.tax_rate) || body.tax_rate < 0 || body.tax_rate > 0.25)) {
        return 'tax_rate must be a fraction from 0 to 0.25 (e.g. 0.08 for 8%)';
    }
    if (body.drawer_starting_cash !== undefined &&
        (typeof body.drawer_starting_cash !== 'number' || !Number.isFinite(body.drawer_starting_cash) ||
         body.drawer_starting_cash < 0 || body.drawer_starting_cash > 100000)) {
        return 'drawer_starting_cash must be an amount of 0 or more';
    }
    if (body.drawer_start_mode !== undefined && !['fixed', 'carry_over'].includes(body.drawer_start_mode)) {
        return "drawer_start_mode must be 'fixed' or 'carry_over'";
    }
    // day_close_by is no longer used (who can close the day is part of each role, migration 015); kept so older apps can still save
    if (body.day_close_by !== undefined && !['anyone', 'admins'].includes(body.day_close_by)) {
        return "day_close_by must be 'anyone' or 'admins'";
    }
    if (body.blind_close !== undefined && typeof body.blind_close !== 'boolean') return 'blind_close must be true or false';
    for (const [field, check] of Object.entries(REMINDER_FIELDS)) {
        if (body[field] === undefined) continue;
        const problem = check(body[field]);
        if (problem) return `${field} ${problem}`;
    }
    const from = body.reminder_send_from, until = body.reminder_send_until;
    if (Number.isInteger(from) && Number.isInteger(until) && from === until % 24) return 'The send hours must not start and end at the same time';
    if (timezone !== undefined && !isValidTimeZone(timezone)) return 'timezone must be a time zone like America/New_York';
    if (bill_receipt_note !== undefined && bill_receipt_note !== null &&
        (typeof bill_receipt_note !== 'string' || bill_receipt_note.length > 500)) {
        return 'bill_receipt_note must be text of at most 500 characters';
    }
    if (bill_due_soon_days !== undefined &&
        (!Number.isInteger(bill_due_soon_days) || bill_due_soon_days < 0 || bill_due_soon_days > 14)) {
        return 'bill_due_soon_days must be a whole number from 0 to 14';
    }

    if (receipt_paper_width_mm !== undefined && ![58, 80].includes(receipt_paper_width_mm)) {
        return 'receipt_paper_width_mm must be 58 or 80';
    }
    if (receipt_footer !== undefined && receipt_footer !== null &&
        (typeof receipt_footer !== 'string' || receipt_footer.length > 500)) {
        return 'receipt_footer must be text of at most 500 characters';
    }
    if (repair_terms !== undefined && repair_terms !== null &&
        (typeof repair_terms !== 'string' || repair_terms.length > 2000)) {
        return 'repair_terms must be text of at most 2000 characters';
    }
    if (payment_methods !== undefined) {
        if (!Array.isArray(payment_methods) || payment_methods.length === 0 || payment_methods.length > 20) {
            return 'payment_methods must be a list of 1 to 20 names';
        }
        const names = payment_methods.map((m: unknown) => (typeof m === 'string' ? m.trim() : ''));
        if (names.some((n: string) => n.length === 0 || n.length > 50)) return 'Each payment method needs a name (max 50 characters)';
        if (new Set(names).size !== names.length) return 'Payment methods must not repeat';
    }
    if (enabled_modules !== undefined) {
        if (typeof enabled_modules !== 'object' || enabled_modules === null || Array.isArray(enabled_modules)) {
            return 'enabled_modules must be an object';
        }
        for (const [key, value] of Object.entries(enabled_modules)) {
            if (!(MODULE_KEYS as readonly string[]).includes(key)) return `Unknown module "${key}"`;
            if (typeof value !== 'boolean') return `Module "${key}" must be true or false`;
        }
    }
    if (store !== undefined) {
        if (typeof store !== 'object' || store === null || Array.isArray(store)) return 'store must be an object';
        for (const [key, value] of Object.entries(store)) {
            if (!(key in STORE_PROFILE_FIELDS)) return `Unknown store field "${key}"`;
            if (value !== null && typeof value !== 'string') return `${key} must be text`;
            if (typeof value === 'string' && value.length > STORE_PROFILE_FIELDS[key as ProfileField]) return `${key} is too long`;
        }
        if ('store_name' in store && !String(store.store_name ?? '').trim()) return 'store_name cannot be empty';
    }
    return null;
};

// PUT /api/settings — "Store settings". Send only the fields to change.
const updateSettings = async (req: AuthRequest, res: Response) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });

    const error = validateSettings(req.body || {});
    if (error) return res.status(400).json({ error });

    const { receipt_paper_width_mm, receipt_footer, payment_methods, enabled_modules, repair_terms, store,
            timezone, bill_receipt_note, bill_due_soon_days } = req.body;

    const db = await pool.connect();
    try {
        await db.query('BEGIN');
        const result = await db.query(
            `UPDATE store_settings SET
                receipt_paper_width_mm = COALESCE($1, receipt_paper_width_mm),
                receipt_footer = CASE WHEN $2::boolean THEN $3 ELSE receipt_footer END,
                payment_methods = COALESCE($4::jsonb, payment_methods),
                -- merged, so changing one module leaves the others as they were
                enabled_modules = enabled_modules || COALESCE($5::jsonb, '{}'::jsonb),
                repair_terms = CASE WHEN $6::boolean THEN $7 ELSE repair_terms END,
                timezone = COALESCE($9, timezone),
                bill_receipt_note = CASE WHEN $10::boolean THEN $11 ELSE bill_receipt_note END,
                bill_due_soon_days = COALESCE($12, bill_due_soon_days),
                drawer_starting_cash = COALESCE($13, drawer_starting_cash),
                drawer_start_mode = COALESCE($14, drawer_start_mode),
                day_close_by = COALESCE($15, day_close_by),
                blind_close = COALESCE($16, blind_close),
                updated_at = CURRENT_TIMESTAMP
             WHERE tenant_id = $8
             RETURNING ${SETTINGS_COLUMNS}`,
            [
                receipt_paper_width_mm ?? null,
                receipt_footer !== undefined,
                receipt_footer ?? null,
                payment_methods ? JSON.stringify(payment_methods.map((m: string) => m.trim())) : null,
                enabled_modules ? JSON.stringify(enabled_modules) : null,
                repair_terms !== undefined,
                repair_terms ?? null,
                req.user.tenant_id,
                timezone ?? null,
                bill_receipt_note !== undefined,
                bill_receipt_note ?? null,
                bill_due_soon_days ?? null,
                req.body.drawer_starting_cash === undefined ? null : Math.round(req.body.drawer_starting_cash * 100) / 100,
                req.body.drawer_start_mode ?? null,
                req.body.day_close_by ?? null,
                req.body.blind_close ?? null,
            ]
        );

        // Reminder settings: only the fields sent are changed. Column names come from the fixed list above.
        const reminderEntries = Object.keys(REMINDER_FIELDS).filter((f) => req.body[f] !== undefined);
        let row = result.rows[0];
        if (row && reminderEntries.length > 0) {
            const values = reminderEntries.map((f) => {
                const v = req.body[f];
                if (f === 'reminder_templates') return JSON.stringify(v);
                if (f === 'reminder_reply_to') return typeof v === 'string' && v.trim() ? v.trim() : null;
                if (f.startsWith('brand_')) return String(v).toUpperCase();
                return v;
            });
            const updated = await db.query(
                `UPDATE store_settings SET ${reminderEntries.map((f, i) => `${f} = $${i + 1}`).join(', ')}
                 WHERE tenant_id = $${values.length + 1} RETURNING ${SETTINGS_COLUMNS}`,
                [...values, req.user.tenant_id]
            );
            row = updated.rows[0];
        }

        // Store profile: only the fields sent are changed. Column names come from the fixed list above.
        const profileEntries = Object.entries(store ?? {}) as Array<[ProfileField, string | null]>;
        if (profileEntries.length > 0) {
            const sets = profileEntries.map(([key], i) => `${key} = $${i + 1}`);
            const values = profileEntries.map(([, value]) => (typeof value === 'string' ? value.trim() || null : null));
            await db.query(
                `UPDATE tenants SET ${sets.join(', ')}, updated_at = NOW() WHERE id = $${values.length + 1}`,
                [...values, req.user.tenant_id]
            );
        }
        // Sales tax lives on the store (tenants), rounded to 4 decimals like the column
        if (req.body.tax_rate !== undefined) {
            await db.query('UPDATE tenants SET tax_rate = $1, updated_at = NOW() WHERE id = $2',
                [Math.round(req.body.tax_rate * 10000) / 10000, req.user.tenant_id]);
        }
        await db.query('COMMIT');

        if (!row) return res.status(404).json({ error: 'Store settings not found' });
        res.json({ ...row, store: await getStoreProfile(req.user.tenant_id) });
    } catch (err) {
        await db.query('ROLLBACK');
        logError('Error updating store settings:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    } finally {
        db.release();
    }
};

export default { getSettings, updateSettings };
