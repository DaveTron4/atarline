import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth';
import { StoreMark } from '../../../../shared/components/store-mark/store-mark';

// "Forgot your password?": emails a reset link to the login's email address.
// The answer never says whether the login exists or has an email, so it can't be used to find accounts;
// instead it explains both cases, including what to do without an email (ask an admin).
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-forgot-password',
  imports: [RouterLink, StoreMark],
  template: `
    <div class="w-full max-w-md">
      <div class="mb-6 flex flex-col items-center text-center">
        <app-store-mark [name]="'T'" [size]="56" />
        <h1 class="mt-4 text-[1.75rem] font-bold leading-tight text-ink">Forgot your password?</h1>
        <p class="mt-1 text-muted">We'll email you a link to set a new one.</p>
      </div>

      <div class="panel p-6 sm:p-8">
        @if (!sent()) {
          <form class="flex flex-col gap-5" (submit)="$event.preventDefault(); send()">
            <label class="field">Store ID
              <input type="text" [value]="storeId()" (input)="storeId.set($any($event.target).value)"
                     autocapitalize="none" autocomplete="organization" spellcheck="false" placeholder="e.g. mainstreet" />
            </label>
            <label class="field">Username or email
              <input type="text" [value]="login()" (input)="login.set($any($event.target).value)"
                     autocapitalize="none" autocomplete="username" spellcheck="false" />
            </label>
            @if (error()) { <p class="alert-error" role="alert">{{ error() }}</p> }
            <button type="submit" class="btn-primary-action w-full text-base" [disabled]="sending()">
              {{ sending() ? 'Sending…' : 'Email me a link' }}
            </button>
          </form>
        } @else {
          <div class="flex flex-col gap-4" role="status">
            <h2 class="text-xl font-bold text-ink">Check your email</h2>
            <p class="text-ink-2">
              If <strong>{{ login() }}</strong> at <strong>{{ storeId() }}</strong> has an email address, a link is on its way.
              It works for 1 hour. If you don't see it in a few minutes, look in your spam folder.
            </p>
            <div class="rounded-[12px] bg-surface-2 p-4 text-ink-2">
              <p class="font-semibold text-ink">No email on your login?</p>
              <p class="mt-1">Ask your store's admin to set a new password for you. They can do it under Employees.</p>
            </div>
            <button type="button" class="btn-outline" (click)="sent.set(false)">Try a different username</button>
          </div>
        }
      </div>

      <p class="mt-6 text-center text-ink-2"><a class="font-semibold" routerLink="/login">Back to log in</a></p>
    </div>
  `,
})
export class ForgotPassword {
  private auth = inject(AuthService);

  storeId = signal(this.auth.getSavedStoreId());
  login = signal('');
  sending = signal(false);
  sent = signal(false);
  error = signal<string | null>(null);

  send() {
    if (!this.storeId().trim() || !this.login().trim()) {
      this.error.set('Type your Store ID and your username or email.');
      return;
    }
    this.error.set(null);
    this.sending.set(true);
    this.auth.forgotPassword(this.storeId(), this.login()).subscribe({
      next: () => {
        this.sending.set(false);
        this.sent.set(true);
      },
      error: (err) => {
        this.sending.set(false);
        this.error.set(err?.error?.error ?? 'Something went wrong. Please try again.');
      },
    });
  }
}
