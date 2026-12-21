import { Component, EventEmitter, Input, OnInit, Output, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { EmployeeService } from '../../../../core/services/employee';
import { User } from '../../../../shared/models/user.interface';
import { RolePicker } from '../role-picker/role-picker';
import { canGiveRole, type Permission, type PermissionGroup, type Role } from '../../../../core/permissions/permissions';
import { AuthService } from '../../../../core/services/auth';

// One login ("Logins and roles"): name, email and role; a new password when they forgot it and have no email;
// and turning the login off when they leave (their sales and history stay).
// For yourself: details only. Your own password is under My account, and you can't change your own
// role or turn off your own login, so a store can't lock itself out.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-employee-edit-modal',
  imports: [RouterLink, RolePicker],
  template: `
    <div class="modal-overlay items-start overflow-y-auto" (click)="close.emit()">
      <div class="modal-box my-6 max-w-xl" role="dialog" aria-modal="true" aria-labelledby="edit-emp-title" (click)="$event.stopPropagation()">
        <div class="mb-4 flex items-start justify-between gap-3">
          <div>
            <h2 id="edit-emp-title" class="text-xl font-bold text-ink">{{ employee.full_name || employee.username }}</h2>
            <p class="text-sm text-muted">Username: {{ employee.username }}</p>
          </div>
          <button type="button" class="icon-btn shrink-0 text-2xl" aria-label="Close" (click)="close.emit()">&times;</button>
        </div>
        @if (error()) { <div class="alert-error mb-4" role="alert">{{ error() }}</div> }
        @if (locked) {
          <div class="mb-4 rounded-[12px] bg-surface-3 p-4 text-ink-2">
            {{ employee.role_name }} can do things your role can't, so only an Owner can change this login.
          </div>
        } @else {
        @if (employee.disabled_at) {
          <div class="mb-4 rounded-[12px] bg-surface-3 p-4 text-ink-2">This login is turned off. They can't log in until you turn it back on.</div>
        }

        <!-- Details -->
        <form class="grid gap-4 sm:grid-cols-2" (submit)="$event.preventDefault(); saveDetails()">
          <label class="field sm:col-span-2">Name
            <input type="text" [value]="name()" (input)="name.set($any($event.target).value)" autocomplete="off" />
          </label>
          <label class="field sm:col-span-2">Email
            <input type="email" [value]="email()" (input)="email.set($any($event.target).value)" autocomplete="off" />
            <span class="text-sm font-normal text-muted">Where "Forgot your password?" sends their reset link.</span>
          </label>
          <fieldset class="sm:col-span-2" [disabled]="isSelf">
            <legend class="mb-2 font-semibold text-ink">Role</legend>
            @if (roles.length) {
              <app-role-picker [roles]="roles" [groups]="groups" [value]="roleId()" [disabled]="isSelf" label="Role" (pick)="roleId.set($event)" />
            } @else {
              <p class="text-ink-2">{{ employee.role_name || 'No role' }}</p>
            }
            @if (isSelf) { <p class="mt-2 text-sm text-muted">You can't change your own role. Ask an Owner.</p> }
          </fieldset>
          <div class="flex justify-end sm:col-span-2">
            <button type="submit" class="btn-primary-action" [disabled]="busy()">{{ busy() === 'details' ? 'Saving…' : 'Save changes' }}</button>
          </div>
        </form>

        <!-- Password -->
        <section class="mt-6 border-t border-line pt-5" aria-labelledby="emp-pw-title">
          <h3 id="emp-pw-title" class="font-bold text-ink">Set a new password</h3>
          @if (isSelf) {
            <p class="mt-1 text-sm text-muted">To change your own password, go to <a routerLink="/account" (click)="close.emit()" class="font-semibold">My account</a>.</p>
          } @else {
            <p class="mb-3 mt-1 text-sm text-muted">For when they forgot it. They'll be logged out everywhere; give them the new one.</p>
            <form class="flex flex-col gap-3 sm:flex-row sm:items-end" (submit)="$event.preventDefault(); setPassword()">
              <label class="field flex-1">New password
                <input [type]="show() ? 'text' : 'password'" [value]="password()" (input)="password.set($any($event.target).value)" autocomplete="new-password" />
              </label>
              <button type="submit" class="btn-outline" [disabled]="busy()">{{ busy() === 'password' ? 'Saving…' : 'Set password' }}</button>
            </form>
            <label class="mt-2 flex items-center gap-2 text-sm text-ink-2">
              <input type="checkbox" [checked]="show()" (change)="show.set($any($event.target).checked)" /> Show password
            </label>
          }
        </section>

        <!-- Login on or off -->
        @if (!isSelf) {
          <section class="mt-6 border-t border-line pt-5" aria-labelledby="emp-off-title">
            @if (employee.disabled_at) {
              <h3 id="emp-off-title" class="font-bold text-ink">Turn their login back on</h3>
              <p class="mb-3 mt-1 text-sm text-muted">They can log in again with their old password.</p>
              <button type="button" class="btn-outline" [disabled]="busy()" (click)="setOn(true)">{{ busy() === 'on' ? 'Saving…' : 'Turn login on' }}</button>
            } @else {
              <h3 id="emp-off-title" class="font-bold text-ink">They left the store?</h3>
              <p class="mb-3 mt-1 text-sm text-muted">Turn off their login. They're logged out right away; their sales and repairs stay in the history.</p>
              @if (!confirmOff()) {
                <button type="button" class="btn-danger-outline" [disabled]="busy()" (click)="confirmOff.set(true)">Turn off login</button>
              } @else {
                <div class="flex flex-wrap items-center gap-2" role="group" aria-label="Confirm">
                  <span class="font-semibold text-ink">Turn off {{ employee.full_name || employee.username }}'s login?</span>
                  <button type="button" class="btn-danger-outline" [disabled]="busy()" (click)="setOn(false)">{{ busy() === 'off' ? 'Turning off…' : 'Yes, turn it off' }}</button>
                  <button type="button" class="btn-quiet" (click)="confirmOff.set(false)">Cancel</button>
                </div>
              }
            }
          </section>
        }
        }
      </div>
    </div>
  `,
  host: { '(document:keydown.escape)': 'close.emit()' },
})
export class EmployeeEditModal implements OnInit {
  @Input({ required: true }) employee!: User;
  @Input() isSelf = false;
  /** The store's roles (empty for the superadmin looking at another store) */
  @Input() roles: Role[] = [];
  @Input() groups: PermissionGroup[] = [];
  @Output() close = new EventEmitter<void>();
  /** Something was saved; the message says what (shown on the list) */
  @Output() changed = new EventEmitter<string>();

  private employees = inject(EmployeeService);
  private auth = inject(AuthService);

  /** A login whose role can do more than yours (an Owner, for a Manager): the server refuses changes to it */
  get locked() {
    if (this.auth.currentUser()?.role === 'superadmin' || this.isSelf) return false;
    const allCount = this.groups.reduce((n, g) => n + g.permissions.length, 0);
    return !canGiveRole(this.auth.currentUser()?.permissions, { is_owner: !!this.employee.is_owner, permissions: (this.employee.role_permissions ?? []) as Permission[] }, allCount);
  }

  name = signal('');
  email = signal('');
  roleId = signal<number | null>(null);
  password = signal('');
  show = signal(false);
  confirmOff = signal(false);
  busy = signal<'details' | 'password' | 'on' | 'off' | null>(null);
  error = signal<string | null>(null);

  private get who() {
    return this.employee.full_name || this.employee.username;
  }

  ngOnInit() {
    this.name.set(this.employee.full_name ?? '');
    this.email.set(this.employee.email ?? '');
    this.roleId.set(this.employee.role_id ?? null);
  }

  private fail = (fallback: string) => (err: { error?: { error?: string } }) => {
    this.busy.set(null);
    this.error.set(err?.error?.error ?? fallback);
  };

  saveDetails() {
    this.error.set(null);
    this.busy.set('details');
    const change: { full_name: string | null; email: string | null; role_id?: number } = {
      full_name: this.name().trim() || null,
      email: this.email().trim() || null,
    };
    if (!this.isSelf && this.roleId() && this.roleId() !== this.employee.role_id) change.role_id = this.roleId()!;
    this.employees.updateEmployee(this.employee.id!, change).subscribe({
      next: () => {
        this.busy.set(null);
        this.changed.emit(`Saved ${this.name().trim() || this.employee.username}'s details.`);
        this.close.emit();
      },
      error: this.fail('Could not save the changes.'),
    });
  }

  setPassword() {
    if (this.password().length < 8) return this.error.set('The new password needs at least 8 characters.');
    this.error.set(null);
    this.busy.set('password');
    this.employees.setPassword(this.employee.id!, this.password()).subscribe({
      next: () => {
        this.busy.set(null);
        this.changed.emit(`New password set for ${this.who}. Give it to them; they can change it under My account.`);
        this.close.emit();
      },
      error: this.fail('Could not set the password.'),
    });
  }

  setOn(on: boolean) {
    this.error.set(null);
    this.busy.set(on ? 'on' : 'off');
    this.employees.setLoginOn(this.employee.id!, on).subscribe({
      next: () => {
        this.busy.set(null);
        this.changed.emit(on ? `${this.who} can log in again.` : `${this.who}'s login is turned off.`);
        this.close.emit();
      },
      error: this.fail('Could not change the login.'),
    });
  }
}
