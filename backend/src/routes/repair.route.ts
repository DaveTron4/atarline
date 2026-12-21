import { Router } from 'express';
import repairController from '../controllers/repair.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);
router.param('partId', requireNumericId);

// Repair routes (all staff can run the repair workflow; refunds are admin-only)

// Lists (must be before /:id)
router.get('/', repairController.getAllRepairs);
router.get('/by-client', repairController.getRepairsByClientId);
router.get('/technicians', repairController.getTechnicians);

// One ticket
router.get('/:id', repairController.getRepairById);

// Intake
router.post('/', requirePermission('repairs.work') as any, repairController.createRepair);

// Edit details
router.put('/:id', requirePermission('repairs.work') as any, repairController.updateRepair);

// Workflow
router.post('/:id/status', requirePermission('repairs.work') as any, repairController.changeStatus);
router.post('/:id/parts', requirePermission('repairs.work') as any, repairController.addPart);
router.delete('/:id/parts/:partId', requirePermission('repairs.work') as any, repairController.removePart);
router.post('/:id/payments', requirePermission('repairs.work') as any, repairController.takePayment);
router.post('/:id/refunds', requirePermission('repairs.refund') as any, repairController.refundPayment);
router.post('/:id/pickup', requirePermission('repairs.work') as any, repairController.pickUp);

export default router;
