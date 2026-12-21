import type { NextFunction, Request, Response } from 'express';
import type { PoolClient } from 'pg';
import type { AuthRequest } from '../models/authRequest.interface.js';
import { pool } from '../config/database.js';
import { HttpError } from './httpError.js';
import { logError } from '../config/errorReporting.js';

export type RequestActor = { tenantId: string; userId: number; role: string };

export type TransactionHandler = (db: PoolClient, actor: RequestActor, req: AuthRequest) => Promise<unknown>;

// Runs a request handler in one database transaction and turns its result or error into a response.
// HttpError → its status and message; anything else → logged and answered with a generic 500.
export const inTransaction = (handler: TransactionHandler, successStatus = 200) =>
    async (req: AuthRequest, res: Response) => {
        if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
        const actor = { tenantId: req.user.tenant_id, userId: req.user.id, role: req.user.role };

        const db = await pool.connect();
        try {
            await db.query('BEGIN');
            const result = await handler(db, actor, req);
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
