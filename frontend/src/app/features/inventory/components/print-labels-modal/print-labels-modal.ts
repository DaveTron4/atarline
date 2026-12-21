import { AuthService } from '../../../../core/services/auth';
import type { Permission } from '../../../../core/permissions/permissions';
import { Component, computed, inject, input, output, signal, ChangeDetectionStrategy } from '@angular/core';
import { PrintService, labelQuery } from '../../../../core/services/print';
import { ProductService } from '../../../../core/services/product';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { Barcode } from '../../../../shared/components/barcode/barcode';
import { Product } from '../../../../shared/models/product.interface';
import { LABEL_FORMATS, LabelFormat } from '../../../../shared/models/storeSettings.interface';
import { canPrintBarcode, isStoreBarcode } from '../../../../shared/utils/barcode';
import { apiError, money } from '../../../../shared/utils/format';

type Row = { product: Product; copies: number };

// Print price-and-barcode labels for one or more products.
//   * How many of each (starts at what was just received, or 1)
//   * Products without a barcode: admins make one here (the store's own code, shared by every item of that product)
//   * Label stock: the label printer's roll size or Avery 5160 sheets. An admin's choice is saved for the store.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-print-labels-modal',
  imports: [Barcode],
  templateUrl: './print-labels-modal.html',
  host: { '(document:keydown.escape)': 'close.emit()' },
})
export class PrintLabelsModal {
  private productService = inject(ProductService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);

  products = input.required<Product[]>();
  /** How many labels to start with, by product id (e.g. what was just received) */
  copies = input<Record<number, number>>({});
  private auth = inject(AuthService);
  can = (permission: Permission) => this.auth.can(permission);
  /** A product got a barcode here */
  changed = output<Product>();
  close = output<void>();

  formats = LABEL_FORMATS;
  money = money;
  isStoreBarcode = isStoreBarcode;
  Math = Math;

  rows = signal<Row[]>([]);
  format = signal<LabelFormat>('roll_2x1');
  showPrice = signal(true);
  skip = signal(0);
  making = signal<number | null>(null);
  error = signal<string | null>(null);
  printed = signal(false);

  ready = computed(() => this.rows().filter((r) => canPrintBarcode(r.product.barcode) && r.copies > 0));
  total = computed(() => this.ready().reduce((s, r) => s + r.copies, 0));
  withoutBarcode = computed(() => this.rows().filter((r) => !canPrintBarcode(r.product.barcode)));
  sample = computed(() => this.ready()[0]?.product ?? null);
  isSheet = computed(() => this.format() === 'sheet_5160');
  sheets = computed(() => Math.ceil((this.total() + this.skip()) / 30));

  ngOnInit() {
    const start = this.copies();
    this.rows.set(this.products().map((p) => ({ product: p, copies: Math.max(1, Math.min(500, start[p.id] ?? 1)) })));
    const s = this.settingsService.settings();
    if (s) {
      this.format.set(s.label_format ?? 'roll_2x1');
      this.showPrice.set(s.label_show_price ?? true);
    }
    this.settingsService.load().subscribe({
      next: (st) => {
        this.format.set(st.label_format ?? 'roll_2x1');
        this.showPrice.set(st.label_show_price ?? true);
      },
      error: () => undefined,
    });
  }

  setCopies(row: Row, value: number) {
    const n = Math.max(0, Math.min(500, Math.floor(Number(value) || 0)));
    this.rows.update((rows) => rows.map((r) => (r === row ? { ...r, copies: n } : r)));
  }

  /** Label stock and price on/off: kept for the whole store when an admin changes them */
  setFormat(value: LabelFormat) {
    this.format.set(value);
    if (value !== 'sheet_5160') this.skip.set(0);
    this.save({ label_format: value });
  }

  setShowPrice(value: boolean) {
    this.showPrice.set(value);
    this.save({ label_show_price: value });
  }

  private save(change: { label_format?: LabelFormat; label_show_price?: boolean }) {
    if (!this.can('store.settings')) return;
    this.settingsService.update(change).subscribe({ error: () => undefined });
  }

  makeBarcode(row: Row) {
    this.making.set(row.product.id);
    this.error.set(null);
    this.productService.makeBarcode(row.product.id).subscribe({
      next: (p) => {
        this.making.set(null);
        this.rows.update((rows) => rows.map((r) => (r.product.id === p.id ? { ...r, product: p } : r)));
        this.changed.emit(p);
      },
      error: (err) => {
        this.making.set(null);
        this.error.set(apiError(err, 'Could not make a barcode.'));
      },
    });
  }

  makeAll() {
    const next = this.withoutBarcode()[0];
    if (!next) return;
    this.productService.makeBarcode(next.product.id).subscribe({
      next: (p) => {
        this.rows.update((rows) => rows.map((r) => (r.product.id === p.id ? { ...r, product: p } : r)));
        this.changed.emit(p);
        this.makeAll();
      },
      error: (err) => this.error.set(apiError(err, 'Could not make a barcode.')),
    });
  }

  private items(): Array<[number, number]> {
    return this.ready().map((r) => [r.product.id, r.copies]);
  }

  preview() {
    window.open(`/print/labels?${labelQuery(this.items(), this.isSheet() ? this.skip() : 0)}&format=${this.format()}`, '_blank');
  }

  print() {
    if (!this.total()) return;
    this.printService.printLabels(this.items(), this.isSheet() ? this.skip() : 0, this.format());
    this.printed.set(true);
  }
}
