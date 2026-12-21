// What a role can allow. The server's list (backend/src/config/permissions.ts) is the one that counts: it checks
// every request. The app uses these keys only to show or hide what someone can't use.
export type Permission =
  | 'sales.checkout' | 'sales.price' | 'sales.refund'
  | 'repairs.work' | 'repairs.refund'
  | 'customers.edit' | 'customers.delete'
  | 'bills.take' | 'bills.void' | 'bills.setup'
  | 'inventory.edit' | 'inventory.stock' | 'inventory.import'
  | 'money.costs'
  | 'day.close' | 'day.edit' | 'day.history'
  | 'store.settings' | 'store.logins' | 'store.billing' | 'store.reminders';

/** For a login saved on this device before roles existed: admins could do everything, staff what Cashiers can */
export const LEGACY_STAFF: Permission[] = ['sales.checkout', 'repairs.work', 'customers.edit', 'bills.take', 'day.close'];

export type PermissionGroup = { group: string; permissions: { key: Permission; label: string; hint?: string }[] };

export type Role = {
  id: number;
  name: string;
  is_owner: boolean;
  permissions: Permission[];
  user_count: number;
};

/** What a user (as saved at login) may do */
export const userCan = (
  user: { role: string; permissions?: string[] } | null | undefined,
  permission: Permission
): boolean => {
  if (!user) return false;
  if (user.role === 'superadmin') return true;
  if (user.permissions) return user.permissions.includes(permission);
  return user.role === 'admin' || LEGACY_STAFF.includes(permission);
};

/** A line about what a role covers, from its permissions: "Everything", or the areas it touches */
export const roleSummary = (role: Pick<Role, 'is_owner' | 'permissions'>, groups: PermissionGroup[]): string => {
  if (role.is_owner) return 'Everything, always';
  const areas = groups.filter((g) => g.permissions.some((p) => role.permissions.includes(p.key))).map((g) => g.group);
  if (!areas.length) return 'Nothing yet: only looking things up';
  return areas.join(', ');
};

/** Can this person give out (or change) this role? Only what their own role has; Owners only by Owners. */
export const canGiveRole = (mine: readonly string[] | undefined, role: Pick<Role, 'is_owner' | 'permissions'>, allCount: number) =>
  role.is_owner ? (mine?.length ?? 0) >= allCount : role.permissions.every((p) => mine?.includes(p));
