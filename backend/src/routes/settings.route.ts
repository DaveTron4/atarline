import { Router } from 'express';
import settingsController from '../controllers/settings.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';

const router = Router();

// Get this store's settings
router.get('/', settingsController.getSettings);

// Update this store's settings (admins only)
router.put('/', requirePermission('store.settings') as any, settingsController.updateSettings);

export default router;
