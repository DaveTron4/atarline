import Stripe from 'stripe';
import type { Request, Response, NextFunction } from 'express';

// Stripe is optional: a deployment without STRIPE_SECRET_KEY still runs.
// Stores are then created with `npm run store:create`, and the Stripe routes answer 503.
let client: Stripe | null = null;

export const isStripeConfigured = () => !!process.env.STRIPE_SECRET_KEY;

export const getStripe = (): Stripe => {
  if (!client) {
    const key = process.env.STRIPE_SECRET_KEY;
    if (!key) throw new Error('STRIPE_SECRET_KEY is not configured');
    client = new Stripe(key, { apiVersion: '2026-11-18.endive' });
  }
  return client;
};

export const requireStripe = (_req: Request, res: Response, next: NextFunction) => {
  if (!isStripeConfigured()) {
    return res.status(503).json({ error: 'Online signup and billing are not enabled on this server' });
  }
  next();
};
