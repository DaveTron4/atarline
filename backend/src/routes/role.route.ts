import { Router } from 'express';
import roleController from '../controllers/role.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

// Roles: everything here needs "Logins and roles"
const router = Router();
router.param('id', requireNumericId);
router.use(requirePermission('store.logins') as any);

router.get('/', roleController.list as any);
router.post('/', roleController.create as any);
router.put('/:id', roleController.update as any);
router.delete('/:id', roleController.remove as any);

export default router;
