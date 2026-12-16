import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService, ResetLinkInfo } from '../../../../core/services/auth';
import { StoreMark } from '../../../../shared/components/store-mark/store-mark';

// The page the reset email links to (/reset-password?token=...). It first checks the link and says which
// store and login it's for, then sets the new password. Works whether or not someone is logged in.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-reset-password',
  imports: [RouterLink, StoreMark],
  template: `
    <div class="w-full max-w-md">
      <div class="mb-6 flex flex-col items-center text-center">
        <app-store-mark [name]="'T'" [size]="56" />
        <h1 class="mt-4 text-[1.75rem] font-bold leading-tight text-ink">Set a new password</h1>
      </div>

      <div class="panel p-6 sm:p-8">
        @if (state() === 'checking') {
          <p class="text-muted" role="status">Checking your link…</p>
        } @else if (state() === 'bad') {
          <div class="flex flex-col gap-4" role="alert">
            <h2 class="text-xl font-bold text-ink">This link doesn't work anymore</h2>
            <p class="text-ink-2">{{ error() }}</p>
            <a routerLink="/forgot-password" class="btn-primary-action w-full text-center text-base">Email me a new link</a>
          </div>
        } @else if (state() === 'done') {
          <div class="flex flex-col gap-4" role="status">
            <h2 class="text-xl font-bold text-ink">Your password is changed</h2>
            <p class="text-ink-2">Log in with your new password. Any other device that was logged in has been logged out.</p>
            <a routerLink="/login" class="btn-primary-action w-full text-center text-base">Log in</a>
          </div>
        } @else {
          <form class="flex flex-col gap-5" (submit)="$event.preventDefault(); save()">
            @if (info(); as i) {
              <p class="rounded-[12px] bg-surface-2 p-4 text-ink-2">
                For <strong class="text-ink">{{ i.username }}</strong> at <strong class="text-ink">{{ i.store_name }}</strong>
                <span class="block text-sm text-muted">Store ID: {{ i.store_id }}</span>
              </p>
            }
            <label class="field">New password
              <input [type]="show() ? 'text' : 'password'" [value]="password()" (input)="password.set($any($event.target).value)"
                     autocomplete="new-password" minlength="8" />
              <span class="text-sm font-normal text-muted">At least 8 characters. A short sentence is easy to remember.</span>
            </label>
            <label class="field">Type it again
              <input [type]="show() ? 'text' : 'password'" [value]="again()" (input)="again.set($any($event.target).value)" autocomplete="new-password" />
            </label>
            <label class="flex items-center gap-2 text-ink-2">
              <input type="checkbox" [checked]="show()" (change)="show.set($any($event.target).checked)" /> Show password
            </label>
            @if (error()) { <p class="alert-error" role="alert">{{ error() }}</p> }
            <button type="submit" class="btn-primary-action w-full text-base" [disabled]="saving()">
              {{ saving() ? 'Saving…' : 'Save new password' }}
            </button>
          </form>
        }
      </div>

      <p class="mt-6 text-center text-ink-2"><a class="font-semibold" routerLink="/login">Back to log in</a></p>
    </div>
  `,
})
export class ResetPassword {
  private auth = inject(AuthService);
  private route = inject(ActivatedRoute);

  private token = this.route.snapshot.queryParamMap.get('token') ?? '';
  state = signal<'checking' | 'ready' | 'bad' | 'done'>('checking');
  info = signal<ResetLinkInfo | null>(null);
  password = signal('');
  again = signal('');
  show = signal(false);
  saving = signal(false);
  error = signal<string | null>(null);

  ngOnInit() {
    if (!this.token) {
      this.error.set('The link is missing part of its address. Ask for a new one.');
      this.state.set('bad');
      return;
    }
    this.auth.checkResetLink(this.token).subscribe({
      next: (i) => {
        this.info.set(i);
        this.state.set('ready');
      },
      error: (err) => {
        this.error.set(err?.error?.error ?? 'This link has expired or was already used. Ask for a new one.');
        this.state.set('bad');
      },
    });
  }

  save() {
    if (this.password().length < 8) {
      this.error.set('Use at least 8 characters.');
      return;
    }
    if (this.password() !== this.again()) {
      this.error.set('The two passwords are different. Type them again.');
      return;
    }
    this.error.set(null);
    this.saving.set(true);
    this.auth.resetPassword(this.token, this.password()).subscribe({
      next: () => {
        this.saving.set(false);
        this.state.set('done');
      },
      error: (err) => {
        this.saving.set(false);
        const message = err?.error?.error ?? 'Something went wrong. Please try again.';
        // An expired or used link can't be fixed by typing again
        if (err?.status === 400 && /expired|used/i.test(message)) this.state.set('bad');
        this.error.set(message);
      },
    });
  }
}
