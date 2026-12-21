import { Router } from 'express';
import { pool } from '../config/database.js';
import { isSuperAdmin, verifyToken } from '../middleware/auth.middleware.js';
import { requireActiveSubscription } from '../middleware/subscription.middleware.js';
import { requireFeature } from '../middleware/featureGate.middleware.js';

// Route imports
import authRoutes from './auth.route.js';
import clientRoutes from './clients.route.js';
import deviceRoutes from './device.route.js';
import billPaymentRoutes from './billPayment.route.js';
import subscriptionRoutes from './subscription.route.js';
import productRouter from './product.route.js';
import repairRoutes from './repair.route.js';
import saleRoutes from './sale.route.js';
import tenantRoutes from './tenants.route.js';
import userRoutes from './user.route.js';
import roleRoutes from './role.route.js';
import stripeRoutes from './stripe.route.js';
import settingsRoutes from './settings.route.js';
import endOfDayRoutes from './endOfDay.route.js';
import reminderRoutes from './reminder.route.js';
import publicRoutes from './public.route.js';
import importRoutes from './import.route.js';
import dashboardController from '../controllers/dashboard.controller.js';

const router = Router();

// Super Admin routes
router.use('/tenants', isSuperAdmin as any, tenantRoutes);

// Stripe routes
router.use('/stripe', stripeRoutes);

// Auth routes
router.use('/auth', authRoutes);

// Client routes
router.use('/clients', verifyToken as any, requireActiveSubscription as any, clientRoutes);

// Device routes
router.use('/devices', verifyToken as any, requireActiveSubscription as any, deviceRoutes);

// Carrier bill payments (carriers, payment services, payments, report)
router.use('/bill-payments', verifyToken as any, requireActiveSubscription as any, requireFeature('subscriptions') as any, billPaymentRoutes);

// Subscription routes
router.use('/subscriptions', verifyToken as any, requireActiveSubscription as any, requireFeature('subscriptions') as any, subscriptionRoutes);

// Product routes
router.use('/products', verifyToken as any, requireActiveSubscription as any, productRouter);

// Repair routes
router.use('/repairs', verifyToken as any, requireActiveSubscription as any, requireFeature('repairs') as any, repairRoutes);

// Sale routes
router.use('/sales', verifyToken as any, requireActiveSubscription as any, saleRoutes);

// End of day (every plan: closing the register is part of checkout)
router.use('/end-of-day', verifyToken as any, requireActiveSubscription as any, endOfDayRoutes);

// Home dashboard (every plan)
router.get('/dashboard', verifyToken as any, requireActiveSubscription as any, dashboardController.get as any);

// Customer reminders (every plan)
router.use('/reminders', verifyToken as any, requireActiveSubscription as any, reminderRoutes);

// Public pages reached from customer emails (no login)
router.use('/public', publicRoutes);

// User routes
router.use('/users', verifyToken as any, requireActiveSubscription as any, userRoutes);
router.use('/roles', verifyToken as any, requireActiveSubscription as any, roleRoutes);

// Spreadsheet import (admins)
router.use('/import', verifyToken as any, requireActiveSubscription as any, importRoutes);

// Store settings routes
router.use('/settings', verifyToken as any, requireActiveSubscription as any, settingsRoutes);

// Health check: the hosting provider calls this before sending traffic to a new deploy,
// so it also checks the database answers
router.get('/health', async (req, res) => {
  try {
    await pool.query('SELECT 1');
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'database unavailable' });
  }
});

export default router;