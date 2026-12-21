import { permissionsFor } from '../config/permissions.js';
import { logError } from '../config/errorReporting.js';
import type { Request, Response } from 'express';
import { pool } from '../config/database.js';
import bcrypt from 'bcrypt';
import crypto from 'node:crypto';
import { signLoginToken } from '../utils/loginToken.js';
import { inPublicTransaction, inTransaction } from '../utils/transaction.js';
import {
    changeOwnPassword, checkCostPin, checkResetToken, createUser, getMe, removeCostPin, requestPasswordReset, resetPassword,
    setCostPin, updateOwnEmail,
} from '../services/account.service.js';
import { signCostUnlock } from '../utils/costUnlock.js';
import { emailMode, sendEmail } from '../config/email.js';
import { appUrl } from '../utils/unsubscribe.js';
import { passwordResetEmail } from '../utils/passwordResetEmail.js';

// Controller functions for authentication

// Compared against when the login doesn't exist (a hash of a random value nobody knows)
const DUMMY_HASH = bcrypt.hashSync(crypto.randomUUID(), 10);

// User login
const login = async (req: Request, res: Response) => {
    try {
        const { username, password, subdomain } = req.body || {};

        if (!username || !password || typeof username !== 'string' || typeof password !== 'string') {
            return res.status(400).json({ error: 'Missing username or password in request body' });
        }

        // Every login names its store (the "Store ID", which is the tenant's subdomain).
        // Usernames are only unique within a store, so without it we could log into the wrong one.
        if (!subdomain || typeof subdomain !== 'string') {
            return res.status(400).json({ error: 'Missing store ID' });
        }

        const result = await pool.query(
            `SELECT u.*, t.subdomain, r.name AS role_name, r.is_owner, r.permissions
             FROM users u
             JOIN tenants t ON u.tenant_id = t.id
             LEFT JOIN roles r ON r.id = u.role_id AND r.tenant_id = u.tenant_id
             WHERE u.username = $1 AND t.subdomain = $2`,
            [username, subdomain.trim().toLowerCase()]
        );

        if (result.rows.length === 0) {
            // Same work as a wrong password, so the response time doesn't reveal which usernames exist
            await bcrypt.compare(password, DUMMY_HASH);
            return res.status(401).json({ error: 'Invalid store ID, username or password' });
        }

        const user = result.rows[0];
        const isPasswordValid = await bcrypt.compare(password, user.password_hash);

        if (!isPasswordValid) {
            return res.status(401).json({ error: 'Invalid store ID, username or password' });
        }  

        // Only said after the right password, so it doesn't reveal which usernames exist
        if (user.disabled_at) {
            return res.status(403).json({ error: 'This login has been turned off. Ask your store\'s owner.' });
        }

        const token = signLoginToken(user);
        return res.json({ 
            message: 'Login successful', 
            token: token,
            user: {
                id: user.id, username: user.username, fullName: user.full_name, role: user.role, tenantId: user.tenant_id, storeId: user.subdomain,
                hasCostPin: !!user.cost_pin_hash,
                roleName: user.role_name ?? (user.role === 'superadmin' ? 'Super admin' : null),
                permissions: permissionsFor(user),
            }
        });

    } catch (err) {
        logError('Error during login:', err);
        res.status(500).json({ error: 'Internal Server Error' });
    }
};

// Add a login to the store ("Manage logins"), with one of the store's roles; the superadmin picks the store.
const register = inTransaction((db, actor, req) => createUser(db, actor, req.body || {}), 201);

// ---------- Forgot password (no login) ----------

// POST /api/auth/forgot-password { store_id, login }  login = username or email
// Always the same answer, whether or not the account exists or has an email.
const forgotPassword = inPublicTransaction(async (db, req) => {
    const emails = await requestPasswordReset(db, req.body || {});
    // Sent after the answer is ready and without waiting, so the response time doesn't reveal anything
    for (const e of emails) {
        const link = `${appUrl()}/reset-password?token=${encodeURIComponent(e.token)}`;
        if (emailMode() === 'log' && process.env.NODE_ENV !== 'production') {
            console.log(`🔑 Password reset link for ${e.username}@${e.storeId}: ${link}`);
        }
        sendEmail(passwordResetEmail({ ...e, link })).catch((err) =>
            logError(`Password reset email for store ${e.storeId} failed:`, err)
        );
    }
    return { ok: true };
});

// POST /api/auth/reset-password/check { token }  Who the link is for
const checkReset = inPublicTransaction((db, req) => checkResetToken(db, req.body || {}));

// POST /api/auth/reset-password { token, password }
const reset = inPublicTransaction((db, req) => resetPassword(db, req.body || {}));

// ---------- My account (logged in) ----------

const me = inTransaction((db, actor) => getMe(db, actor));

// POST /api/auth/change-password { current_password, new_password } → a fresh token (other devices are logged out)
const changePassword = inTransaction(async (db, actor, req) => {
    const user = await changeOwnPassword(db, actor, req.body || {});
    return { token: signLoginToken(user) };
});

// PUT /api/auth/me/email { email, current_password }
const updateEmail = inTransaction((db, actor, req) => updateOwnEmail(db, actor, req.body || {}));

// PUT /api/auth/me/cost-pin { current_password, pin }   DELETE /api/auth/me/cost-pin { current_password }
const putCostPin = inTransaction((db, actor, req) => setCostPin(db, actor, req.body || {}));
const deleteCostPin = inTransaction((db, actor, req) => removeCostPin(db, actor, req.body || {}));

// POST /api/auth/unlock-costs { pin } → { token, expires_at }: send the token as X-Cost-Unlock to see costs.
// A wrong try is saved (it counts toward the 15-minute lock), so the answer is sent after the commit.
const unlockCosts = inTransaction(async (db, actor, req) => {
    const r = await checkCostPin(db, actor, req.body || {});
    if (!r.ok) {
        return { ok: false, error: r.triesLeft ? `That PIN isn't right. ${r.triesLeft} ${r.triesLeft === 1 ? 'try' : 'tries'} left.` : 'Too many wrong PINs. Try again in 15 minutes.' };
    }
    return { ok: true, ...signCostUnlock(r.userId, r.tenantId) };
});

export default {
    login,
    register,
    forgotPassword,
    checkReset,
    reset,
    me,
    changePassword,
    updateEmail,
    putCostPin,
    deleteCostPin,
    unlockCosts,
};