import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideDynamicIcon, provideLucideIcons, LucideSun, LucideMoon, LucideMonitorSmartphone, LucideCheck, LucideShoppingCart, LucideReceipt, LucideBell, LucideCalculator } from '@lucide/angular';

import { BrandingService, DEFAULT_PALETTE, PALETTE_PRESETS, Palette } from '../../../../core/services/branding';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { ThemeService } from '../../../../core/services/theme';
import { StoreSettings } from '../../../../shared/models/storeSettings.interface';
import { StoreMark } from '../../../../shared/components/store-mark/store-mark';
import { isHex, readableFill } from '../../../../shared/utils/color';
import { apiError } from '../../../../shared/utils/format';

const TIME_ZONES = [
  { value: 'America/New_York', label: 'Eastern' },
  { value: 'America/Chicago', label: 'Central' },
  { value: 'America/Denver', label: 'Mountain' },
  { value: 'America/Phoenix', label: 'Arizona' },
  { value: 'America/Los_Angeles', label: 'Pacific' },
  { value: 'America/Anchorage', label: 'Alaska' },
  { value: 'Pacific/Honolulu', label: 'Hawaii' },
  { value: 'America/Puerto_Rico', label: 'Puerto Rico' },
];

type ColorKey = keyof Palette;

// Store settings (admins): how the app looks (the store's colors, light or dark) and the store's details.
// Settings that belong to one task stay on that page (tax on Checkout, closing on End of day, ...);
// the bottom of this page links to them.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-settings',
  imports: [RouterLink, LucideDynamicIcon, StoreMark],
  templateUrl: './settings.html',
  providers: [
    provideLucideIcons(LucideSun, LucideMoon, LucideMonitorSmartphone, LucideCheck, LucideShoppingCart, LucideReceipt, LucideBell, LucideCalculator),
  ],
})
export class Settings {
  private settingsService = inject(StoreSettingsService);
  private branding = inject(BrandingService);
  theme = inject(ThemeService);

  presets = PALETTE_PRESETS;
  timeZones = TIME_ZONES;
  colorRows: { key: ColorKey; label: string; help: string }[] = [
    { key: 'primary', label: 'Main color', help: 'Buttons, links and the selected menu item' },
    { key: 'accent', label: 'Highlight color', help: 'Marks what needs someone today, like a highlighter' },
    { key: 'alert', label: 'Warning color', help: 'Errors, refunds and things that are late' },
  ];

  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  // ---------- colors ----------
  private saved = signal<Palette>(DEFAULT_PALETTE);
  palette = signal<Palette>(DEFAULT_PALETTE);
  savingColors = signal(false);
  colorsChanged = computed(() => {
    const a = this.palette();
    const b = this.saved();
    return a.primary !== b.primary || a.accent !== b.accent || a.alert !== b.alert;
  });
  selectedPreset = computed(() => {
    const p = this.palette();
    return this.presets.find((x) => x.primary === p.primary && x.accent === p.accent && x.alert === p.alert)?.name ?? null;
  });
  /** The app darkens a main color that is too light for white text; say so */
  primaryAdjusted = computed(() => readableFill(this.palette().primary).fill.toUpperCase() !== this.palette().primary.toUpperCase());

  // ---------- store details ----------
  storeName = signal('');
  contactPhone = signal('');
  contactEmail = signal('');
  address = signal('');
  city = signal('');
  state = signal('');
  zip = signal('');
  timezone = signal('America/New_York');
  savingStore = signal(false);

  ngOnInit() {
    this.settingsService.load().subscribe({
      next: (s) => this.fill(s),
      error: (err) => this.error.set(apiError(err, 'Could not load the settings.')),
    });
  }

  ngOnDestroy() {
    // Leaving without saving: put the store's saved colors back
    if (this.colorsChanged()) this.branding.apply(this.saved());
  }

  private fill(s: StoreSettings) {
    const p = { primary: s.brand_primary, accent: s.brand_accent, alert: s.brand_alert };
    this.saved.set(p);
    this.palette.set(p);
    const st = s.store;
    this.storeName.set(st?.store_name ?? '');
    this.contactPhone.set(st?.contact_phone ?? '');
    this.contactEmail.set(st?.contact_email ?? '');
    this.address.set(st?.address_line1 ?? '');
    this.city.set(st?.address_city ?? '');
    this.state.set(st?.address_state ?? '');
    this.zip.set(st?.address_zip ?? '');
    this.timezone.set(s.timezone);
    if (!this.timeZones.some((z) => z.value === s.timezone)) this.timeZones = [...TIME_ZONES, { value: s.timezone, label: s.timezone }];
  }

  // ---------- colors ----------

  choosePreset(p: Palette) {
    this.preview({ primary: p.primary, accent: p.accent, alert: p.alert });
  }

  setColor(key: ColorKey, value: string) {
    let v = value.trim();
    if (v && !v.startsWith('#')) v = '#' + v;
    if (!isHex(v)) return; // typing a code: wait until it's complete
    this.preview({ ...this.palette(), [key]: v.toUpperCase() });
  }

  /** Shows the colors across the whole app right away; Save keeps them */
  private preview(p: Palette) {
    this.palette.set(p);
    this.notice.set(null);
    this.branding.apply(p, false);
  }

  undoColors() {
    this.preview(this.saved());
  }

  saveColors() {
    const p = this.palette();
    this.savingColors.set(true);
    this.error.set(null);
    this.settingsService.update({ brand_primary: p.primary, brand_accent: p.accent, brand_alert: p.alert }).subscribe({
      next: (s) => {
        this.savingColors.set(false);
        this.saved.set({ primary: s.brand_primary, accent: s.brand_accent, alert: s.brand_alert });
        this.notice.set('Saved. Everyone at the store sees the new colors the next time they open Atarline.');
      },
      error: (err) => {
        this.savingColors.set(false);
        this.error.set(apiError(err, 'Could not save the colors.'));
      },
    });
  }

  // ---------- store details ----------

  saveStore() {
    if (!this.storeName().trim()) {
      this.error.set('Enter the store name.');
      return;
    }
    const orNull = (v: string) => v.trim() || null;
    this.savingStore.set(true);
    this.error.set(null);
    this.settingsService
      .update({
        timezone: this.timezone(),
        store: {
          store_name: this.storeName().trim(),
          contact_phone: orNull(this.contactPhone()),
          contact_email: orNull(this.contactEmail()),
          address_line1: orNull(this.address()),
          address_city: orNull(this.city()),
          address_state: orNull(this.state()),
          address_zip: orNull(this.zip()),
        },
      })
      .subscribe({
        next: (s) => {
          this.savingStore.set(false);
          this.fill(s);
          this.notice.set('Saved the store details.');
        },
        error: (err) => {
          this.savingStore.set(false);
          this.error.set(apiError(err, 'Could not save the store details.'));
        },
      });
  }
}
