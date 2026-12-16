import { Component, DestroyRef, Injector, afterNextRender, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { BillPaymentService } from '../../../../core/services/bill-payment';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { BillPayment } from '../../../../shared/models/billPayment.interface';
import { StoreSettings } from '../../../../shared/models/storeSettings.interface';
import { apiError, money } from '../../../../shared/utils/format';

// Customer receipt for a carrier bill payment, sized to the store's receipt paper.
// Opened in a hidden iframe by PrintService with ?autoprint=1, or directly to preview / reprint.
// The account number is shortened to its last 4 digits.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-bill-receipt-print',
  imports: [DatePipe],
  templateUrl: './bill-receipt-print.html',
  styleUrl: '../../../../shared/styles/receipt.css',
})
export class BillReceiptPrint {
  private route = inject(ActivatedRoute);
  private bills = inject(BillPaymentService);
  private settingsService = inject(StoreSettingsService);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);

  payment = signal<BillPayment | null>(null);
  settings = signal<StoreSettings | null>(null);
  error = signal<string | null>(null);
  autoprint = this.route.snapshot.queryParamMap.get('autoprint') === '1';

  money = money;

  paperWidth = computed(() => this.settings()?.receipt_paper_width_mm ?? 80);

  storeAddress = computed(() => {
    const s = this.settings()?.store;
    if (!s) return '';
    const cityLine = [s.address_city, [s.address_state, s.address_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return [s.address_line1, cityLine].filter(Boolean).join(' · ');
  });

  maskedAccount = computed(() => {
    const n = this.payment()?.account_number ?? '';
    return n.length > 4 ? `•••• ${n.slice(-4)}` : n;
  });

  ngOnInit() {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    forkJoin({ payment: this.bills.getPayment(id), settings: this.settingsService.load() }).subscribe({
      next: ({ payment, settings }) => {
        this.payment.set(payment);
        this.settings.set(settings);
        this.applyPageSize(settings.receipt_paper_width_mm);
        if (this.autoprint) afterNextRender(() => window.print(), { injector: this.injector });
      },
      error: (err) => this.error.set(apiError(err, 'Could not load this payment.')),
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
