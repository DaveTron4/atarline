import { Injectable, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Router } from '@angular/router';
import { tap } from 'rxjs/operators';
import { AuthResponse } from '../../shared/models/authResponse.interface';
import { environment } from '../../../environments/environment';
import { PlanService } from './plan';
import { StoreSettingsService } from './store-settings';

const STORE_ID_KEY = 'atarline_store_id';
const LOGOUT_REASON_KEY = 'atarline_logout_reason';

export type MyAccount = { username: string; full_name: string | null; email: string | null; role: string; store_id: string };
export type ResetLinkInfo = { username: string; store_name: string; store_id: string };

@Injectable({
  providedIn: 'root'
})
export class AuthService {

  private http = inject(HttpClient);
  private router = inject(Router);
  private planService = inject(PlanService);
  private storeSettings = inject(StoreSettingsService);
  
  private apiUrl = `${environment.apiUrl}/auth`;

  currentUser = signal<AuthResponse['user'] | null>(this.getUserFromStorage());

  // ==========================================================
  // LOGIN METHOD
  // ==========================================================
  login(credentials: { storeId: string; username: string; password: string }) {
    const storeId = credentials.storeId.trim().toLowerCase();
    const payload = {
      subdomain: storeId,
      username: credentials.username,
      password: credentials.password,
    };

    return this.http.post<AuthResponse>(`${this.apiUrl}/login`, payload).pipe(
      tap((response) => {
        localStorage.setItem('atarline_token', response.token);
        
        localStorage.setItem('atarline_user', JSON.stringify(response.user));

        // Remember the Store ID on this device so staff only type it once
        this.saveStoreId(storeId);

        this.currentUser.set(response.user);

        const returnUrl = this.router.routerState.snapshot.root.queryParams['returnUrl'] || '/dashboard';
        this.router.navigateByUrl(returnUrl);
      })
    );
  }

  // ==========================================================
  // LOGOUT METHOD
  // ==========================================================
  /** reason: shown on the login page (e.g. "Your password was changed. Please log in again.") */
  logout(reason?: string) {
    try {
      if (reason) sessionStorage.setItem(LOGOUT_REASON_KEY, reason);
    } catch {
      // Storage unavailable: the login page just won't say why
    }

    localStorage.removeItem('atarline_token');
    localStorage.removeItem('atarline_user');

    this.currentUser.set(null);
    this.planService.clear();
    this.storeSettings.clear();

    this.router.navigate(['/login']);
  }

  // ==========================================================
  // HELPER: AM I LOGGED IN?
  // ==========================================================
  isLoggedIn(): boolean {

    return !!localStorage.getItem('atarline_token');
  }

  // ==========================================================
  // Register Method
  // ==========================================================
  register(data: { username: string; password: string; fullName?: string; tenant_id?: string; role?: string }) {
    return this.http.post<{ id: number; username: string; full_name: string; role: string; tenant_id: string }>(`${this.apiUrl}/register`, data);
  }
  // ==========================================================

  /** Why the last session ended, once (then forgotten) */
  takeLogoutReason(): string | null {
    try {
      const reason = sessionStorage.getItem(LOGOUT_REASON_KEY);
      sessionStorage.removeItem(LOGOUT_REASON_KEY);
      return reason;
    } catch {
      return null;
    }
  }

  // =========================================================
  // Passwords
  // =========================================================
  /** "Forgot your password?": emails a link if the login has an email. The answer is the same either way. */
  forgotPassword(storeId: string, login: string) {
    return this.http.post<{ ok: true }>(`${this.apiUrl}/forgot-password`, { store_id: storeId.trim().toLowerCase(), login: login.trim() });
  }

  checkResetLink(token: string) {
    return this.http.post<ResetLinkInfo>(`${this.apiUrl}/reset-password/check`, { token });
  }

  resetPassword(token: string, password: string) {
    return this.http.post<{ username: string; store_id: string }>(`${this.apiUrl}/reset-password`, { token, password }).pipe(
      tap((r) => this.saveStoreId(r.store_id))
    );
  }

  me() {
    return this.http.get<MyAccount>(`${this.apiUrl}/me`);
  }

  /** Other devices are logged out; this one gets a fresh login */
  changePassword(currentPassword: string, newPassword: string) {
    return this.http
      .post<{ token: string }>(`${this.apiUrl}/change-password`, { current_password: currentPassword, new_password: newPassword })
      .pipe(tap((r) => localStorage.setItem('atarline_token', r.token)));
  }

  updateMyEmail(email: string, currentPassword: string) {
    return this.http.put<{ email: string | null }>(`${this.apiUrl}/me/email`, { email, current_password: currentPassword });
  }

  // =========================================================
  // Store ID remembered on this device (kept after logout)
  // =========================================================
  getSavedStoreId(): string {
    try {
      return localStorage.getItem(STORE_ID_KEY) ?? '';
    } catch {
      return '';
    }
  }

  private saveStoreId(storeId: string) {
    try {
      localStorage.setItem(STORE_ID_KEY, storeId);
    } catch {
      // Storage unavailable (e.g. private mode): staff just type it again next time
    }
  }

  // =========================================================
  // HELPER: Get User from Local Storage
  // ==========================================================
  private getUserFromStorage() {
    const user = localStorage.getItem('atarline_user');
    return user ? JSON.parse(user) : null;
  }

  // =========================================================
  // HELPER: Get Authenticated User
  // =========================================================
  getAuthenticatedUser() {
    return this.currentUser();
  }
}