import { userCan } from '../permissions/permissions';
import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient } from '@angular/common/http';
import { Observable, map } from 'rxjs';
import { environment } from '../../../environments/environment';

const KEY = 'atarline_cost_unlock';
type Unlock = { token: string; expires_at: string };

const read = (): Unlock | null => {
  try {
    const raw = sessionStorage.getItem(KEY);
    return raw ? (JSON.parse(raw) as Unlock) : null;
  } catch {
    return null;
  }
};
const write = (u: Unlock | null) => {
  try {
    if (u) sessionStorage.setItem(KEY, JSON.stringify(u));
    else sessionStorage.removeItem(KEY);
  } catch {
    // Storage unavailable: the unlock lasts until the page reloads
  }
};

// Who sees costs, commissions and profit: admins, and an admin with a cost PIN only after typing it (then for
// 15 minutes, in this browser tab). The server decides; this keeps the screens in step and sends the unlock
// (X-Cost-Unlock, added by the auth interceptor). AuthService tells it who is logged in.
@Injectable({ providedIn: 'root' })
export class CostsService {
  private http = inject(HttpClient);

  private admin = signal(false);
  private hasPin = signal(false);
  private unlock = signal<Unlock | null>(read());
  private now = signal(Date.now());

  /** Goes up whenever what the server sends changes (unlocked or locked): pages with costs load again */
  version = signal(0);
  /** The "type your PIN" dialog (in the main layout) */
  dialogOpen = signal(false);

  private unlockedUntil = computed(() => {
    const u = this.unlock();
    const until = u ? new Date(u.expires_at).getTime() : 0;
    return until > this.now() ? until : null;
  });
  /** An admin with a PIN who hasn't typed it */
  locked = computed(() => this.admin() && this.hasPin() && this.unlockedUntil() === null);
  /** Costs can be shown on screen */
  visible = computed(() => this.admin() && !this.locked());
  /** An admin with a PIN: the top bar shows the lock */
  usesPin = computed(() => this.admin() && this.hasPin());
  minutesLeft = computed(() => {
    const until = this.unlockedUntil();
    return until ? Math.max(1, Math.ceil((until - this.now()) / 60_000)) : 0;
  });

  constructor() {
    // Re-lock when the 15 minutes end, so costs don't stay on screen
    setInterval(() => {
      const wasUnlocked = this.unlockedUntil() !== null;
      this.now.set(Date.now());
      if (wasUnlocked && this.unlockedUntil() === null) this.lock();
    }, 15_000);
  }

  setUser(user: { role: string; hasCostPin?: boolean; permissions?: string[] } | null) {
    this.admin.set(userCan(user, 'money.costs'));
    this.hasPin.set(!!user?.hasCostPin);
    if (!user) this.clear();
  }

  setHasPin(hasPin: boolean) {
    if (hasPin === this.hasPin()) return;
    this.hasPin.set(hasPin);
    this.clear();
    this.version.update((v) => v + 1);
  }

  /** The unlock to send with requests, while it lasts */
  token(): string | null {
    return this.unlockedUntil() !== null ? this.unlock()!.token : null;
  }

  /** Check the PIN. Answers with an error message, or null when it unlocked. */
  unlockWith(pin: string): Observable<string | null> {
    return this.http
      .post<{ ok: boolean; error?: string } & Partial<Unlock>>(`${environment.apiUrl}/auth/unlock-costs`, { pin })
      .pipe(
        map((r) => {
          if (!r.ok || !r.token || !r.expires_at) return r.error ?? "That PIN isn't right.";
          const u = { token: r.token, expires_at: r.expires_at };
          write(u);
          this.now.set(Date.now());
          this.unlock.set(u);
          this.version.update((v) => v + 1);
          return null;
        })
      );
  }

  lock() {
    if (!this.unlock()) return;
    this.clear();
    this.version.update((v) => v + 1);
  }

  /** The server answered "locked": the unlock ended, or a PIN was set or changed on another device */
  serverSaysLocked() {
    if (!this.admin()) return;
    if (!this.hasPin()) this.setHasPin(true);
    else if (this.unlockedUntil() !== null) this.lock();
  }

  private clear() {
    write(null);
    this.unlock.set(null);
  }
}
