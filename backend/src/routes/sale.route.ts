import { Router } from 'express';
import saleController from '../controllers/sale.controller.js';
import { isAdmin } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);

// Sales. All staff check out and look up receipts (to reprint); refunds are admin-only.
router.post('/', saleController.createSale);
router.get('/', saleController.getAllSales);
router.get('/:id', saleController.getSaleById);
router.post('/:id/refund', isAdmin as any, saleController.refund);

export default router;
