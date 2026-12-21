import { idParam, inTransaction } from '../utils/transaction.js';
import * as account from '../services/account.service.js';
import { HttpError } from '../utils/httpError.js';

// GET /api/users  The store's logins with their roles (the superadmin: every store's)
const getAllUsers = inTransaction((db, actor) => account.listUsers(db, actor));

// GET /api/users/:id
const getUserById = inTransaction(async (db, actor, req) => {
    const user = (await account.listUsers(db, actor)).find((u) => u.id === idParam(req));
    if (!user) throw new HttpError(404, 'User not found');
    return user;
});

// PUT /api/users/:id { full_name, email, role_id }
const updateUser = inTransaction((db, actor, req) => account.updateUser(db, actor, idParam(req), req.body || {}));

// POST /api/users/:id/password { password }  An admin sets a new password (logs that person out everywhere)
const setPassword = inTransaction((db, actor, req) => account.setUserPassword(db, actor, idParam(req), req.body || {}));

// POST /api/users/:id/disable and /enable  Turn a login off (they left the store) or back on
const disable = inTransaction((db, actor, req) => account.setUserDisabled(db, actor, idParam(req), true));
const enable = inTransaction((db, actor, req) => account.setUserDisabled(db, actor, idParam(req), false));

export default { getAllUsers, getUserById, updateUser, setPassword, disable, enable };
