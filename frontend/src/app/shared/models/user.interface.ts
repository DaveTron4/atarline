export interface User {
    id?: number;
    tenant_id?: string;
    tenant_name?: string;

    username: string;
    email?: string | null;
    full_name?: string | null;

    role: 'superadmin' | 'admin' | 'employee';
    /** Their role at the store (Employees → Roles) */
    role_id?: number | null;
    role_name?: string | null;
    is_owner?: boolean;
    role_permissions?: string[];

    created_at?: Date | string;
    /** Set when an admin turned this login off */
    disabled_at?: string | null;
}