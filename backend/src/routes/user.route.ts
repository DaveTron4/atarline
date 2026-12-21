import { Router } from 'express';
import userController from '../controllers/user.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);

// GET /api/users — list users (admin sees own tenant, superadmin sees all)
router.get('/', requirePermission('store.logins') as any, userController.getAllUsers);

// GET /api/users/:id — get single user
router.get('/:id', requirePermission('store.logins') as any, userController.getUserById);

// Change a login (admins)
router.put('/:id', requirePermission('store.logins') as any, userController.updateUser as any);
router.post('/:id/password', requirePermission('store.logins') as any, userController.setPassword as any);
router.post('/:id/disable', requirePermission('store.logins') as any, userController.disable as any);
router.post('/:id/enable', requirePermission('store.logins') as any, userController.enable as any);

export default router;
