import { Injectable, inject } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { environment } from '../../../environments/environment';
import type { Permission, PermissionGroup, Role } from '../permissions/permissions';

/** The store's roles (Employees → Roles). Needs "Logins and roles". */
@Injectable({ providedIn: 'root' })
export class RoleService {
  private http = inject(HttpClient);
  private apiUrl = `${environment.apiUrl}/roles`;

  list() {
    return this.http.get<{ roles: Role[]; groups: PermissionGroup[] }>(this.apiUrl);
  }

  create(name: string, permissions: Permission[]) {
    return this.http.post<Role>(this.apiUrl, { name, permissions });
  }

  update(id: number, change: { name?: string; permissions?: Permission[] }) {
    return this.http.put<Role>(`${this.apiUrl}/${id}`, change);
  }

  /** moveTo: the role its logins get (needed when anyone has it) */
  remove(id: number, moveTo?: number) {
    return this.http.delete<{ ok: true; moved: number }>(`${this.apiUrl}/${id}`, {
      params: moveTo ? { move_to: moveTo } : {},
    });
  }
}
