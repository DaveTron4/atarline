import { Injectable, effect, signal } from '@angular/core';

export type ThemeMode = 'light' | 'dark' | 'system';
const KEY = 'atarline_theme';

// Light or dark mode: each person's choice, saved in this browser. "system" follows the computer's setting.
// Sets data-theme="light|dark" on <html>; the colors live in styles.css.
@Injectable({ providedIn: 'root' })
export class ThemeService {
  private media = typeof window !== 'undefined' && typeof window.matchMedia === 'function' ? window.matchMedia('(prefers-color-scheme: dark)') : null;
  private systemDark = signal(this.media?.matches ?? false);

  mode = signal<ThemeMode>(this.read());

  constructor() {
    this.media?.addEventListener('change', (e) => this.systemDark.set(e.matches));
    effect(() => {
      const dark = this.mode() === 'dark' || (this.mode() === 'system' && this.systemDark());
      document.documentElement.setAttribute('data-theme', dark ? 'dark' : 'light');
      try {
        localStorage.setItem(KEY, this.mode());
      } catch {
        /* private browsing: the choice just isn't remembered */
      }
    });
  }

  isDark() {
    return this.mode() === 'dark' || (this.mode() === 'system' && this.systemDark());
  }

  set(mode: ThemeMode) {
    this.mode.set(mode);
  }

  toggle() {
    this.mode.set(this.isDark() ? 'light' : 'dark');
  }

  private read(): ThemeMode {
    try {
      const saved = localStorage.getItem(KEY);
      if (saved === 'light' || saved === 'dark' || saved === 'system') return saved;
    } catch {
      /* ignore */
    }
    return 'light';
  }
}
