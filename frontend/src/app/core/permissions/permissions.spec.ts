import { userCan } from './permissions';

describe('userCan', () => {
  it('follows the permissions the server sent', () => {
    const user = { role: 'employee', permissions: ['sales.checkout', 'money.costs'] };
    expect(userCan(user, 'money.costs')).toBe(true);
    expect(userCan(user, 'sales.refund')).toBe(false);
  });

  it('lets the superadmin do everything and nobody logged out do anything', () => {
    expect(userCan({ role: 'superadmin', permissions: [] }, 'store.logins')).toBe(true);
    expect(userCan(null, 'sales.checkout')).toBe(false);
  });

  it('reads a login saved before roles: admins everything, staff the Cashier basics', () => {
    expect(userCan({ role: 'admin' }, 'store.logins')).toBe(true);
    expect(userCan({ role: 'employee' }, 'sales.checkout')).toBe(true);
    expect(userCan({ role: 'employee' }, 'sales.refund')).toBe(false);
  });
});

import { canGiveRole, roleSummary, type PermissionGroup } from './permissions';

describe('roleSummary and canGiveRole', () => {
  const groups: PermissionGroup[] = [
    { group: 'Sales', permissions: [{ key: 'sales.checkout', label: 'Check out' }, { key: 'sales.refund', label: 'Refund' }] },
    { group: 'Store', permissions: [{ key: 'store.logins', label: 'Logins' }] },
  ];

  it('names the areas a role touches', () => {
    expect(roleSummary({ is_owner: false, permissions: ['sales.refund'] }, groups)).toBe('Sales');
    expect(roleSummary({ is_owner: true, permissions: [] }, groups)).toBe('Everything, always');
    expect(roleSummary({ is_owner: false, permissions: [] }, groups)).toContain('Nothing');
  });

  it('only gives out what you have, and Owners only to Owners', () => {
    expect(canGiveRole(['sales.checkout', 'store.logins'], { is_owner: false, permissions: ['sales.checkout'] }, 3)).toBe(true);
    expect(canGiveRole(['sales.checkout', 'store.logins'], { is_owner: false, permissions: ['sales.refund'] }, 3)).toBe(false);
    expect(canGiveRole(['sales.checkout', 'store.logins'], { is_owner: true, permissions: [] }, 3)).toBe(false);
    expect(canGiveRole(['sales.checkout', 'sales.refund', 'store.logins'], { is_owner: true, permissions: [] }, 3)).toBe(true);
  });
});
