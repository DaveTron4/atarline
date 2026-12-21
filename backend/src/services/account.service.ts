import crypto from 'node:crypto';
import bcrypt from 'bcrypt';
import type { PoolClient } from 'pg';
import { HttpError } from '../utils/httpError.js';
import { optionalText, requiredText } from '../utils/validate.js';
import type { RequestActor } from '../utils/transaction.js';

// ==========================================
// Logins: passwords, password resets, and the store's list of logins
// ==========================================
// Changing a password (any way) sets users.password_changed_at, which ends every login issued before it
// (see middleware/auth.middleware.ts). It's set from this server's clock (new Date(), not the database's
// NOW()) because login tokens are stamped with this server's clock too. Turning a login off sets users.disabled_at.

export const BCRYPT_ROUNDS = 10;
const RESET_LINK_MINUTES = 60;
/** One email per account per this many minutes, however often "Forgot your password?" is pressed */
const RESET_EMAIL_GAP_MINUTES = 2;

const EMAIL_PATTERN = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

// ---------- Input checks ----------

/** At least 8 characters; at most 72 bytes (bcrypt ignores anything longer). */
export const passwordOrThrow = (value: unknown, field = 'Password'): string => {
    if (typeof value !== 'string' || value.length < 8) throw new HttpError(400, `${field} must be at least 8 characters`);
    if (Buffer.byteLength(value, 'utf8') > 72) throw new HttpError(400, `${field} is too long (72 characters at most)`);
    if (value.trim() === '') throw new HttpError(400, `${field} can't be only spaces`);
    return value;
};

export const optionalEmail = (value: unknown): string | null => {
    const email = optionalText(value, 'Email', 100);
    if (email && !EMAIL_PATTERN.test(email)) throw new HttpError(400, 'That email address doesn\'t look right');
    return email ? email.toLowerCase() : null;
};

const usernameOrThrow = (value: unknown): string => {
    const name = requiredText(value, 'Username', 50);
    if (/\s/.test(name)) throw new HttpError(400, 'Username can\'t have spaces');
    return name;
};

const roleOrThrow = (value: unknown): 'admin' | 'employee' => {
    if (value === undefined || value === null || value === '') return 'employee';
    if (value === 'admin' || value === 'employee') return value;
    throw new HttpError(400, 'Role must be admin or employee');
};

const hashToken = (token: string) => crypto.createHash('sha256').update(token).digest('hex');

/** Turns Postgres "already exists" errors into a readable 400. */
const uniqueOrThrow = (err: unknown): never => {
    const e = err as { code?: string; constraint?: string };
    if (e.code === '23505') {
        if (e.constraint?.includes('email')) throw new HttpError(400, 'Another login at this store already uses that email');
        throw new HttpError(400, 'That username is already taken at this store');
    }
    throw err;
};

// ---------- The store's logins (admins) ----------

export type StoreUser = {
    id: number;
    tenant_id: string;
    username: string;
    full_name: string | null;
    email: string | null;
    role: string;
    created_at: string;
    disabled_at: string | null;
};

const USER_COLUMNS = 'id, tenant_id, username, full_name, email, role, created_at, disabled_at';

/** A login an admin may manage: in their store (any store for the superadmin), never the superadmin. */
const managedUser = async (db: PoolClient, actor: RequestActor, id: number) => {
    const all = actor.role === 'superadmin';
    const r = await db.query(
        `SELECT ${USER_COLUMNS} FROM users WHERE id = $1 AND ($2::boolean OR tenant_id = $3) FOR UPDATE`,
        [id, all, actor.tenantId]
    );
    const user = r.rows[0] as StoreUser | undefined;
    if (!user || user.role === 'superadmin') throw new HttpError(404, 'Login not found');
    return user;
};

/** Stops the change if it would leave the store with no admin who can log in. */
const keepAnAdmin = async (db: PoolClient, user: StoreUser) => {
    const r = await db.query(
        `SELECT COUNT(*)::int AS n FROM users
         WHERE tenant_id = $1 AND role = 'admin' AND disabled_at IS NULL AND id <> $2`,
        [user.tenant_id, user.id]
    );
    if (r.rows[0].n === 0) throw new HttpError(400, 'The store needs at least one admin who can log in');
};

export const createUser = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const tenantId = actor.role === 'superadmin' ? requiredText(body.tenant_id, 'Store', 100) : actor.tenantId;
    const username = usernameOrThrow(body.username);
    const password = passwordOrThrow(body.password);
    const fullName = optionalText(body.full_name ?? body.fullName, 'Name', 100);
    const email = optionalEmail(body.email);
    const role = roleOrThrow(body.role);

    const hash = await bcrypt.hash(password, BCRYPT_ROUNDS);
    try {
        const r = await db.query(
            `INSERT INTO users (tenant_id, username, password_hash, full_name, email, role)
             VALUES ($1, $2, $3, $4, $5, $6) RETURNING ${USER_COLUMNS}`,
            [tenantId, username, hash, fullName, email, role]
        );
        return r.rows[0] as StoreUser;
    } catch (err) {
        return uniqueOrThrow(err);
    }
};

/** Name, email and role. Admins can't change their own role, so a store can't lock itself out. */
export const updateUser = async (db: PoolClient, actor: RequestActor, id: number, body: Record<string, unknown>) => {
    const user = await managedUser(db, actor, id);
    const fullName = body.full_name !== undefined ? optionalText(body.full_name, 'Name', 100) : user.full_name;
    const email = body.email !== undefined ? optionalEmail(body.email) : user.email;
    const role = body.role !== undefined ? roleOrThrow(body.role) : (user.role as 'admin' | 'employee');

    if (role !== user.role) {
        if (user.id === actor.userId) throw new HttpError(400, 'You can\'t change your own role. Ask another admin.');
        if (user.role === 'admin' && !user.disabled_at) await keepAnAdmin(db, user);
    }
    try {
        const r = await db.query(
            `UPDATE users SET full_name = $2, email = $3, role = $4 WHERE id = $1 RETURNING ${USER_COLUMNS}`,
            [user.id, fullName, email, role]
        );
        return r.rows[0] as StoreUser;
    } catch (err) {
        return uniqueOrThrow(err);
    }
};

/** An admin sets a new password for someone (no email needed). Logs that person out everywhere. */
export const setUserPassword = async (db: PoolClient, actor: RequestActor, id: number, body: Record<string, unknown>) => {
    const user = await managedUser(db, actor, id);
    if (user.id === actor.userId) throw new HttpError(400, 'To change your own password, use My account');
    const hash = await bcrypt.hash(passwordOrThrow(body.password, 'New password'), BCRYPT_ROUNDS);
    await db.query('UPDATE users SET password_hash = $2, password_changed_at = $3 WHERE id = $1', [user.id, hash, new Date()]);
    await db.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    return { ok: true };
};

/** Turn someone's login off (they left) or back on. Their sales and history stay. */
export const setUserDisabled = async (db: PoolClient, actor: RequestActor, id: number, disabled: boolean) => {
    const user = await managedUser(db, actor, id);
    if (user.id === actor.userId) throw new HttpError(400, 'You can\'t turn off your own login');
    if (disabled && user.role === 'admin' && !user.disabled_at) await keepAnAdmin(db, user);
    const r = await db.query(
        `UPDATE users SET disabled_at = ${disabled ? 'COALESCE(disabled_at, NOW())' : 'NULL'}
         WHERE id = $1 RETURNING ${USER_COLUMNS}`,
        [user.id]
    );
    if (disabled) await db.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [user.id]);
    return r.rows[0] as StoreUser;
};

// ---------- My account ----------

const loadSelf = async (db: PoolClient, actor: RequestActor) => {
    const r = await db.query(
        `SELECT u.id, u.tenant_id, u.username, u.full_name, u.email, u.role, u.password_hash, t.subdomain,
                u.cost_pin_hash, u.cost_pin_failures, u.cost_pin_locked_until
         FROM users u JOIN tenants t ON t.id = u.tenant_id
         WHERE u.id = $1 AND u.tenant_id = $2 FOR UPDATE OF u`,
        [actor.userId, actor.tenantId]
    );
    if (!r.rows[0]) throw new HttpError(401, 'Please log in again');
    return r.rows[0];
};

const checkCurrentPassword = async (given: unknown, hash: string) => {
    if (typeof given !== 'string' || !given) throw new HttpError(400, 'Type your current password');
    if (!(await bcrypt.compare(given, hash))) throw new HttpError(400, 'Your current password isn\'t right');
};

export const getMe = async (db: PoolClient, actor: RequestActor) => {
    const me = await loadSelf(db, actor);
    return {
        username: me.username, full_name: me.full_name, email: me.email, role: me.role, store_id: me.subdomain,
        has_cost_pin: !!me.cost_pin_hash,
    };
};

// ---------- Cost PIN (admins) ----------
// With a PIN, this admin's costs, commissions and profit stay hidden until the PIN is typed, then show for
// 15 minutes (utils/costUnlock.ts). Setting or removing it needs the login password.

const COST_PIN_TRIES = 5;
const COST_PIN_LOCK_MINUTES = 15;

const costPinOrThrow = (value: unknown): string => {
    if (typeof value !== 'string' || !/^\d{4,8}$/.test(value)) throw new HttpError(400, 'The PIN must be 4 to 8 digits');
    return value;
};

const adminOnly = (me: { role: string }) => {
    if (me.role !== 'admin' && me.role !== 'superadmin') throw new HttpError(403, 'Only admins have a cost PIN');
};

export const setCostPin = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const me = await loadSelf(db, actor);
    adminOnly(me);
    await checkCurrentPassword(body.current_password, me.password_hash);
    const pin = costPinOrThrow(body.pin);
    const hash = await bcrypt.hash(pin, BCRYPT_ROUNDS);
    // A new PIN ends any unlock made with the old one (they were issued before cost_pin_set_at)
    await db.query(
        'UPDATE users SET cost_pin_hash = $2, cost_pin_set_at = $3, cost_pin_failures = 0, cost_pin_locked_until = NULL WHERE id = $1',
        [me.id, hash, new Date()]
    );
    return { has_cost_pin: true };
};

export const removeCostPin = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const me = await loadSelf(db, actor);
    adminOnly(me);
    await checkCurrentPassword(body.current_password, me.password_hash);
    await db.query(
        'UPDATE users SET cost_pin_hash = NULL, cost_pin_set_at = $2, cost_pin_failures = 0, cost_pin_locked_until = NULL WHERE id = $1',
        [me.id, new Date()]
    );
    return { has_cost_pin: false };
};

/** Check the PIN. 5 wrong in a row: no more tries for 15 minutes. Returns whether it was right. */
export const checkCostPin = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const me = await loadSelf(db, actor);
    adminOnly(me);
    if (!me.cost_pin_hash) throw new HttpError(400, 'You have no cost PIN. Costs are always shown to you.');
    if (me.cost_pin_locked_until && new Date(me.cost_pin_locked_until) > new Date()) {
        throw new HttpError(429, `Too many wrong PINs. Try again in ${COST_PIN_LOCK_MINUTES} minutes.`);
    }
    const given = typeof body.pin === 'string' ? body.pin : '';
    if (/^\d{4,8}$/.test(given) && (await bcrypt.compare(given, me.cost_pin_hash))) {
        await db.query('UPDATE users SET cost_pin_failures = 0, cost_pin_locked_until = NULL WHERE id = $1', [me.id]);
        return { ok: true as const, userId: me.id as number, tenantId: me.tenant_id as string };
    }
    const failures = Number(me.cost_pin_failures) + 1;
    const locked = failures >= COST_PIN_TRIES;
    await db.query(
        `UPDATE users SET cost_pin_failures = $2,
                cost_pin_locked_until = CASE WHEN $3 THEN NOW() + make_interval(mins => $4) ELSE NULL END WHERE id = $1`,
        [me.id, locked ? 0 : failures, locked, COST_PIN_LOCK_MINUTES]
    );
    return { ok: false as const, triesLeft: locked ? 0 : COST_PIN_TRIES - failures };
};

/** Needs the current password. Ends every other login; the caller gets a fresh one back. */
export const changeOwnPassword = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const me = await loadSelf(db, actor);
    await checkCurrentPassword(body.current_password, me.password_hash);
    const next = passwordOrThrow(body.new_password, 'New password');
    if (await bcrypt.compare(next, me.password_hash)) throw new HttpError(400, 'Pick a password you haven\'t been using');
    const hash = await bcrypt.hash(next, BCRYPT_ROUNDS);
    await db.query('UPDATE users SET password_hash = $2, password_changed_at = $3 WHERE id = $1', [me.id, hash, new Date()]);
    await db.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [me.id]);
    return { id: me.id, tenant_id: me.tenant_id, username: me.username, role: me.role };
};

/** The address "Forgot your password?" sends to. Needs the current password, so a borrowed session can't take the account. */
export const updateOwnEmail = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const me = await loadSelf(db, actor);
    await checkCurrentPassword(body.current_password, me.password_hash);
    const email = optionalEmail(body.email);
    try {
        await db.query('UPDATE users SET email = $2 WHERE id = $1', [me.id, email]);
    } catch (err) {
        uniqueOrThrow(err);
    }
    return { email };
};

// ---------- "Forgot your password?" ----------

export type ResetEmail = { to: string; storeName: string; storeId: string; username: string; token: string };

/**
 * Makes a reset link for each active login at the store whose username or email matches.
 * Returns the emails to send; the caller always answers the same way, so nobody learns which accounts exist.
 */
export const requestPasswordReset = async (db: PoolClient, body: Record<string, unknown>): Promise<ResetEmail[]> => {
    const storeId = typeof body.store_id === 'string' ? body.store_id.trim().toLowerCase().slice(0, 100) : '';
    const login = typeof body.login === 'string' ? body.login.trim().slice(0, 100) : '';
    if (!storeId || !login) throw new HttpError(400, 'Type your Store ID and your username or email');

    const r = await db.query(
        `SELECT u.id, u.tenant_id, u.username, u.email, t.store_name, t.subdomain
         FROM users u JOIN tenants t ON t.id = u.tenant_id
         WHERE t.subdomain = $1 AND u.disabled_at IS NULL AND u.email IS NOT NULL AND u.email <> ''
           AND u.role <> 'superadmin' AND (u.username = $2 OR LOWER(u.email) = LOWER($2))
           AND NOT EXISTS (
               SELECT 1 FROM password_reset_tokens p
               WHERE p.user_id = u.id AND p.created_at > NOW() - make_interval(mins => $3)
           )
         FOR UPDATE OF u`,
        [storeId, login, RESET_EMAIL_GAP_MINUTES]
    );

    const emails: ResetEmail[] = [];
    for (const u of r.rows) {
        const token = crypto.randomBytes(32).toString('base64url');
        await db.query(
            `INSERT INTO password_reset_tokens (tenant_id, user_id, token_hash, expires_at)
             VALUES ($1, $2, $3, NOW() + make_interval(mins => $4))`,
            [u.tenant_id, u.id, hashToken(token), RESET_LINK_MINUTES]
        );
        emails.push({ to: u.email, storeName: u.store_name, storeId: u.subdomain, username: u.username, token });
    }
    return emails;
};

const findResetToken = async (db: PoolClient, token: unknown, lock: boolean) => {
    if (typeof token !== 'string' || token.length < 20 || token.length > 100) return null;
    const r = await db.query(
        `SELECT p.id, p.user_id, u.username, t.store_name, t.subdomain
         FROM password_reset_tokens p
         JOIN users u ON u.id = p.user_id
         JOIN tenants t ON t.id = p.tenant_id
         WHERE p.token_hash = $1 AND p.used_at IS NULL AND p.expires_at > NOW() AND u.disabled_at IS NULL
         ${lock ? 'FOR UPDATE OF p, u' : ''}`,
        [hashToken(token)]
    );
    return r.rows[0] ?? null;
};

const EXPIRED = 'This link has expired or was already used. Ask for a new one.';

/** Who a reset link is for, so the page can say so before they type a password. */
export const checkResetToken = async (db: PoolClient, body: Record<string, unknown>) => {
    const row = await findResetToken(db, body.token, false);
    if (!row) throw new HttpError(400, EXPIRED);
    return { username: row.username, store_name: row.store_name, store_id: row.subdomain };
};

/** Sets the new password, uses up every open link for that login, and ends their other logins. */
export const resetPassword = async (db: PoolClient, body: Record<string, unknown>) => {
    const row = await findResetToken(db, body.token, true);
    if (!row) throw new HttpError(400, EXPIRED);
    const hash = await bcrypt.hash(passwordOrThrow(body.password, 'New password'), BCRYPT_ROUNDS);
    await db.query('UPDATE users SET password_hash = $2, password_changed_at = $3 WHERE id = $1', [row.user_id, hash, new Date()]);
    await db.query('UPDATE password_reset_tokens SET used_at = NOW() WHERE user_id = $1 AND used_at IS NULL', [row.user_id]);
    return { username: row.username, store_id: row.subdomain };
};
