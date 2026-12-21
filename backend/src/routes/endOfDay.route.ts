import { Router } from 'express';
import endOfDayController from '../controllers/endOfDay.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';

const router = Router();

// Everyone on staff can see the day (commission and per-person totals are only returned to admins; with
// blind closing, staff only get the count form). Who can close is a store setting; changing a closed day
// and the history are for admins.
router.get('/', endOfDayController.getDay);
router.post('/close', requirePermission('day.close') as any, endOfDayController.close);
router.get('/history', requirePermission('day.history') as any, endOfDayController.history);

export default router;
