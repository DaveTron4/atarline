import { can, inTransaction } from '../utils/transaction.js';
import { recordSale, getSale, listSales, refundSale } from '../services/sale.service.js';
import { HttpError, isPositiveInt } from '../utils/httpError.js';

// Checkout and sales history. The rules live in services/sale.service.ts.
// Changing a price at the counter (discounts) needs "Change prices at checkout".
// Card payments are run on the store's own card terminal; Atarline only records the method.

// POST /api/sales
// { client_id?, payment_method, note?, items: [{ product_id, quantity, price? } | { product_unit_id, price? } | { repair_ticket_id, amount }] }
const createSale = inTransaction(async (db, actor, req) => {
    const { client_id, payment_method, items, note } = req.body || {};
    if (client_id !== undefined && client_id !== null && !isPositiveInt(client_id)) throw new HttpError(400, 'Invalid client_id');
    const sale = await recordSale(db, {
        tenantId: actor.tenantId,
        userId: actor.userId,
        clientId: client_id ?? null,
        paymentMethod: payment_method,
        items,
        note,
        canChangePrice: can(actor, 'sales.price'),
    });
    return { message: 'Sale completed successfully', sale };
}, 201);

// GET /api/sales?from=&to=&q=&client_id=
const getAllSales = inTransaction((db, actor, req) => listSales(db, actor.tenantId, req.query));

// GET /api/sales/:id — the receipt, with its lines and any refunds
const getSaleById = inTransaction((db, actor, req) => getSale(db, actor.tenantId, req.params['id']));

// POST /api/sales/:id/refund  { items: [{ sale_item_id, quantity }], payment_method, reason }  (needs a role permission: see the route)
const refund = inTransaction((db, actor, req) => refundSale(db, actor, req.params['id'], req.body), 201);

export default {
    createSale,
    getAllSales,
    getSaleById,
    refund,
};
