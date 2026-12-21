import type { NextFunction, Request, Response } from 'express';
import type { PoolClient } from 'pg';
import type { AuthRequest } from '../models/authRequest.interface.js';
import { pool } from '../config/database.js';
import { HttpError } from './httpError.js';
import { logError } from '../config/errorReporting.js';
import { ALL_PERMISSIONS, type Permission } from '../config/permissions.js';

export type RequestActor = { tenantId: string; userId: number; role: string; costsVisible?: boolean; permissions?: string[] };

/** The login's role allows this (Owners and the superadmin can do everything) */
export const can = (actor: { role?: string; permissions?: string[] }, permission: Permission) =>
    actor.role === 'superadmin' || !!actor.permissions?.includes(permission);

/**
 * No one gives out more than they have: a role, or a login's role, can only be given, changed or managed by
 * someone whose own role has all of its permissions (so only Owners manage Owners).
 */
export const canGrant = (actor: { role?: string; permissions?: string[] }, permissions: readonly string[], isOwner = false) =>
    actor.role === 'superadmin' || (isOwner ? ALL_PERMISSIONS : permissions).every((p) => actor.permissions?.includes(p));

export type TransactionHandler = (db: PoolClient, actor: RequestActor, req: AuthRequest) => Promise<unknown>;

// What the store pays and earns: only admins get these. They're taken out of every answer to staff here,
// so a new route can't send them by mistake (hiding them in the app isn't enough: the browser still gets them).
// An admin with a cost PIN gets them only after typing it (middleware/auth.middleware.ts).
const ADMIN_ONLY_FIELDS = new Set([
    'cost', 'unit_cost', 'parts_cost', 'commission_amount', 'commission_type', 'commission_value', 'commission', 'commission_expected',
]);
// What can't be changed without seeing it: a locked admin's save keeps the current cost (fields not sent keep their value)
const COST_INPUT_FIELDS = ['cost', 'commission_type', 'commission_value'];


/** Thrown by admin pages that are all about money earned (the commission report) while costs are locked */
export const requireCostsVisible = (actor: RequestActor) => {
    if (actor.costsVisible === false) throw new HttpError(403, 'Type your cost PIN to see this.');
};

export const withoutCosts = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.map(withoutCosts);
    if (value && typeof value === 'object' && !(value instanceof Date)) {
        return Object.fromEntries(
            Object.entries(value).filter(([key]) => !ADMIN_ONLY_FIELDS.has(key)).map(([key, v]) => [key, withoutCosts(v)])
        );
    }
    return value;
};

// Runs a request handler in one database transaction and turns its result or error into a response.
// HttpError → its status and message; anything else → logged and answered with a generic 500.
export const inTransaction = (handler: TransactionHandler, successStatus = 200) =>
    async (req: AuthRequest, res: Response) => {
        if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
        const permissions = req.user.permissions ?? [];
        const costsVisible = req.user.costs_visible ?? permissions.includes('money.costs');
        const actor = { tenantId: req.user.tenant_id, userId: req.user.id, role: req.user.role, costsVisible, permissions };
        if (!costsVisible && req.body && typeof req.body === 'object' && !Array.isArray(req.body)) {
            for (const field of COST_INPUT_FIELDS) delete req.body[field];
        }

        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            const result = await handler(db, actor, req);
            await db.query('COMMIT');
            return res.status(successStatus).json(costsVisible ? result : withoutCosts(result));
        } catch (err) {
            await db.query('ROLLBACK');
            if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
            logError(`Request failed (${req.method} ${req.baseUrl}${req.route?.path ?? ''}):`, err, {
                route: `${req.method} ${req.baseUrl}${req.route?.path ?? ''}`,
                tenantId: req.user?.tenant_id,
                userId: req.user?.id,
            });
            return res.status(500).json({ error: 'Internal Server Error' });
        } finally {
            db.release();
        }
    };

// Same as inTransaction for pages used without logging in ("Forgot your password?"): no actor.
export const inPublicTransaction = (handler: (db: PoolClient, req: AuthRequest) => Promise<unknown>, successStatus = 200) =>
    async (req: AuthRequest, res: Response) => {
        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            const result = await handler(db, req);
            await db.query('COMMIT');
            return res.status(successStatus).json(result);
        } catch (err) {
            await db.query('ROLLBACK');
            if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
            logError(`Request failed (${req.method} ${req.baseUrl}${req.route?.path ?? ''}):`, err, {
                route: `${req.method} ${req.baseUrl}${req.route?.path ?? ''}`,
                tenantId: req.user?.tenant_id,
                userId: req.user?.id,
            });
            return res.status(500).json({ error: 'Internal Server Error' });
        } finally {
            db.release();
        }
    };

/** The :id route parameter as a positive whole number, or a 404. */
export const idParam = (req: AuthRequest, name = 'id'): number => {
    const n = Number(req.params[name]);
    if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) throw new HttpError(404, 'Not found');
    return n;
};

/**
 * For router.param: an ID in the path that isn't a positive whole number answers 404 before the handler runs,
 * so "/clients/abc" is "not found" rather than a database error (and an error alert).
 */
export const requireNumericId = (req: Request, res: Response, next: NextFunction, value: string) => {
    const n = Number(value);
    if (!Number.isInteger(n) || n <= 0 || n > 2_147_483_647) return res.status(404).json({ error: 'Not found' });
    next();
};
