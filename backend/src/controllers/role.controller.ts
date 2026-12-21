import { idParam, inTransaction } from '../utils/transaction.js';
import * as roles from '../services/role.service.js';

// GET /api/roles  The store's roles and the list of permissions
const list = inTransaction((db, actor) => roles.listRoles(db, actor));

// POST /api/roles { name, permissions }
const create = inTransaction((db, actor, req) => roles.createRole(db, actor, req.body || {}), 201);

// PUT /api/roles/:id { name?, permissions? }
const update = inTransaction((db, actor, req) => roles.updateRole(db, actor, idParam(req), req.body || {}));

// DELETE /api/roles/:id?move_to=  (or { move_to } in the body)
const remove = inTransaction((db, actor, req) =>
    roles.deleteRole(db, actor, idParam(req), { move_to: req.query['move_to'] ?? req.body?.move_to }));

export default { list, create, update, remove };
