import { inTransaction, idParam } from '../utils/transaction.js';
import * as products from '../services/product.service.js';

// Inventory: products, stock, and phones tracked by IMEI. The rules live in services/product.service.ts.

// GET /api/products?q=&category=&low_stock=true&include_inactive=true
const getAllProducts = inTransaction((db, actor, req) => products.listProducts(db, actor.tenantId, req.query));

// GET /api/products/lookup?code=  — what a scanned code is (IMEI in stock, barcode...)
const lookup = inTransaction((db, actor, req) => products.lookupCode(db, actor.tenantId, req.query['code']));

// GET /api/products/:id
const getProductById = inTransaction((db, actor, req) => products.getProduct(db, actor.tenantId, idParam(req)));

// POST /api/products  (needs a role permission: see the route)
const createProduct = inTransaction((db, actor, req) => products.createProduct(db, actor.tenantId, req.body), 201);

// PUT /api/products/:id  (needs a role permission: see the route)
const updateProductById = inTransaction((db, actor, req) => products.updateProduct(db, actor.tenantId, idParam(req), req.body));

// DELETE /api/products/:id  (needs a role permission: see the route) — archives it
const deleteProductById = inTransaction((db, actor, req) => products.archiveProduct(db, actor.tenantId, idParam(req)));

// POST /api/products/:id/barcode  (needs a role permission: see the route) — gives a product without a barcode the store's next own code
const makeBarcode = inTransaction((db, actor, req) => products.assignStoreBarcode(db, actor.tenantId, idParam(req)));

// POST /api/products/:id/stock  { add } or { set_quantity }  (needs a role permission: see the route)
const adjustStock = inTransaction((db, actor, req) => products.adjustStock(db, actor.tenantId, idParam(req), req.body));

// GET /api/products/:id/units?status=in_stock|sold|removed
const listUnits = inTransaction((db, actor, req) => products.listUnits(db, actor.tenantId, idParam(req), req.query['status']));

// POST /api/products/:id/units  { imeis: [], condition, carrier_lock, color, storage, cost, price }  (needs a role permission: see the route)
const receiveUnits = inTransaction((db, actor, req) => products.receiveUnits(db, actor, idParam(req), req.body), 201);

// PUT /api/products/units/:unitId  (needs a role permission: see the route)
const updateUnit = inTransaction((db, actor, req) => products.updateUnit(db, actor.tenantId, idParam(req, 'unitId'), req.body));

// POST /api/products/units/:unitId/remove  { reason }  (needs a role permission: see the route)
const removeUnit = inTransaction((db, actor, req) => products.removeUnit(db, actor.tenantId, idParam(req, 'unitId'), req.body));

export default {
    getAllProducts,
    lookup,
    getProductById,
    createProduct,
    updateProductById,
    deleteProductById,
    adjustStock,
    makeBarcode,
    listUnits,
    receiveUnits,
    updateUnit,
    removeUnit,
};
