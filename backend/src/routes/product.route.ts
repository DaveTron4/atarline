import { Router } from 'express';
import productController from '../controllers/product.controller.js';
import { isAdmin } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);
router.param('unitId', requireNumericId);

// Inventory. Everyone can look things up (checkout needs it); admins change products and stock.

// Before /:id
router.get('/', productController.getAllProducts);
router.get('/lookup', productController.lookup);
router.put('/units/:unitId', isAdmin as any, productController.updateUnit);
router.post('/units/:unitId/remove', isAdmin as any, productController.removeUnit);

router.get('/:id', productController.getProductById);
router.post('/', isAdmin as any, productController.createProduct);   // plan limit checked in the service
router.put('/:id', isAdmin as any, productController.updateProductById);
router.delete('/:id', isAdmin as any, productController.deleteProductById);
router.post('/:id/stock', isAdmin as any, productController.adjustStock);
router.post('/:id/barcode', isAdmin as any, productController.makeBarcode);
router.get('/:id/units', productController.listUnits);
router.post('/:id/units', isAdmin as any, productController.receiveUnits);

export default router;
