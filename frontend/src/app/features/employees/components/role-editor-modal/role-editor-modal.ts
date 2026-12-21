import { Component, computed, inject, input, OnInit, output, signal, ChangeDetectionStrategy } from '@angular/core';
import { RoleService } from '../../../../core/services/roles';
import { AuthService } from '../../../../core/services/auth';
import type { Permission, PermissionGroup, Role } from '../../../../core/permissions/permissions';

// Make or change a role: its name and, by area, what it allows. The Owner role is shown read-only (it can always
// do everything). Deleting a role that people have moves them to another role first.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-role-editor-modal',
  template: `
    <div class="modal-overlay items-start overflow-y-auto" (click)="close.emit()">
      <div class="modal-box my-6 max-w-2xl" role="dialog" aria-modal="true" aria-labelledby="role-title" (click)="$event.stopPropagation()">
        <div class="mb-4 flex items-start justify-between gap-3">
          <h2 id="role-title" class="text-xl font-bold text-ink">{{ role() ? (role()!.is_owner ? 'Owner' : 'Edit role') : 'New role' }}</h2>
          <button type="button" class="icon-btn shrink-0 text-2xl" aria-label="Close" (click)="close.emit()">&times;</button>
        </div>
        @if (error()) { <div class="alert-error mb-4" role="alert">{{ error() }}</div> }

        @if (role()?.is_owner) {
          <p class="mb-4 rounded-[12px] bg-surface-3 p-4 text-ink-2">
            Owners can always do everything, so the store can never lock itself out. This role can't be changed or deleted,
            and the store always keeps at least one Owner who can log in.
          </p>
        }

        <form class="space-y-5" (submit)="$event.preventDefault(); save()">
          @if (!role()?.is_owner) {
            <div class="grid gap-4 sm:grid-cols-2">
              <label class="field">Name
                <input type="text" maxlength="50" [value]="name()" (input)="name.set($any($event.target).value)" autocomplete="off" placeholder="e.g. Shift lead" />
              </label>
              @if (!role()) {
                <label class="field">Start from
                  <select (change)="startFrom($any($event.target).value)">
                    <option value="">Nothing ticked</option>
                    @for (r of others(); track r.id) { <option [value]="r.id">{{ r.name }}</option> }
                  </select>
                </label>
              }
            </div>
          }

          <div class="space-y-4">
            @for (g of groups(); track g.group) {
              <fieldset class="rounded-[12px] border border-line p-4" [disabled]="readOnly()">
                <legend class="px-1 font-semibold text-ink">{{ g.group }}</legend>
                <div class="grid gap-x-4 gap-y-2 sm:grid-cols-2">
                  @for (p of g.permissions; track p.key) {
                    <label class="flex items-start gap-2 text-sm" [class.opacity-60]="!readOnly() && !mine(p.key)">
                      <input type="checkbox" class="mt-0.5 shrink-0" [checked]="has(p.key)" [disabled]="!readOnly() && !mine(p.key)"
                             (change)="toggle(p.key, $any($event.target).checked)" />
                      <span>
                        <span class="font-medium text-ink">{{ p.label }}</span>
                        @if (p.hint) { <span class="block text-muted">{{ p.hint }}</span> }
                      </span>
                    </label>
                  }
                </div>
              </fieldset>
            }
          </div>
          @if (!readOnly() && notAllMine()) {
            <p class="text-sm text-muted">Greyed-out boxes are things your own role can't do, so you can't give them out.</p>
          }

          @if (!readOnly() && !confirmDelete()) {
            <div class="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
              <div>
                @if (role()) {
                  <button type="button" class="btn-danger-outline" [disabled]="busy()" (click)="askDelete()">Delete role</button>
                }
              </div>
              <div class="flex gap-2">
                <button type="button" class="btn-outline" (click)="close.emit()">Cancel</button>
                <button type="submit" class="btn-primary-action" [disabled]="busy()">{{ busy() === 'save' ? 'Saving…' : role() ? 'Save role' : 'Add role' }}</button>
              </div>
            </div>
          }
        </form>

        @if (confirmDelete() && role(); as r) {
          <section class="mt-4 border-t border-line pt-4" aria-labelledby="del-title">
            <h3 id="del-title" class="font-bold text-ink">Delete {{ r.name }}?</h3>
            <label class="field mt-2">{{ r.user_count === 1 ? 'The 1 person' : r.user_count > 1 ? 'The ' + r.user_count + ' people' : 'Anyone' }} with this role move to
              <select (change)="moveTo.set(+$any($event.target).value || null)">
                @for (o of others(); track o.id) { <option [value]="o.id" [selected]="o.id === moveTo()">{{ o.name }}</option> }
              </select>
            </label>
            <div class="mt-3 flex flex-wrap gap-2">
              <button type="button" class="btn-danger-outline" [disabled]="busy() || !moveTo()" (click)="remove()">{{ busy() === 'delete' ? 'Deleting…' : 'Yes, delete it' }}</button>
              <button type="button" class="btn-quiet" (click)="confirmDelete.set(false)">Cancel</button>
            </div>
          </section>
        }
      </div>
    </div>
  `,
  host: { '(document:keydown.escape)': 'close.emit()' },
})
export class RoleEditorModal implements OnInit {
  /** The role to change; none for a new one */
  role = input<Role | null>(null);
  roles = input.required<Role[]>();
  groups = input.required<PermissionGroup[]>();
  close = output<void>();
  /** Saved or deleted; the message says what */
  changed = output<string>();

  private roleService = inject(RoleService);
  private auth = inject(AuthService);

  name = signal('');
  picked = signal<Permission[]>([]);
  busy = signal<'save' | 'delete' | null>(null);
  error = signal<string | null>(null);
  confirmDelete = signal(false);
  moveTo = signal<number | null>(null);

  others = computed(() => this.roles().filter((r) => r.id !== this.role()?.id));
  readOnly = computed(() => !!this.role()?.is_owner || (!!this.role() && !this.role()!.permissions.every((p) => this.mine(p))));
  notAllMine = computed(() => this.groups().some((g) => g.permissions.some((p) => !this.mine(p.key))));

  ngOnInit() {
    const r = this.role();
    this.name.set(r?.name ?? '');
    this.picked.set(r ? [...r.permissions] : []);
    // Where its people go by default: Cashier if there is one, else the first other role
    const others = this.roles().filter((o) => o.id !== r?.id && !o.is_owner);
    this.moveTo.set((others.find((o) => o.name.toLowerCase() === 'cashier') ?? others[0])?.id ?? null);
    if (r && !r.is_owner && this.readOnly()) {
      this.error.set('This role can do things your role can\'t, so only an Owner can change it.');
    }
  }

  askDelete() {
    this.confirmDelete.set(true);
    // The dialog can be taller than the screen: bring the question into view
    setTimeout(() => document.getElementById('del-title')?.scrollIntoView({ block: 'center' }));
  }

  mine(p: Permission) {
    return this.auth.can(p);
  }

  has(p: Permission) {
    return this.role()?.is_owner || this.picked().includes(p);
  }

  toggle(p: Permission, on: boolean) {
    this.picked.update((list) => (on ? [...new Set([...list, p])] : list.filter((x) => x !== p)));
  }

  startFrom(id: string) {
    const from = this.roles().find((r) => r.id === Number(id));
    this.picked.set(from ? from.permissions.filter((p) => this.mine(p)) : []);
  }

  save() {
    const name = this.name().trim();
    if (!name) return this.error.set('Give the role a name.');
    this.error.set(null);
    this.busy.set('save');
    const r = this.role();
    const req = r ? this.roleService.update(r.id, { name, permissions: this.picked() }) : this.roleService.create(name, this.picked());
    req.subscribe({
      next: (saved) => {
        this.busy.set(null);
        this.changed.emit(r ? `Saved the ${saved.name} role. It applies right away.` : `Added the ${saved.name} role.`);
        this.close.emit();
      },
      error: (err) => {
        this.busy.set(null);
        this.error.set(err?.error?.error ?? 'Could not save the role.');
      },
    });
  }

  remove() {
    const r = this.role();
    if (!r) return;
    this.error.set(null);
    this.busy.set('delete');
    this.roleService.remove(r.id, this.moveTo() ?? undefined).subscribe({
      next: (res) => {
        this.busy.set(null);
        const to = this.roles().find((o) => o.id === this.moveTo())?.name;
        this.changed.emit(res.moved ? `Deleted ${r.name}. ${res.moved === 1 ? 'The person' : `The ${res.moved} people`} with it are now ${to}.` : `Deleted ${r.name}.`);
        this.close.emit();
      },
      error: (err) => {
        this.busy.set(null);
        this.error.set(err?.error?.error ?? 'Could not delete the role.');
      },
    });
  }
}
