import { Component, computed, inject, input, output, ChangeDetectionStrategy } from '@angular/core';
import { AuthService } from '../../../../core/services/auth';
import { canGiveRole, roleSummary, type PermissionGroup, type Role } from '../../../../core/permissions/permissions';

// Pick one of the store's roles for a login. Roles that can do more than your own are shown but can't be picked
// (the server refuses them too).
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-role-picker',
  template: `
    <div class="grid gap-2 sm:grid-cols-2" role="radiogroup" [attr.aria-label]="label()">
      @for (r of roles(); track r.id) {
        <button type="button" role="radio" [attr.aria-checked]="value() === r.id" [disabled]="disabled() || !canGive(r)"
                (click)="pick.emit(r.id)" class="choice text-left disabled:cursor-not-allowed disabled:opacity-60"
                [class.choice-selected]="value() === r.id">
          <span class="block font-semibold">{{ r.name }}</span>
          <span class="block text-sm text-muted">{{ summary(r) }}</span>
          @if (!canGive(r)) { <span class="mt-1 block text-xs text-muted">{{ r.is_owner ? 'Only an Owner can give this' : 'Can do things your role can\\'t' }}</span> }
        </button>
      }
    </div>
  `,
})
export class RolePicker {
  roles = input.required<Role[]>();
  groups = input.required<PermissionGroup[]>();
  value = input<number | null>(null);
  disabled = input(false);
  label = input('Role');
  pick = output<number>();

  private auth = inject(AuthService);
  private allCount = computed(() => this.groups().reduce((n, g) => n + g.permissions.length, 0));

  canGive(r: Role) {
    if (this.value() === r.id) return true;   // what they have now stays selectable
    return canGiveRole(this.auth.currentUser()?.permissions, r, this.allCount()) || this.auth.currentUser()?.role === 'superadmin';
  }

  summary(r: Role) {
    return roleSummary(r, this.groups());
  }
}
