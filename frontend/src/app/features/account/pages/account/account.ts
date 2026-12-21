import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { AuthService, MyAccount } from '../../../../core/services/auth';

// My account (everyone): change my password, and the email "Forgot your password?" sends to.
// Admins also set a cost PIN here: with one, costs stay hidden on their login until it's typed.
// Both need the current password, so someone using a computer left logged in can't take over the login.
import { onlyDigits } from '../../../../shared/components/cost-pin-dialog/cost-pin-dialog';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-account',
  template: `
    <div class="page max-w-3xl">
      <header>
        <h1 class="page-title">My account</h1>
        <p class="page-subtitle">Your password, and the email for resetting it.</p>
      </header>

      @if (me(); as m) {
        <section class="panel" aria-labelledby="who-title">
          <h2 id="who-title" class="panel-title mb-3">Your login</h2>
          <dl class="grid gap-3 sm:grid-cols-3">
            <div><dt class="text-sm text-muted">Store ID</dt><dd class="font-semibold text-ink">{{ m.store_id }}</dd></div>
            <div><dt class="text-sm text-muted">Username</dt><dd class="font-semibold text-ink">{{ m.username }}</dd></div>
            <div><dt class="text-sm text-muted">Role</dt><dd class="font-semibold text-ink">{{ m.role_name || (m.role === 'superadmin' ? 'Super admin' : m.role === 'admin' ? 'Owner' : 'Staff') }}</dd></div>
          </dl>
        </section>
      }

      <!-- Password -->
      <section class="panel" aria-labelledby="pw-title">
        <h2 id="pw-title" class="panel-title mb-1">Change your password</h2>
        <p class="mb-4 text-sm text-muted">Any other computer or phone logged in as you will be logged out.</p>
        @if (pwError()) { <div class="alert-error mb-4" role="alert">{{ pwError() }}</div> }
        @if (pwDone()) { <div class="alert-success mb-4" role="status">Password changed. Other devices have been logged out.</div> }
        <form class="grid gap-4 sm:grid-cols-2" (submit)="$event.preventDefault(); changePassword()">
          <label class="field sm:col-span-2">Current password
            <input [type]="showPw() ? 'text' : 'password'" [value]="current()" (input)="current.set($any($event.target).value)" autocomplete="current-password" />
          </label>
          <label class="field">New password
            <input [type]="showPw() ? 'text' : 'password'" [value]="next()" (input)="next.set($any($event.target).value)" autocomplete="new-password" />
            <span class="text-sm font-normal text-muted">At least 8 characters.</span>
          </label>
          <label class="field">Type it again
            <input [type]="showPw() ? 'text' : 'password'" [value]="again()" (input)="again.set($any($event.target).value)" autocomplete="new-password" />
          </label>
          <label class="flex items-center gap-2 text-ink-2 sm:col-span-2">
            <input type="checkbox" [checked]="showPw()" (change)="showPw.set($any($event.target).checked)" /> Show passwords
          </label>
          <div class="flex justify-end sm:col-span-2">
            <button type="submit" class="btn-primary-action" [disabled]="savingPw()">{{ savingPw() ? 'Saving…' : 'Change password' }}</button>
          </div>
        </form>
      </section>

      <!-- Email -->
      <section class="panel" aria-labelledby="email-title">
        <h2 id="email-title" class="panel-title mb-1">Email for password resets</h2>
        <p class="mb-4 text-sm text-muted">
          If you forget your password, "Forgot your password?" sends a link here.
          @if (!me()?.email) { <strong class="text-ink">You don't have one yet.</strong> }
        </p>
        @if (emailError()) { <div class="alert-error mb-4" role="alert">{{ emailError() }}</div> }
        @if (emailDone()) { <div class="alert-success mb-4" role="status">Email saved.</div> }
        <form class="grid gap-4 sm:grid-cols-2" (submit)="$event.preventDefault(); saveEmail()">
          <label class="field">Email
            <input type="email" [value]="email()" (input)="email.set($any($event.target).value)" autocomplete="email" />
          </label>
          <label class="field">Current password
            <input type="password" [value]="emailPw()" (input)="emailPw.set($any($event.target).value)" autocomplete="current-password" />
          </label>
          <div class="flex justify-end sm:col-span-2">
            <button type="submit" class="btn-primary-action" [disabled]="savingEmail()">{{ savingEmail() ? 'Saving…' : 'Save email' }}</button>
          </div>
        </form>
      </section>

      <!-- Cost PIN (roles that can see costs) -->
      @if (seesCosts()) {
        <section class="panel" aria-labelledby="pin-title">
          <h2 id="pin-title" class="panel-title mb-1">Cost PIN</h2>
          <p class="mb-4 text-sm text-muted">
            For a computer staff or customers can see. With a PIN, costs, commissions and profit stay hidden on your login
            until you type it, then show for 15 minutes. Staff never see them either way.
            @if (me()?.has_cost_pin) { <strong class="text-ink">Your PIN is on.</strong> } @else { <strong class="text-ink">You don't have one: costs are always shown to you.</strong> }
          </p>
          @if (pinError()) { <div class="alert-error mb-4" role="alert">{{ pinError() }}</div> }
          @if (pinDone()) { <div class="alert-success mb-4" role="status">{{ pinDone() }}</div> }
          <form #pinForm class="grid items-end gap-4 sm:grid-cols-3" (submit)="$event.preventDefault(); savePin(pinForm)">
            <label class="field">{{ me()?.has_cost_pin ? 'New PIN' : 'PIN' }} <span class="font-normal text-muted">(4 to 8 digits)</span>
              <input type="password" inputmode="numeric" maxlength="8" autocomplete="off" [value]="pin()" (input)="pin.set(digits($event))" />
            </label>
            <label class="field">PIN again
              <input type="password" inputmode="numeric" maxlength="8" autocomplete="off" [value]="pinAgain()" (input)="pinAgain.set(digits($event))" />
            </label>
            <label class="field">Current password
              <input type="password" [value]="pinPw()" (input)="pinPw.set($any($event.target).value)" autocomplete="current-password" />
            </label>
            <div class="flex flex-wrap justify-end gap-2 sm:col-span-3">
              @if (me()?.has_cost_pin) {
                <button type="button" class="btn-outline" [disabled]="savingPin()" (click)="removePin(pinForm)">Turn the PIN off</button>
              }
              <button type="submit" class="btn-primary-action" [disabled]="savingPin()">
                {{ savingPin() ? 'Saving…' : me()?.has_cost_pin ? 'Change PIN' : 'Set PIN' }}
              </button>
            </div>
          </form>
        </section>
      }
    </div>
  `,
})
export class Account {
  private auth = inject(AuthService);

  me = signal<MyAccount | null>(null);
  /** Only roles that can see costs have a cost PIN */
  seesCosts = () => this.me()?.permissions ? this.me()!.permissions!.includes('money.costs') || this.me()!.role === 'superadmin' : this.auth.can('money.costs');

  current = signal('');
  next = signal('');
  again = signal('');
  showPw = signal(false);
  savingPw = signal(false);
  pwError = signal<string | null>(null);
  pwDone = signal(false);

  email = signal('');
  emailPw = signal('');
  savingEmail = signal(false);
  emailError = signal<string | null>(null);
  emailDone = signal(false);

  digits = onlyDigits;
  pin = signal('');
  pinAgain = signal('');
  pinPw = signal('');
  savingPin = signal(false);
  pinError = signal<string | null>(null);
  pinDone = signal<string | null>(null);

  ngOnInit() {
    this.auth.me().subscribe({
      next: (m) => {
        this.me.set(m);
        this.email.set(m.email ?? '');
      },
      error: () => undefined,
    });
  }

  changePassword() {
    this.pwDone.set(false);
    if (!this.current()) return this.pwError.set('Type your current password.');
    if (this.next().length < 8) return this.pwError.set('The new password needs at least 8 characters.');
    if (this.next() !== this.again()) return this.pwError.set('The two new passwords are different. Type them again.');
    this.pwError.set(null);
    this.savingPw.set(true);
    this.auth.changePassword(this.current(), this.next()).subscribe({
      next: () => {
        this.savingPw.set(false);
        this.pwDone.set(true);
        this.current.set('');
        this.next.set('');
        this.again.set('');
      },
      error: (err) => {
        this.savingPw.set(false);
        this.pwError.set(err?.error?.error ?? 'Could not change the password.');
      },
    });
  }

  saveEmail() {
    this.emailDone.set(false);
    if (!this.emailPw()) return this.emailError.set('Type your current password to save the email.');
    this.emailError.set(null);
    this.savingEmail.set(true);
    this.auth.updateMyEmail(this.email(), this.emailPw()).subscribe({
      next: (r) => {
        this.savingEmail.set(false);
        this.emailDone.set(true);
        this.emailPw.set('');
        this.email.set(r.email ?? '');
        this.me.update((m) => (m ? { ...m, email: r.email } : m));
      },
      error: (err) => {
        this.savingEmail.set(false);
        this.emailError.set(err?.error?.error ?? 'Could not save the email.');
      },
    });
  }

  /** The boxes themselves (what was typed may not have reached the signals yet) */
  private readPinForm(form: HTMLFormElement) {
    const [pin, again, pw] = Array.from(form.querySelectorAll('input')).map((i) => i.value);
    this.pin.set((pin ?? '').replace(/\D/g, ''));
    this.pinAgain.set((again ?? '').replace(/\D/g, ''));
    this.pinPw.set(pw ?? '');
  }

  savePin(form: HTMLFormElement) {
    this.readPinForm(form);
    this.pinDone.set(null);
    if (!/^\d{4,8}$/.test(this.pin())) return this.pinError.set('The PIN must be 4 to 8 digits.');
    if (this.pin() !== this.pinAgain()) return this.pinError.set('The two PINs are different. Type them again.');
    if (!this.pinPw()) return this.pinError.set('Type your current password to save the PIN.');
    this.pinError.set(null);
    this.savingPin.set(true);
    const hadPin = !!this.me()?.has_cost_pin;
    this.auth.setCostPin(this.pin(), this.pinPw()).subscribe({
      next: () => {
        this.savingPin.set(false);
        this.pinDone.set(hadPin ? 'PIN changed. Costs are hidden until you type it.' : 'PIN set. Costs are hidden until you type it (the lock at the top).');
        this.clearPinForm(form);
        this.me.update((m) => (m ? { ...m, has_cost_pin: true } : m));
      },
      error: (err) => {
        this.savingPin.set(false);
        this.pinError.set(err?.error?.error ?? 'Could not save the PIN.');
      },
    });
  }

  removePin(form: HTMLFormElement) {
    this.readPinForm(form);
    this.pinDone.set(null);
    if (!this.pinPw()) return this.pinError.set('Type your current password to turn the PIN off.');
    this.pinError.set(null);
    this.savingPin.set(true);
    this.auth.removeCostPin(this.pinPw()).subscribe({
      next: () => {
        this.savingPin.set(false);
        this.pinDone.set('PIN turned off. Costs are always shown to you.');
        this.clearPinForm(form);
        this.me.update((m) => (m ? { ...m, has_cost_pin: false } : m));
      },
      error: (err) => {
        this.savingPin.set(false);
        this.pinError.set(err?.error?.error ?? 'Could not turn the PIN off.');
      },
    });
  }

  private clearPinForm(form: HTMLFormElement) {
    form.reset();   // the boxes themselves (what was typed may never have been drawn from the signals)
    this.pin.set('');
    this.pinAgain.set('');
    this.pinPw.set('');
  }
}
