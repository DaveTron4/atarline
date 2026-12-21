import { Component, EventEmitter, Input, OnInit, Output, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { EmployeeService } from '../../../../core/services/employee';
import { User } from '../../../../shared/models/user.interface';
import { environment } from '../../../../../environments/environment';
import { RolePicker } from '../role-picker/role-picker';
import type { PermissionGroup, Role } from '../../../../core/permissions/permissions';

interface Tenant {
  id: string;
  store_name: string;
  subdomain: string;
}

// Add a login ("Logins and roles"), with one of the store's roles. The email is optional but lets the person reset a forgotten password themselves.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-employee-form-modal',
  imports: [RolePicker],
  template: `
    <div class="modal-overlay" (click)="close.emit()">
      <div class="modal-box max-w-xl" role="dialog" aria-modal="true" aria-labelledby="add-emp-title" (click)="$event.stopPropagation()">
        <div class="mb-4 flex items-start justify-between gap-3">
          <h2 id="add-emp-title" class="text-xl font-bold text-ink">Add employee</h2>
          <button type="button" class="icon-btn shrink-0 text-2xl" aria-label="Close" (click)="close.emit()">&times;</button>
        </div>
        @if (error()) { <div class="alert-error mb-4" role="alert">{{ error() }}</div> }

        <form class="grid gap-4 sm:grid-cols-2" (submit)="$event.preventDefault(); save()">
          @if (isSuperAdmin) {
            <label class="field sm:col-span-2">Store
              <select [value]="tenantId()" (change)="tenantId.set($any($event.target).value)">
                <option value="">Pick a store…</option>
                @for (t of tenants(); track t.id) { <option [value]="t.id">{{ t.store_name }} ({{ t.subdomain }})</option> }
              </select>
            </label>
          }
          <label class="field sm:col-span-2">Name
            <input type="text" [value]="name()" (input)="name.set($any($event.target).value)" autocomplete="off" />
          </label>
          <label class="field">Username
            <input type="text" [value]="username()" (input)="username.set($any($event.target).value)" autocapitalize="none" autocomplete="off" spellcheck="false" />
            <span class="text-sm font-normal text-muted">What they type to log in. No spaces.</span>
          </label>
          <label class="field">Email (optional)
            <input type="email" [value]="email()" (input)="email.set($any($event.target).value)" autocomplete="off" />
            <span class="text-sm font-normal text-muted">Lets them reset a forgotten password.</span>
          </label>
          <label class="field sm:col-span-2">Password
            <input [type]="show() ? 'text' : 'password'" [value]="password()" (input)="password.set($any($event.target).value)" autocomplete="new-password" />
            <span class="text-sm font-normal text-muted">At least 8 characters. Give it to them; they can change it under My account.</span>
          </label>
          <label class="flex items-center gap-2 text-ink-2 sm:col-span-2">
            <input type="checkbox" [checked]="show()" (change)="show.set($any($event.target).checked)" /> Show password
          </label>

          <fieldset class="sm:col-span-2">
            <legend class="mb-2 font-semibold text-ink">What can they do?</legend>
            @if (isSuperAdmin) {
              <div class="grid gap-2 sm:grid-cols-2" role="radiogroup">
                @for (r of legacyRoles; track r.value) {
                  <button type="button" role="radio" [attr.aria-checked]="role() === r.value" (click)="role.set(r.value)"
                          class="choice text-left" [class.choice-selected]="role() === r.value">
                    <span class="block font-semibold">{{ r.label }}</span>
                    <span class="block text-sm text-muted">{{ r.help }}</span>
                  </button>
                }
              </div>
            } @else {
              <app-role-picker [roles]="roles" [groups]="groups" [value]="roleId()" label="Role" (pick)="roleId.set($event)" />
              <p class="mt-2 text-sm text-muted">Change what each role can do under Roles.</p>
            }
          </fieldset>

          <div class="flex justify-end gap-2 sm:col-span-2">
            <button type="button" class="btn-outline" (click)="close.emit()">Cancel</button>
            <button type="submit" class="btn-primary-action" [disabled]="saving()">{{ saving() ? 'Adding…' : 'Add employee' }}</button>
          </div>
        </form>
      </div>
    </div>
  `,
  host: { '(document:keydown.escape)': 'close.emit()' },
})
export class EmployeeFormModal implements OnInit {
  @Input() isSuperAdmin = false;
  /** The store's roles (not used by the superadmin, who adds Owners or Cashiers to any store) */
  @Input() roles: Role[] = [];
  @Input() groups: PermissionGroup[] = [];
  @Output() close = new EventEmitter<void>();
  @Output() created = new EventEmitter<User>();

  private employeeService = inject(EmployeeService);
  private http = inject(HttpClient);

  legacyRoles = [
    { value: 'employee', label: 'Cashier', help: 'Sales, repairs, bill pay and customers.' },
    { value: 'admin', label: 'Owner', help: 'Everything, including settings and logins.' },
  ];

  tenants = signal<Tenant[]>([]);
  tenantId = signal('');
  name = signal('');
  username = signal('');
  email = signal('');
  password = signal('');
  show = signal(false);
  role = signal('employee');
  roleId = signal<number | null>(null);
  saving = signal(false);
  error = signal<string | null>(null);

  ngOnInit() {
    if (this.isSuperAdmin) this.loadTenants();
    // New logins start as Cashiers (or the store's smallest role)
    const start = this.roles.find((r) => r.name.toLowerCase() === 'cashier') ??
      [...this.roles].filter((r) => !r.is_owner).sort((a, b) => a.permissions.length - b.permissions.length)[0];
    this.roleId.set(start?.id ?? null);
  }

  private loadTenants() {
    const superAdminSecret = localStorage.getItem('atarline_super_admin_secret') || '';
    this.http
      .get<Tenant[]>(`${environment.apiUrl}/tenants`, { headers: { 'x-super-admin-secret': superAdminSecret } })
      .subscribe({
        next: (tenants) => this.tenants.set(tenants.filter((t) => t.subdomain !== 'system')),
        error: () => this.error.set('Could not load the stores.'),
      });
  }

  save() {
    if (!this.name().trim() || !this.username().trim()) return this.error.set('Fill in their name and a username.');
    if (/\s/.test(this.username().trim())) return this.error.set('The username can\'t have spaces.');
    if (this.password().length < 8) return this.error.set('The password needs at least 8 characters.');
    if (this.isSuperAdmin && !this.tenantId()) return this.error.set('Pick a store.');

    this.error.set(null);
    this.saving.set(true);
    this.employeeService
      .createEmployee({
        full_name: this.name().trim(),
        username: this.username().trim(),
        email: this.email().trim() || undefined,
        password: this.password(),
        ...(this.isSuperAdmin ? { role: this.role() } : this.roleId() ? { role_id: this.roleId()! } : {}),
        ...(this.isSuperAdmin ? { tenant_id: this.tenantId() } : {}),
      })
      .subscribe({
        next: (u) => {
          this.saving.set(false);
          this.created.emit(u);
        },
        error: (err) => {
          this.saving.set(false);
          this.error.set(err?.error?.error ?? 'Could not add the employee. Please try again.');
        },
      });
  }
}
