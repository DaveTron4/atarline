import { Component, DestroyRef, Injector, afterNextRender, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { SaleService } from '../../../../core/services/sale';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { SaleDetail } from '../../../../shared/models/sale.interface';
import { StoreSettings } from '../../../../shared/models/storeSettings.interface';
import { apiError, money } from '../../../../shared/utils/format';

// Customer receipt for a sale or refund, sized to the store's receipt paper.
// Opened in a hidden iframe by PrintService with ?autoprint=1, or directly to preview / reprint.
// Phones show their IMEI so the receipt doubles as proof of purchase for warranty and returns.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-sale-receipt-print',
  imports: [DatePipe],
  templateUrl: './sale-receipt-print.html',
  styleUrl: '../../../../shared/styles/receipt.css',
})
export class SaleReceiptPrint {
  private route = inject(ActivatedRoute);
  private sales = inject(SaleService);
  private settingsService = inject(StoreSettingsService);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);

  sale = signal<SaleDetail | null>(null);
  settings = signal<StoreSettings | null>(null);
  error = signal<string | null>(null);
  autoprint = this.route.snapshot.queryParamMap.get('autoprint') === '1';

  money = money;
  Number = Number;

  /** Under a phone on the receipt: "128GB · Blue · Unlocked" */
  phoneLine(i: { storage?: string | null; color?: string | null; carrier_lock: string | null }) {
    return [i.storage, i.color, i.carrier_lock].filter(Boolean).join(' · ');
  }

  paperWidth = computed(() => this.settings()?.receipt_paper_width_mm ?? 80);

  storeAddress = computed(() => {
    const s = this.settings()?.store;
    if (!s) return '';
    const cityLine = [s.address_city, [s.address_state, s.address_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return [s.address_line1, cityLine].filter(Boolean).join(' · ');
  });

  savings = computed(() =>
    (this.sale()?.items ?? []).reduce((sum, i) => {
      const list = Number(i.list_price ?? 0);
      const paid = Number(i.price_at_sale);
      return list > paid && paid >= 0 ? sum + (list - paid) * i.quantity : sum;
    }, 0)
  );

  ngOnInit() {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    forkJoin({ sale: this.sales.getSale(id), settings: this.settingsService.load() }).subscribe({
      next: ({ sale, settings }) => {
        this.sale.set(sale);
        this.settings.set(settings);
        this.applyPageSize(settings.receipt_paper_width_mm);
        if (this.autoprint) afterNextRender(() => window.print(), { injector: this.injector });
      },
      error: (err) => this.error.set(apiError(err, 'Could not load this sale.')),
    });
  }

  print() {
    window.print();
  }

  private applyPageSize(widthMm: number) {
    const style = document.createElement('style');
    style.textContent = `@page { size: ${widthMm}mm auto; margin: 0; }`;
    document.head.appendChild(style);
    this.destroyRef.onDestroy(() => style.parentNode?.removeChild(style));
  }
}
