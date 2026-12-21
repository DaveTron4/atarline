import { CanActivateFn, Router } from '@angular/router';
import { inject } from '@angular/core';
import { AuthService } from '../services/auth';
import type { Permission } from '../permissions/permissions';

/** Pages for logins whose role has this permission (the server checks every request too) */
export const permissionGuard = (permission: Permission): CanActivateFn => () => {
  if (inject(AuthService).can(permission)) return true;
  inject(Router).navigate(['/dashboard']);
  return false;
};
