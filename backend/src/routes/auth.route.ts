import { Router } from 'express';
import authController from '../controllers/auth.controller.js';
import { verifyToken, requirePermission } from '../middleware/auth.middleware.js';
import { requireLimit } from '../middleware/featureGate.middleware.js';
import { rateLimit } from 'express-rate-limit';

const router = Router();

// Auth routes
// Slows down password guessing: 10 failed attempts per IP per 15 minutes.
// Successful logins don't count, so a busy store with one IP isn't locked out.
const loginLimiter = rateLimit({
    windowMs: 15 * 60 * 1000,
    limit: 10,
    skipSuccessfulRequests: true,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many failed login attempts. Please wait 15 minutes and try again.' },
});

// User login
router.post('/login', loginLimiter, authController.login);

// Add a login to the store (enforces employee plan limit)
router.post('/register', verifyToken as any, requirePermission('store.logins') as any, requireLimit('maxEmployees') as any, authController.register as any);

const limiter = (limit: number, skipSuccessfulRequests = false) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    skipSuccessfulRequests,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many tries. Please wait 15 minutes and try again.' },
});

// Forgot password: 10 requests per IP per 15 minutes (and each login gets at most one email every 2 minutes).
// Reset links can't be guessed (256 bits), so opening them is limited more loosely.
router.post('/forgot-password', limiter(10), authController.forgotPassword as any);
const resetLinkLimiter = limiter(30);
router.post('/reset-password/check', resetLinkLimiter, authController.checkReset as any);
router.post('/reset-password', resetLinkLimiter, authController.reset as any);

// My account
router.get('/me', verifyToken as any, authController.me as any);
// Both need the current password: 10 wrong tries per IP per 15 minutes
const accountLimiter = limiter(10, true);
router.post('/change-password', verifyToken as any, accountLimiter, authController.changePassword as any);
router.put('/me/email', verifyToken as any, accountLimiter, authController.updateEmail as any);

// Cost PIN (admins): set or remove it (needs the password), and type it to see costs for 15 minutes.
// Wrong PINs also lock that login's PIN for 15 minutes after 5 tries (services/account.service.ts).
const costPinLimiter = limiter(10, true);
router.put('/me/cost-pin', verifyToken as any, costPinLimiter, authController.putCostPin as any);
router.delete('/me/cost-pin', verifyToken as any, costPinLimiter, authController.deleteCostPin as any);
router.post('/unlock-costs', verifyToken as any, limiter(30), authController.unlockCosts as any);

export default router;