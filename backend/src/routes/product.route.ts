import { Router } from 'express';
import productController from '../controllers/product.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);
router.param('unitId', requireNumericId);

// Inventory. Everyone can look things up (checkout needs it); admins change products and stock.

// Before /:id
router.get('/', productController.getAllProducts);
router.get('/lookup', productController.lookup);
router.put('/units/:unitId', requirePermission('inventory.stock') as any, productController.updateUnit);
router.post('/units/:unitId/remove', requirePermission('inventory.stock') as any, productController.removeUnit);

router.get('/:id', productController.getProductById);
router.post('/', requirePermission('inventory.edit') as any, productController.createProduct);   // plan limit checked in the service
router.put('/:id', requirePermission('inventory.edit') as any, productController.updateProductById);
router.delete('/:id', requirePermission('inventory.edit') as any, productController.deleteProductById);
router.post('/:id/stock', requirePermission('inventory.stock') as any, productController.adjustStock);
router.post('/:id/barcode', requirePermission('inventory.edit') as any, productController.makeBarcode);
router.get('/:id/units', productController.listUnits);
router.post('/:id/units', requirePermission('inventory.stock') as any, productController.receiveUnits);

export default router;
