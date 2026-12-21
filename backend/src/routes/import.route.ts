import { Router } from 'express';
import importController from '../controllers/import.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';

// Importing the store's existing products and customers from a spreadsheet (admins)
const router = Router();

router.post('/products', requirePermission('inventory.import') as any, importController.products as any);
router.post('/customers', requirePermission('inventory.import') as any, importController.customers as any);

export default router;
