import { Component, DestroyRef, Injector, afterNextRender, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { ProductService } from '../../../../core/services/product';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { Barcode } from '../../../../shared/components/barcode/barcode';
import { Product } from '../../../../shared/models/product.interface';
import { LabelFormat } from '../../../../shared/models/storeSettings.interface';
import { canPrintBarcode } from '../../../../shared/utils/barcode';
import { apiError, money } from '../../../../shared/utils/format';

type Label = { key: string; product: Product } | { key: string; product: null };

/** Page and label sizes in inches. Avery 5160: 3 x 10 labels of 2.625" x 1" on US Letter. */
const SIZES: Record<LabelFormat, { w: number; h: number; sheet?: { cols: number; rows: number; top: number; left: number; gap: number } }> = {
  roll_2x1: { w: 2, h: 1 },
  roll_225x125: { w: 2.25, h: 1.25 },
  sheet_5160: { w: 2.625, h: 1, sheet: { cols: 3, rows: 10, top: 0.5, left: 0.1875, gap: 0.125 } },
};

// Product labels: name, price and a scannable barcode. /print/labels?items=12x3,15x1&skip=0
//   Roll formats print one label per page, sized to the label printer's roll.
//   Sheets fill Avery 5160 pages; skip leaves the first labels of a used sheet blank.
// Opened in a hidden iframe by PrintService with ?autoprint=1, or directly to preview.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-labels-print',
  imports: [Barcode],
  templateUrl: './labels-print.html',
  styleUrl: './labels-print.css',
})
export class LabelsPrint {
  private route = inject(ActivatedRoute);
  private products = inject(ProductService);
  private settingsService = inject(StoreSettingsService);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);

  money = money;
  error = signal<string | null>(null);
  autoprint = this.route.snapshot.queryParamMap.get('autoprint') === '1';

  format = signal<LabelFormat>('roll_2x1');
  showPrice = signal(true);
  labels = signal<Label[]>([]);
  missing = signal<string[]>([]);
  /** Real labels (not the blank spots left for a used sheet) */
  count = computed(() => this.labels().filter((l) => l.product).length);

  size = computed(() => SIZES[this.format()]);
  isSheet = computed(() => !!this.size().sheet);
  /** Sheets: labels split into pages of 30 */
  pages = computed(() => {
    const per = this.size().sheet ? this.size().sheet!.cols * this.size().sheet!.rows : 1;
    const all = this.labels();
    const out: Label[][] = [];
    for (let i = 0; i < all.length; i += per) out.push(all.slice(i, i + per));
    return out;
  });

  ngOnInit() {
    const q = this.route.snapshot.queryParamMap;
    const wanted = (q.get('items') ?? '')
      .split(',')
      .map((part) => part.split('x').map(Number))
      .filter(([id, n]) => Number.isInteger(id) && id > 0 && Number.isInteger(n) && n > 0)
      .map(([id, n]) => [id, Math.min(n, 500)] as const);
    const skip = Math.max(0, Math.min(29, Number(q.get('skip') ?? 0) || 0));

    forkJoin({ settings: this.settingsService.load(), products: this.products.getProducts({ includeInactive: true }) }).subscribe({
      next: ({ settings, products }) => {
        const format = (q.get('format') as LabelFormat) in SIZES ? (q.get('format') as LabelFormat) : settings.label_format ?? 'roll_2x1';
        this.format.set(format);
        this.showPrice.set(settings.label_show_price ?? true);
        const byId = new Map(products.map((p) => [p.id, p]));
        const labels: Label[] = [];
        const missing: string[] = [];
        if (SIZES[format].sheet) for (let i = 0; i < skip; i++) labels.push({ key: `skip${i}`, product: null });
        for (const [id, n] of wanted) {
          const p = byId.get(id);
          if (!p) continue;
          if (!canPrintBarcode(p.barcode)) {
            missing.push(p.name);
            continue;
          }
          for (let i = 0; i < n; i++) labels.push({ key: `${id}-${i}`, product: p });
        }
        this.labels.set(labels);
        this.missing.set(missing);
        this.applyPageSize(format);
        if (this.autoprint && labels.some((l) => l.product)) afterNextRender(() => setTimeout(() => window.print(), 50), { injector: this.injector });
      },
      error: (err) => this.error.set(apiError(err, 'Could not load the products.')),
    });
  }

  print() {
    window.print();
  }

  private applyPageSize(format: LabelFormat) {
    const s = SIZES[format];
    const style = document.createElement('style');
    style.textContent = s.sheet ? '@page { size: letter; margin: 0; }' : `@page { size: ${s.w}in ${s.h}in; margin: 0; }`;
    document.head.appendChild(style);
    this.destroyRef.onDestroy(() => style.parentNode?.removeChild(style));
  }
}
