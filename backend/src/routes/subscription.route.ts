import { requirePermission } from '../middleware/auth.middleware.js';
import { Router } from 'express';
import subscriptionController from '../controllers/subscription.controller.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);

// Customer carrier accounts. All staff can add and edit them: it happens at the counter.
router.get('/', subscriptionController.getClientSubscriptions);
router.get('/:id', subscriptionController.getSubscription);
router.get('/:id/pin', subscriptionController.getSubscriptionPin);
router.post('/', requirePermission('bills.take') as any, subscriptionController.createSubscription);
router.put('/:id', requirePermission('bills.take') as any, subscriptionController.updateSubscription);

export default router;
