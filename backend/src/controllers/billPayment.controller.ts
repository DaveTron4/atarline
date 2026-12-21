import { inTransaction, idParam, requireCostsVisible } from '../utils/transaction.js';
import * as bills from '../services/billPayment.service.js';

// Carrier bill payments, carriers and payment services. The rules live in services/billPayment.service.ts.

// ---------- Payments ----------

// GET /api/bill-payments?from=&to=&q=&carrier_id=&client_id=&subscription_id=&status=&missing_confirmation=true
const listPayments = inTransaction((db, actor, req) => bills.listPayments(db, actor.tenantId, req.query));

// GET /api/bill-payments/:id
const getPayment = inTransaction((db, actor, req) => bills.getPayment(db, actor.tenantId, idParam(req)));

// POST /api/bill-payments
//   { subscription_id } or { carrier_id, account_number, client_id?, save_account?, payment_due_day?, account_pin? }
//   + { amount, customer_fee?, payment_method, payment_service_id?, confirmation_number?, notes? }
const createPayment = inTransaction((db, actor, req) => bills.createPayment(db, actor, req.body), 201);

// PATCH /api/bill-payments/:id/confirmation  { confirmation_number }
const setConfirmation = inTransaction((db, actor, req) => bills.setConfirmation(db, actor, idParam(req), req.body));

// POST /api/bill-payments/:id/void  { reason }  (needs a role permission: see the route)
const voidPayment = inTransaction((db, actor, req) => bills.voidPayment(db, actor, idParam(req), req.body));

// GET /api/bill-payments/due — accounts overdue or due soon
const listDue = inTransaction((db, actor) => bills.listDueAccounts(db, actor.tenantId));

// GET /api/bill-payments/report?from=&to=  (needs a role permission: see the route)
const report = inTransaction((db, actor, req) => {
    requireCostsVisible(actor);
    return bills.commissionReport(db, actor.tenantId, req.query);
});

// ---------- Carriers ----------

// GET /api/bill-payments/carriers?all=true
const listCarriers = inTransaction((db, actor, req) => bills.listCarriers(db, actor.tenantId, req.query['all'] === 'true'));
const createCarrier = inTransaction((db, actor, req) => bills.createCarrier(db, actor.tenantId, req.body), 201);
const updateCarrier = inTransaction((db, actor, req) => bills.updateCarrier(db, actor.tenantId, idParam(req), req.body));

// ---------- Payment services ----------

const listServices = inTransaction((db, actor, req) => bills.listServices(db, actor.tenantId, req.query['all'] === 'true'));
const createService = inTransaction((db, actor, req) => bills.createService(db, actor.tenantId, req.body), 201);
const updateService = inTransaction((db, actor, req) => bills.updateService(db, actor.tenantId, idParam(req), req.body));

export default {
    listPayments, getPayment, createPayment, setConfirmation, voidPayment, listDue, report,
    listCarriers, createCarrier, updateCarrier,
    listServices, createService, updateService,
};
