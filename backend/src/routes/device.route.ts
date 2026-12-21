import { Router } from 'express';
import deviceController from '../controllers/device.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('client_id', requireNumericId);
router.param('id', requireNumericId);

// Device routes (Mounted under /api/devices)

// Get all devices for the store
router.get('/', deviceController.getAllDevices);

// Get all devices belonging to a specific client (must be before /:id to avoid collision)
router.get('/client/:client_id', deviceController.getDevicesByClientId);

// Get a single device by ID
router.get('/:id', deviceController.getDeviceById);

// Create a new device
// Staff register and edit customers' devices (repair intake does too); only admins delete them
router.post('/', requirePermission('customers.edit') as any, deviceController.createDevice);

// Update an existing device
router.put('/:id', requirePermission('customers.edit') as any, deviceController.updateDevice);

// Delete a device
router.delete('/:id', requirePermission('customers.delete') as any, deviceController.deleteDevice);

export default router;