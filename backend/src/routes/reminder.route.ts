import { Router } from 'express';
import reminderController from '../controllers/reminder.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';

const router = Router();

// Staff can see which reminders went out (e.g. "did they get the repair email?"); setting them up is for admins
router.get('/', reminderController.list);
router.get('/outlook', requirePermission('store.reminders') as any, reminderController.getOutlook);
router.get('/templates', requirePermission('store.reminders') as any, reminderController.templates);
router.post('/preview', requirePermission('store.reminders') as any, reminderController.getPreview);
router.post('/run', requirePermission('store.reminders') as any, reminderController.run);
router.post('/test', requirePermission('store.reminders') as any, reminderController.test);

export default router;
