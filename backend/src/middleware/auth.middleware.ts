// src/middleware/auth.middleware.ts
import { logError } from '../config/errorReporting.js';
import type { Request, Response, NextFunction } from 'express';
import type { AuthRequest } from '../models/authRequest.interface.js';
import jwt from 'jsonwebtoken';
import crypto from 'node:crypto';
import { pool } from '../config/database.js';
import { COST_UNLOCK_HEADER, isCostUnlockValid } from '../utils/costUnlock.js';
import { permissionsFor, type Permission } from '../config/permissions.js';

// The Token Verifier
// Checks the token's signature, then that the login still works: it hasn't been turned off, and the
// password hasn't changed since the token was issued (a reset logs out every other device).
// The role comes from the database, not the token, so a login moved to a smaller role loses those rights at once.
export const verifyToken = async (req: AuthRequest, res: Response, next: NextFunction) => {
  const rawAuthHeader = (req.get && req.get('authorization')) || req.headers['authorization'];
  const authHeader = typeof rawAuthHeader === 'string' ? rawAuthHeader : Array.isArray(rawAuthHeader) ? rawAuthHeader[0] : undefined;
  const token = authHeader?.split(' ')[1];

  if (!token) {
    return res.status(401).json({ error: 'Access denied. No token provided.' });
  }

  const JWT_SECRET = process.env.JWT_SECRET;
  if (!JWT_SECRET) return res.status(500).json({ error: 'Server misconfigured: JWT secret missing' });

  let decoded: any;
  try {
    decoded = jwt.verify(token, JWT_SECRET, { algorithms: ['HS256'] });
  } catch (err: any) {
    if (err?.name === 'TokenExpiredError') {
      return res.status(401).json({ error: 'Token expired. Please log in again.' });
    }
    return res.status(403).json({ error: 'Invalid token.' });
  }

  // Only login tokens log in (never another kind of token signed by this server)
  if (!decoded || typeof decoded !== 'object' || decoded.purpose !== undefined) {
    return res.status(403).json({ error: 'Invalid token.' });
  }

  try {
    const r = await pool.query(
      `SELECT u.role, u.password_changed_at, u.disabled_at, u.cost_pin_hash IS NOT NULL AS has_cost_pin, u.cost_pin_set_at,
              r.permissions, r.is_owner
       FROM users u LEFT JOIN roles r ON r.id = u.role_id AND r.tenant_id = u.tenant_id
       WHERE u.id = $1 AND u.tenant_id = $2`,
      [decoded.id, decoded.tenant_id]
    );
    const user = r.rows[0];
    if (!user) return res.status(401).json({ error: 'This login no longer exists.' });
    if (user.disabled_at) return res.status(401).json({ error: 'This login has been turned off.' });
    // at: when the token was issued in milliseconds (older tokens only have iat, in seconds)
    const issuedAt = typeof decoded.at === 'number' ? decoded.at : decoded.iat * 1000;
    if (user.password_changed_at && issuedAt < new Date(user.password_changed_at).getTime()) {
      return res.status(401).json({ error: 'Your password was changed. Please log in again.' });
    }
    decoded.role = user.role;
    // What this login may do: its role's permissions (Owners and the superadmin: everything)
    decoded.permissions = permissionsFor(user);
    // Costs: logins allowed to see them, and only after typing the cost PIN if they set one (X-Cost-Unlock)
    const seesCosts = decoded.permissions.includes('money.costs');
    decoded.costs_locked = seesCosts && user.has_cost_pin
      && !isCostUnlockValid(req.headers[COST_UNLOCK_HEADER], decoded.id, decoded.tenant_id, user.cost_pin_set_at);
    decoded.costs_visible = seesCosts && !decoded.costs_locked;
    // Tells the app when its unlock no longer counts (ended, or the PIN changed on another device)
    if (decoded.costs_locked) res.setHeader('X-Costs-Locked', '1');
  } catch (err) {
    logError('Login check failed:', err);
    return res.status(500).json({ error: 'Internal Server Error' });
  }

  req.user = decoded;
  next();
};

// The Permission Check: the login's role must allow it (Employees → Roles)
export const requirePermission = (permission: Permission) =>
  (req: AuthRequest, res: Response, next: NextFunction) => {
    if (!req.user?.permissions?.includes(permission)) {
      return res.status(403).json({ error: "Your role doesn't allow this. Ask the store's owner.", permission });
    }
    next();
  };

// The Super Admin Check
// Fails closed: if SUPER_ADMIN_SECRET is not configured, nobody gets in.
export const isSuperAdmin = (req: AuthRequest, res: Response, next: NextFunction) => {
  const expected = process.env.SUPER_ADMIN_SECRET;
  const provided = req.headers['x-super-admin-secret'];

  if (!expected || typeof provided !== 'string' || !safeEqual(provided, expected)) {
    return res.status(403).json({ error: 'Access denied. Super admins only.' });
  }
  next();
};

// Constant-time comparison so the secret can't be guessed from response timing
const safeEqual = (a: string, b: string) => {
  const bufA = crypto.createHash('sha256').update(a).digest();
  const bufB = crypto.createHash('sha256').update(b).digest();
  return crypto.timingSafeEqual(bufA, bufB);
};
