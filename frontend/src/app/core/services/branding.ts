import { Injectable } from '@angular/core';
import { INK, isHex, readableFill } from '../../shared/utils/color';

export type Palette = { primary: string; accent: string; alert: string };

export const DEFAULT_PALETTE: Palette = { primary: '#1E8BF0', accent: '#DEF01D', alert: '#F0281D' };

/** Ready-made palettes a store can start from */
export const PALETTE_PRESETS: Array<Palette & { name: string }> = [
  { name: 'Fresh', ...DEFAULT_PALETTE },
  { name: 'Ocean', primary: '#0F6CBD', accent: '#5EE0C4', alert: '#D13438' },
  { name: 'Forest', primary: '#1D7A4F', accent: '#F2C94C', alert: '#D64545' },
  { name: 'Grape', primary: '#6B3FD4', accent: '#FFB347', alert: '#E0245E' },
  { name: 'Sunset', primary: '#E2541B', accent: '#FFD23F', alert: '#B3261E' },
  { name: 'Graphite', primary: '#334155', accent: '#A3E635', alert: '#DC2626' },
];

const KEY = 'atarline_palette';

// Applies the store's three colors to the whole app (CSS variables on <html>), keeping text readable.
// The last palette is remembered in this browser so the login screen and first paint use it too.
@Injectable({ providedIn: 'root' })
export class BrandingService {
  constructor() {
    this.apply(this.saved(), false);
  }

  apply(palette: Partial<Palette> | null | undefined, remember = true) {
    const p: Palette = {
      primary: isHex(palette?.primary) ? palette!.primary! : DEFAULT_PALETTE.primary,
      accent: isHex(palette?.accent) ? palette!.accent! : DEFAULT_PALETTE.accent,
      alert: isHex(palette?.alert) ? palette!.alert! : DEFAULT_PALETTE.alert,
    };
    const primary = readableFill(p.primary);
    const accent = readableFill(p.accent);
    const style = document.documentElement.style;
    style.setProperty('--brand-primary', primary.fill);
    style.setProperty('--brand-on-primary', primary.on);
    style.setProperty('--brand-accent', p.accent);
    // The accent is a highlighter: dark text when it's light, otherwise whatever reads best
    style.setProperty('--brand-on-accent', accent.on === INK || accent.fill === p.accent ? accent.on : INK);
    style.setProperty('--brand-alert', p.alert);
    if (remember) {
      try {
        localStorage.setItem(KEY, JSON.stringify(p));
      } catch {
        /* ignore */
      }
    }
    return p;
  }

  reset() {
    try {
      localStorage.removeItem(KEY);
    } catch {
      /* ignore */
    }
    this.apply(DEFAULT_PALETTE, false);
  }

  private saved(): Partial<Palette> | null {
    try {
      return JSON.parse(localStorage.getItem(KEY) ?? 'null');
    } catch {
      return null;
    }
  }
}
