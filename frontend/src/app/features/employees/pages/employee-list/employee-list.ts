import { Component, computed, inject, signal, OnInit, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { EmployeeFormModal } from '../../components/employee-form-modal/employee-form-modal';
import { EmployeeEditModal } from '../../components/employee-edit-modal/employee-edit-modal';
import { User } from '../../../../shared/models/user.interface';
import { EmployeeService } from '../../../../core/services/employee';
import { AuthService } from '../../../../core/services/auth';

// Employees (admins): everyone who can log in to the store. Tap someone to change their details, set a
// new password (when they forgot it and have no email), or turn their login off when they leave.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-employee-list',
  imports: [DatePipe, RouterLink, EmployeeFormModal, EmployeeEditModal],
  templateUrl: './employee-list.html',
})
export class EmployeeList implements OnInit {
  private employeeService = inject(EmployeeService);
  private authService = inject(AuthService);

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
        this.roleLabel(emp.role).toLowerCase().includes(query)
    );
  });

  protected showCreateModal = signal(false);
  protected editing = signal<User | null>(null);

  ngOnInit(): void {
    this.loadEmployees();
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

  roleLabel(role: string) {
    return role === 'admin' ? 'Admin' : role === 'superadmin' ? 'Super admin' : 'Staff';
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
  }

  onChanged(message: string) {
    this.notice.set(message);
    this.loadEmployees();
  }
}
