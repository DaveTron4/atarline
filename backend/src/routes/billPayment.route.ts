import { Router } from 'express';
import billController from '../controllers/billPayment.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);

// Carrier bill payments. All staff take payments; admins set up carriers, void payments and see the report.

// Setup (before /:id)
router.get('/carriers', billController.listCarriers);
router.post('/carriers', requirePermission('bills.setup') as any, billController.createCarrier);
router.put('/carriers/:id', requirePermission('bills.setup') as any, billController.updateCarrier);

router.get('/services', billController.listServices);
router.post('/services', requirePermission('bills.setup') as any, billController.createService);
router.put('/services/:id', requirePermission('bills.setup') as any, billController.updateService);

// Lists
router.get('/', billController.listPayments);
router.get('/due', billController.listDue);
router.get('/report', requirePermission('money.costs') as any, billController.report);

// Payments
router.post('/', requirePermission('bills.take') as any, billController.createPayment);
router.get('/:id', billController.getPayment);
router.patch('/:id/confirmation', requirePermission('bills.take') as any, billController.setConfirmation);
router.post('/:id/void', requirePermission('bills.void') as any, billController.voidPayment);

export default router;
