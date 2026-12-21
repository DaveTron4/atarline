-- Custom roles: each store decides what each login can do.
--
-- A role is a name and a set of permissions (the list is in src/config/permissions.ts). Every store starts with
-- four presets it can edit, delete or add to: Owner (everything, locked: it can't be changed or deleted, and a
-- store always keeps at least one active Owner), Manager, Cashier and Technician.
-- Logins: admins become Owners, staff become Cashiers. users.role stays for the superadmin ('superadmin') and is
-- kept in step for everyone else ('admin' for Owners, 'employee' otherwise); permissions come from role_id.
--
-- Triggers keep it working for every way a store or login is made (signup, npm run store:create, the superadmin
-- API, the seed): a new store gets the presets, and a login made with role 'admin' or 'employee' gets the
-- Owner or Cashier role.
--
-- "Who can close the day" (store_settings.day_close_by) is now the "Close the day" permission: a store that
-- allowed only admins gets a Cashier role without it.

CREATE TABLE IF NOT EXISTS roles (
    id SERIAL PRIMARY KEY,
    tenant_id UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name VARCHAR(50) NOT NULL,
    permissions TEXT[] NOT NULL DEFAULT '{}',
    is_owner BOOLEAN NOT NULL DEFAULT FALSE,
    created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
    updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_tenant_name ON roles (tenant_id, LOWER(name));
-- One Owner role per store
CREATE UNIQUE INDEX IF NOT EXISTS uq_roles_tenant_owner ON roles (tenant_id) WHERE is_owner;

ALTER TABLE users ADD COLUMN IF NOT EXISTS role_id INTEGER REFERENCES roles(id) ON DELETE RESTRICT;
CREATE INDEX IF NOT EXISTS idx_users_role ON users (role_id);

-- The presets. Keep in step with PRESET_ROLES in src/config/permissions.ts (a unit test compares them).
CREATE OR REPLACE FUNCTION create_preset_roles(t UUID, cashier_closes BOOLEAN DEFAULT TRUE) RETURNS VOID AS $$
BEGIN
    INSERT INTO roles (tenant_id, name, is_owner, permissions) VALUES
    (t, 'Owner', TRUE, ARRAY[
        'sales.checkout', 'sales.price', 'sales.refund',
        'repairs.work', 'repairs.refund',
        'customers.edit', 'customers.delete',
        'bills.take', 'bills.void', 'bills.setup',
        'inventory.edit', 'inventory.stock', 'inventory.import',
        'money.costs',
        'day.close', 'day.edit', 'day.history',
        'store.settings', 'store.logins', 'store.billing', 'store.reminders']),
    (t, 'Manager', FALSE, ARRAY[
        'sales.checkout', 'sales.price', 'sales.refund',
        'repairs.work', 'repairs.refund',
        'customers.edit', 'customers.delete',
        'bills.take', 'bills.void', 'bills.setup',
        'inventory.edit', 'inventory.stock', 'inventory.import',
        'money.costs',
        'day.close', 'day.edit', 'day.history',
        'store.settings', 'store.reminders']),
    (t, 'Cashier', FALSE, ARRAY['sales.checkout', 'repairs.work', 'customers.edit', 'bills.take']
        || CASE WHEN cashier_closes THEN ARRAY['day.close'] ELSE ARRAY[]::TEXT[] END),
    (t, 'Technician', FALSE, ARRAY['repairs.work', 'customers.edit'])
    ON CONFLICT DO NOTHING;
END;
$$ LANGUAGE plpgsql;

CREATE OR REPLACE FUNCTION tenants_add_preset_roles() RETURNS TRIGGER AS $$
BEGIN
    PERFORM create_preset_roles(NEW.id);
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_tenants_preset_roles ON tenants;
CREATE TRIGGER trg_tenants_preset_roles AFTER INSERT ON tenants FOR EACH ROW EXECUTE FUNCTION tenants_add_preset_roles();

-- A login's role: picked from its old role when none is given; users.role kept in step with it
CREATE OR REPLACE FUNCTION users_sync_role() RETURNS TRIGGER AS $$
DECLARE owner BOOLEAN;
BEGIN
    IF NEW.role = 'superadmin' THEN
        NEW.role_id := NULL;
        RETURN NEW;
    END IF;
    -- Only users.role changed (an older script making someone 'admin' or 'employee'): pick the matching role again
    IF TG_OP = 'UPDATE' AND NEW.role IS DISTINCT FROM OLD.role AND NEW.role_id IS NOT DISTINCT FROM OLD.role_id THEN
        NEW.role_id := NULL;
    END IF;
    IF NEW.role_id IS NULL THEN
        SELECT id INTO NEW.role_id FROM roles
        WHERE tenant_id = NEW.tenant_id
          AND (CASE WHEN NEW.role = 'admin' THEN is_owner ELSE LOWER(name) = 'cashier' END)
        LIMIT 1;
        IF NEW.role_id IS NULL THEN
            -- The store deleted its Cashier role: a new login with no role given gets the store's smallest role
            SELECT id INTO NEW.role_id FROM roles WHERE tenant_id = NEW.tenant_id AND NOT is_owner
            ORDER BY cardinality(permissions), id LIMIT 1;
        END IF;
    END IF;
    SELECT is_owner INTO owner FROM roles WHERE id = NEW.role_id AND tenant_id = NEW.tenant_id;
    IF owner IS NULL THEN
        RAISE EXCEPTION 'role % is not a role of this store', NEW.role_id USING ERRCODE = '23503';
    END IF;
    NEW.role := CASE WHEN owner THEN 'admin' ELSE 'employee' END;
    RETURN NEW;
END;
$$ LANGUAGE plpgsql;
DROP TRIGGER IF EXISTS trg_users_sync_role ON users;
CREATE TRIGGER trg_users_sync_role BEFORE INSERT OR UPDATE OF role, role_id ON users FOR EACH ROW EXECUTE FUNCTION users_sync_role();

-- Existing stores: presets (Cashier without "Close the day" where only admins could close), then their logins
DO $$
DECLARE t RECORD;
BEGIN
    FOR t IN
        SELECT tn.id, COALESCE(s.day_close_by, 'anyone') <> 'admins' AS cashier_closes
        FROM tenants tn LEFT JOIN store_settings s ON s.tenant_id = tn.id
    LOOP
        PERFORM create_preset_roles(t.id, t.cashier_closes);
    END LOOP;
END $$;
UPDATE users SET role_id = NULL WHERE role_id IS NULL AND role <> 'superadmin';   -- fires the trigger: Owner or Cashier
