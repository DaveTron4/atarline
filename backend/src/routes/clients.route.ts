import { Router } from 'express';
import clientController from '../controllers/client.controller.js';
import { requirePermission } from '../middleware/auth.middleware.js';
import { requireLimit } from '../middleware/featureGate.middleware.js';
import { requireNumericId } from '../utils/transaction.js';

const router = Router();

// IDs in the path must be whole numbers (anything else is "not found")
router.param('id', requireNumericId);

// Client routes
// Gets all clients
router.get('/', clientController.getAllClients);

// Gets client summary (must be before /:id to avoid conflict)
router.get('/:id/summary', clientController.getClientSummary);

// Gets a single client by ID
router.get('/:id', clientController.getClientById);

// Creates a new client (enforces plan limit)
// Staff add and edit customers at the counter; only admins delete them
router.post('/', requirePermission('customers.edit') as any, requireLimit('maxClients') as any, clientController.createClient);

// Updates an existing client
router.put('/:id', requirePermission('customers.edit') as any, clientController.updateClient);

// Records the customer's reminder consent (any staff member)
router.patch('/:id/consent', requirePermission('customers.edit') as any, clientController.updateConsent);

// Deletes a client
router.delete('/:id', requirePermission('customers.delete') as any, clientController.deleteClient);

export default router;
