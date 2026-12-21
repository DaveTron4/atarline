import type { PoolClient } from 'pg';
import { HttpError } from '../utils/httpError.js';
import { requiredText } from '../utils/validate.js';
import { canGrant, type RequestActor } from '../utils/transaction.js';
import { ALL_PERMISSIONS, PERMISSION_GROUPS, isPermission, type Permission } from '../config/permissions.js';

// ==========================================
// Roles: what each login at a store can do (Employees → Roles)
// ==========================================
// Every store starts with Owner, Manager, Cashier and Technician (migration 015) and can change them or add its
// own. Safeguards, so a store can't lock itself out:
//   * the Owner role can do everything and can't be renamed, changed or deleted (a store always keeps an
//     active Owner: services/account.service.ts)
//   * you can't take "Logins and roles" away from your own role
//   * a role with logins can only be deleted by moving them to another role
//   * nobody makes or changes a role that can do more than their own (canGrant)

const MAX_ROLES = 30;
const BEYOND = 'That role can do things yours can\'t. Ask an Owner.';

const ROLE_SELECT = `
    SELECT r.id, r.name, r.is_owner, r.permissions, r.created_at, r.updated_at,
           (SELECT COUNT(*)::int FROM users u WHERE u.role_id = r.id AND u.disabled_at IS NULL) AS user_count
    FROM roles r`;

type Role = { id: number; name: string; is_owner: boolean; permissions: Permission[]; user_count: number };

const shape = (row: any): Role => ({
    ...row,
    // Owners can do everything, whatever is stored; others: known permissions only, in the list's order
    permissions: row.is_owner ? [...ALL_PERMISSIONS] : ALL_PERMISSIONS.filter((p) => row.permissions.includes(p)),
});

const nameOrThrow = (value: unknown) => {
    const name = requiredText(value, 'Role name', 50);
    return name.replace(/\s+/g, ' ');
};

const permissionsOrThrow = (value: unknown): Permission[] => {
    if (!Array.isArray(value)) throw new HttpError(400, 'permissions must be a list');
    const bad = value.find((p) => !isPermission(p));
    if (bad !== undefined) throw new HttpError(400, `Unknown permission: ${String(bad).slice(0, 50)}`);
    return ALL_PERMISSIONS.filter((p) => value.includes(p));
};

const nameTaken = (err: unknown): never => {
    if ((err as { code?: string }).code === '23505') throw new HttpError(400, 'The store already has a role with that name');
    throw err;
};

const findRole = async (db: PoolClient, actor: RequestActor, id: number, lock = false) => {
    const r = await db.query(`${ROLE_SELECT} WHERE r.id = $1 AND r.tenant_id = $2${lock ? ' FOR UPDATE OF r' : ''}`, [id, actor.tenantId]);
    if (!r.rows[0]) throw new HttpError(404, 'Role not found');
    return shape(r.rows[0]);
};

const myRoleId = async (db: PoolClient, actor: RequestActor) =>
    (await db.query('SELECT role_id FROM users WHERE id = $1', [actor.userId])).rows[0]?.role_id ?? null;

/** The store's roles (Owner first) with how many active logins have each, and the list of permissions */
export const listRoles = async (db: PoolClient, actor: RequestActor) => {
    const r = await db.query(`${ROLE_SELECT} WHERE r.tenant_id = $1 ORDER BY r.is_owner DESC, cardinality(r.permissions) DESC, r.name`, [actor.tenantId]);
    return { roles: r.rows.map(shape), groups: PERMISSION_GROUPS };
};

export const createRole = async (db: PoolClient, actor: RequestActor, body: Record<string, unknown>) => {
    const name = nameOrThrow(body.name);
    const permissions = permissionsOrThrow(body.permissions ?? []);
    if (!canGrant(actor, permissions)) throw new HttpError(403, BEYOND);
    const count = (await db.query('SELECT COUNT(*)::int AS n FROM roles WHERE tenant_id = $1', [actor.tenantId])).rows[0].n;
    if (count >= MAX_ROLES) throw new HttpError(400, `A store can have up to ${MAX_ROLES} roles`);
    try {
        const r = await db.query(
            'INSERT INTO roles (tenant_id, name, permissions) VALUES ($1, $2, $3) RETURNING id',
            [actor.tenantId, name, permissions]
        );
        return findRole(db, actor, r.rows[0].id);
    } catch (err) {
        return nameTaken(err);
    }
};

export const updateRole = async (db: PoolClient, actor: RequestActor, id: number, body: Record<string, unknown>) => {
    const role = await findRole(db, actor, id, true);
    if (role.is_owner) throw new HttpError(400, 'The Owner role can always do everything and can\'t be changed');
    const name = body.name !== undefined ? nameOrThrow(body.name) : role.name;
    const permissions = body.permissions !== undefined ? permissionsOrThrow(body.permissions) : role.permissions;
    if (!canGrant(actor, role.permissions) || !canGrant(actor, permissions)) throw new HttpError(403, BEYOND);
    if (!permissions.includes('store.logins') && role.permissions.includes('store.logins') && (await myRoleId(db, actor)) === role.id) {
        throw new HttpError(400, 'You can\'t take "Logins and roles" away from your own role');
    }
    try {
        await db.query('UPDATE roles SET name = $2, permissions = $3, updated_at = NOW() WHERE id = $1', [role.id, name, permissions]);
    } catch (err) {
        nameTaken(err);
    }
    return findRole(db, actor, role.id);
};

/** { move_to }: the role that this role's logins (turned-off ones too) get. Needed when any login has it. */
export const deleteRole = async (db: PoolClient, actor: RequestActor, id: number, body: Record<string, unknown>) => {
    const role = await findRole(db, actor, id, true);
    if (role.is_owner) throw new HttpError(400, 'The Owner role can\'t be deleted');
    if (!canGrant(actor, role.permissions)) throw new HttpError(403, BEYOND);
    const users = (await db.query('SELECT COUNT(*)::int AS n FROM users WHERE role_id = $1', [role.id])).rows[0].n;
    if (users > 0) {
        const moveTo = Number(body.move_to);
        if (!body.move_to) throw new HttpError(400, 'Pick the role this role\'s logins move to');
        if (moveTo === role.id) throw new HttpError(400, 'Pick a different role to move them to');
        const target = await findRole(db, actor, moveTo).catch(() => {
            throw new HttpError(400, 'Pick one of the store\'s roles to move them to');
        });
        if (!canGrant(actor, target.permissions, target.is_owner)) throw new HttpError(403, BEYOND);
        if ((await myRoleId(db, actor)) === role.id && !target.permissions.includes('store.logins')) {
            throw new HttpError(400, 'You\'d lose "Logins and roles". Move them to a role that has it.');
        }
        await db.query('UPDATE users SET role_id = $2 WHERE role_id = $1', [role.id, target.id]);
    }
    await db.query('DELETE FROM roles WHERE id = $1', [role.id]);
    return { ok: true, moved: users };
};
