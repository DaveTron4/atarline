// What a login can do. Each store's roles are sets of these (roles table, migration 015); the server checks
// them on every request (requirePermission, middleware/auth.middleware.ts). Reading is open to every login;
// these are the actions and the money. The app shows the same list on Employees → Roles, grouped as here.

export const PERMISSION_GROUPS = [
    {
        group: 'Sales',
        permissions: [
            { key: 'sales.checkout', label: 'Check out', hint: 'Sell products and phones at the register' },
            { key: 'sales.price', label: 'Change prices at checkout', hint: 'Give a discount or a different price' },
            { key: 'sales.refund', label: 'Refund sales' },
        ],
    },
    {
        group: 'Repairs',
        permissions: [
            { key: 'repairs.work', label: 'Take and work on repairs', hint: 'Check in, change status, add parts, take payments, hand back' },
            { key: 'repairs.refund', label: 'Refund repair payments' },
        ],
    },
    {
        group: 'Customers',
        permissions: [
            { key: 'customers.edit', label: 'Add and edit customers', hint: 'And their devices' },
            { key: 'customers.delete', label: 'Delete customers', hint: 'And their devices' },
        ],
    },
    {
        group: 'Bill pay',
        permissions: [
            { key: 'bills.take', label: 'Take bill payments', hint: 'And add or edit carrier accounts' },
            { key: 'bills.void', label: 'Void bill payments', hint: 'And correct a saved confirmation number' },
            { key: 'bills.setup', label: 'Set up carriers and payment services' },
        ],
    },
    {
        group: 'Inventory',
        permissions: [
            { key: 'inventory.edit', label: 'Add and edit products and prices', hint: 'Also archive products and make barcodes' },
            { key: 'inventory.stock', label: 'Change stock and receive phones' },
            { key: 'inventory.import', label: 'Import from a spreadsheet' },
        ],
    },
    {
        group: 'Money',
        permissions: [
            { key: 'money.costs', label: 'See costs, profit and commissions', hint: 'Including the commission report' },
        ],
    },
    {
        group: 'End of day',
        permissions: [
            { key: 'day.close', label: 'Close the day' },
            { key: 'day.edit', label: 'Change a closed day' },
            { key: 'day.history', label: 'See totals and history', hint: 'Past days, totals per person, and money totals when closing is blind' },
        ],
    },
    {
        group: 'Store',
        permissions: [
            { key: 'store.settings', label: 'Store settings' },
            { key: 'store.logins', label: 'Logins and roles', hint: 'Add logins, reset passwords, edit roles' },
            { key: 'store.billing', label: 'Billing', hint: 'The store’s Atarline plan and payment' },
            { key: 'store.reminders', label: 'Send reminders', hint: 'And edit their wording' },
        ],
    },
] as const;

export type Permission = (typeof PERMISSION_GROUPS)[number]['permissions'][number]['key'];

export const ALL_PERMISSIONS: Permission[] = PERMISSION_GROUPS.flatMap((g) => g.permissions.map((p) => p.key));

export const isPermission = (value: unknown): value is Permission =>
    typeof value === 'string' && (ALL_PERMISSIONS as string[]).includes(value);

/** What every store starts with. Keep in step with create_preset_roles() in migration 015 (permissions.test.ts). */
export const PRESET_ROLES: { name: string; is_owner: boolean; permissions: Permission[] }[] = [
    { name: 'Owner', is_owner: true, permissions: ALL_PERMISSIONS },
    { name: 'Manager', is_owner: false, permissions: ALL_PERMISSIONS.filter((p) => p !== 'store.logins' && p !== 'store.billing') },
    { name: 'Cashier', is_owner: false, permissions: ['sales.checkout', 'repairs.work', 'customers.edit', 'bills.take', 'day.close'] },
    { name: 'Technician', is_owner: false, permissions: ['repairs.work', 'customers.edit'] },
];

/** What a login may do: its role's permissions (Owners and the superadmin: everything) */
export const permissionsFor = (user: { role?: string; is_owner?: boolean | null; permissions?: string[] | null }): Permission[] =>
    user.role === 'superadmin' || user.is_owner
        ? [...ALL_PERMISSIONS]
        : ALL_PERMISSIONS.filter((p) => (user.permissions ?? []).includes(p));
