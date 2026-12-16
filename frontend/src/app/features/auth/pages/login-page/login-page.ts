import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { StoreMark } from '../../../../shared/components/store-mark/store-mark';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { RouterLink } from '@angular/router';

// Services
import { AuthService } from '../../../../core/services/auth';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  standalone: true,
  selector: 'app-login-page',
  imports: [ReactiveFormsModule, RouterLink, StoreMark],
  templateUrl: './login-page.html',
  styleUrls: ['./login-page.css'],
})
export class LoginPage {
  private authService = inject(AuthService);

  errorMessage = signal<string | null>(null);
  /** Why the last session ended (password changed elsewhere, login turned off...), if it ended on its own */
  logoutReason = this.authService.takeLogoutReason();
  submitting = signal(false);

  loginForm = new FormGroup({
    // Pre-filled with the Store ID last used on this device
    storeId: new FormControl(this.authService.getSavedStoreId(), { nonNullable: true, validators: [Validators.required] }),
    username: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    password: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
  });

  onSubmit() {
    if (this.loginForm.invalid) {
      this.errorMessage.set('Please fill in your Store ID, username and password.');
      return;
    }

    this.errorMessage.set(null);
    this.submitting.set(true);

    this.authService.login(this.loginForm.getRawValue()).subscribe({
      next: () => {
        // Login successful, navigation is handled by the AuthService
        this.submitting.set(false);
      },
      error: (err) => {
        this.submitting.set(false);
        if (err?.status === 429 || err?.status === 403) {
          this.errorMessage.set(err.error?.error ?? 'Too many attempts. Please wait and try again.');
        } else {
          this.errorMessage.set('Login failed. Check your Store ID, username and password.');
        }
      },
    });
  }
}
