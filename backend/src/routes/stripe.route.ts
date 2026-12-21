import { Router } from 'express';
import { rateLimit } from 'express-rate-limit';
import { verifyToken } from '../middleware/auth.middleware.js';
import { requireStripe } from '../config/stripe.js';
import { createCheckoutSession, createBillingPortalSession, getSubscriptionStatus, confirmCheckoutProvisioning } from '../controllers/stripe.controller.js';

const router = Router();

// Public pages get a per-IP limit, so nobody can flood Stripe (and our bill) with checkout sessions
const publicLimiter = (limit: number) => rateLimit({
    windowMs: 15 * 60 * 1000,
    limit,
    standardHeaders: 'draft-8',
    legacyHeaders: false,
    message: { error: 'Too many tries. Please wait 15 minutes and try again.' },
});

// Public: New tenant signup → Stripe Checkout
router.post('/checkout', publicLimiter(20), requireStripe, createCheckoutSession as any);
// Public: Confirm provisioning (frontend polls success page)
router.get('/checkout/confirm', publicLimiter(120), requireStripe, confirmCheckoutProvisioning as any);

// Webhook is handled at the app level in index.ts (needs raw body before express.json())

// Authenticated: Admin manages billing via Stripe Portal
router.post('/billing-portal', requireStripe, verifyToken as any, createBillingPortalSession as any);

// Authenticated: Check current subscription status
router.get('/subscription-status', verifyToken as any, getSubscriptionStatus as any);

export default router;
