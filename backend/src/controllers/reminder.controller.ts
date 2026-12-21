import { logError } from '../config/errorReporting.js';
import type { Request, Response } from 'express';
import type { AuthRequest } from '../models/authRequest.interface.js';
import { pool } from '../config/database.js';
import { HttpError } from '../utils/httpError.js';
import { inTransaction } from '../utils/transaction.js';
import { readUnsubscribeToken } from '../utils/unsubscribe.js';
import { listNotifications, outlook, preview, runForStore, sendTest, templateInfo } from '../services/reminder.service.js';

// Customer reminders. The rules live in services/reminder.service.ts; the settings in PUT /api/settings.

// Sending email happens outside a database transaction (a slow email server shouldn't hold one open)
const handle = (fn: (req: AuthRequest) => Promise<unknown>) => async (req: AuthRequest, res: Response) => {
    if (!req.user) return res.status(401).json({ error: 'Unauthorized' });
    try {
        res.json(await fn(req));
    } catch (err) {
        if (err instanceof HttpError) return res.status(err.status).json({ error: err.message });
        logError(`Request failed (${req.method} ${req.originalUrl}):`, err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

// GET /api/reminders?client_id=&repair_ticket_id=&subscription_id=&status=&kind=  (sent reminders, newest first)
const list = inTransaction((db, actor, req) => listNotifications(db, actor.tenantId, req.query as Record<string, unknown>));

// GET /api/reminders/outlook  (needs a role permission: see the route) what's due today and who can't be reached
const getOutlook = inTransaction((db, actor) => outlook(db, actor.tenantId));

// GET /api/reminders/templates  (needs a role permission: see the route) default wording and placeholders
const templates = inTransaction(async () => templateInfo());

// POST /api/reminders/preview  { kind, subject?, body? }  (needs a role permission: see the route)
const getPreview = inTransaction((db, actor, req) => preview(db, actor.tenantId, req.body));

// POST /api/reminders/run  (admins) send what's due now, even outside the send hours
const run = handle((req) => runForStore(req.user!.tenant_id, { force: true, sentBy: req.user!.id }));

// POST /api/reminders/test  { to, kind? }  (needs a role permission: see the route)
const test = handle((req) => sendTest(req.user!.tenant_id, req.user!.id, req.body));

// ---------- Public: the customer's unsubscribe link (no login) ----------

const tokenFrom = (req: Request) => readUnsubscribeToken(req.query['token'] ?? (req.body as any)?.token);

const storeAndClient = async (tenantId: string, clientId: number) => {
    const res = await pool.query(
        `SELECT t.store_name, c.email_opt_in FROM clients c JOIN tenants t ON t.id = c.tenant_id
         WHERE c.id = $1 AND c.tenant_id = $2`,
        [clientId, tenantId]
    );
    return res.rows[0] as { store_name: string; email_opt_in: boolean } | undefined;
};

// GET /api/public/unsubscribe?token=  whether this customer still gets emails (changes nothing, so link
// scanners in email apps can't unsubscribe anyone)
const unsubscribeStatus = async (req: Request, res: Response) => {
    const who = tokenFrom(req);
    const found = who && (await storeAndClient(who.tenantId, who.clientId));
    if (!found) return res.status(404).json({ error: 'This link is not valid.' });
    res.json({ store_name: found.store_name, subscribed: found.email_opt_in });
};

// POST /api/public/unsubscribe?token=  stops the emails (also the email apps' one-click unsubscribe)
const unsubscribe = async (req: Request, res: Response) => {
    const who = tokenFrom(req);
    const found = who && (await storeAndClient(who.tenantId, who.clientId));
    if (!who || !found) return res.status(404).json({ error: 'This link is not valid.' });
    await pool.query(
        `UPDATE clients SET email_opt_in = FALSE, email_opt_in_at = NOW(), consent_source = 'unsubscribe_link'
         WHERE id = $1 AND tenant_id = $2 AND email_opt_in`,
        [who.clientId, who.tenantId]
    );
    res.json({ store_name: found.store_name, subscribed: false });
};

export default { list, getOutlook, templates, getPreview, run, test, unsubscribeStatus, unsubscribe };
