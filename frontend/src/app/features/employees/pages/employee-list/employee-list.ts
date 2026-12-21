import { Component, computed, inject, signal, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { EmployeeFormModal } from '../../components/employee-form-modal/employee-form-modal';
import { EmployeeEditModal } from '../../components/employee-edit-modal/employee-edit-modal';
import { User } from '../../../../shared/models/user.interface';
import { EmployeeService } from '../../../../core/services/employee';
import { AuthService } from '../../../../core/services/auth';
import { RoleService } from '../../../../core/services/roles';
import { roleSummary, type PermissionGroup, type Role } from '../../../../core/permissions/permissions';
import { RoleEditorModal } from '../../components/role-editor-modal/role-editor-modal';

// Employees ("Logins and roles"). People: everyone who can log in to the store; tap someone to change their
// details or role, set a new password (when they forgot it and have no email), or turn their login off.
// Roles: what each role can do; the store's own, starting from Owner, Manager, Cashier and Technician.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-employee-list',
  imports: [DatePipe, RouterLink, EmployeeFormModal, EmployeeEditModal, RoleEditorModal],
  templateUrl: './employee-list.html',
})
export class EmployeeList implements OnInit {
  private employeeService = inject(EmployeeService);
  private authService = inject(AuthService);
  private roleService = inject(RoleService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  protected tab = signal<'people' | 'roles'>(this.route.snapshot.queryParamMap.get('tab') === 'roles' ? 'roles' : 'people');
  protected roles = signal<Role[]>([]);
  protected groups = signal<PermissionGroup[]>([]);
  protected editingRole = signal<Role | 'new' | null>(null);

  private rawEmployees = signal<User[]>([]);
  protected searchQuery = signal('');
  protected loading = signal(true);
  protected loadError = signal<string | null>(null);
  protected notice = signal<string | null>(null);

  protected isSuperAdmin = computed(() => this.authService.currentUser()?.role === 'superadmin');
  protected myId = computed(() => this.authService.currentUser()?.id ?? null);

  protected filteredEmployees = computed(() => {
    const query = this.searchQuery().trim().toLowerCase();
    const all = this.rawEmployees();
    if (!query) return all;
    return all.filter(
      (emp) =>
        emp.full_name?.toLowerCase().includes(query) ||
        emp.username?.toLowerCase().includes(query) ||
        emp.email?.toLowerCase().includes(query) ||
        (emp.role_name ?? '').toLowerCase().includes(query)
    );
  });

  protected showCreateModal = signal(false);
  protected editing = signal<User | null>(null);

  ngOnInit(): void {
    this.loadEmployees();
    if (!this.isSuperAdmin()) this.loadRoles();
  }

  showTab(tab: 'people' | 'roles') {
    this.tab.set(tab);
    this.notice.set(null);
    this.router.navigate([], { queryParams: { tab: tab === 'roles' ? 'roles' : null }, replaceUrl: true });
  }

  loadRoles() {
    this.roleService.list().subscribe({
      next: (r) => {
        this.roles.set(r.roles);
        this.groups.set(r.groups);
      },
      error: () => this.loadError.set('Could not load the roles. Check your connection and refresh the page.'),
    });
  }

  roleSummary(r: Role) {
    return roleSummary(r, this.groups());
  }

  peopleWith(r: Role) {
    return r.user_count === 1 ? '1 person' : `${r.user_count} people`;
  }

  onRoleChanged(message: string) {
    this.notice.set(message);
    this.loadRoles();
    this.loadEmployees();
    // My own role may have changed: refresh what the app shows me
    this.authService.me().subscribe({ error: () => undefined });
  }

  loadEmployees() {
    this.employeeService.getEmployees().subscribe({
      next: (data) => {
        this.rawEmployees.set(data);
        this.loading.set(false);
      },
      error: () => {
        this.loading.set(false);
        this.loadError.set('Could not load the list. Check your connection and refresh the page.');
      },
    });
  }

  roleLabel(emp: User) {
    return emp.role_name ?? (emp.role === 'superadmin' ? 'Super admin' : emp.role === 'admin' ? 'Owner' : 'Staff');
  }

  initials(u: User) {
    const name = (u.full_name || u.username || '').trim();
    const parts = name.split(/\s+/);
    return ((parts[0]?.[0] ?? '') + (parts.length > 1 ? parts[parts.length - 1][0] : parts[0]?.[1] ?? '')).toUpperCase();
  }

  onCreated(u: User) {
    this.showCreateModal.set(false);
    this.notice.set(`${u.full_name || u.username} can log in now with username "${u.username}".`);
    this.loadEmployees();
    this.loadRoles();
  }

  onChanged(message: string) {
    this.notice.set(message);
    this.loadEmployees();
    this.loadRoles();
  }
}
