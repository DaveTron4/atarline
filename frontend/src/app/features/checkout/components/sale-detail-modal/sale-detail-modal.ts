import { AuthService } from '../../../../core/services/auth';
import type { Permission } from '../../../../core/permissions/permissions';
import { Component, computed, inject, input, output, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { SaleService } from '../../../../core/services/sale';
import { PrintService } from '../../../../core/services/print';
import { SaleDetail, SaleItem } from '../../../../shared/models/sale.interface';
import { apiError, money } from '../../../../shared/utils/format';

const toCents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);

// One receipt: its lines, refunds, reprint, and refunding some or all of it (admins).
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-sale-detail-modal',
  imports: [DatePipe, RouterLink],
  templateUrl: './sale-detail-modal.html',
})
export class SaleDetailModal {
  private saleService = inject(SaleService);
  private printService = inject(PrintService);

  saleId = input.required<number>();
  private auth = inject(AuthService);
  can = (permission: Permission) => this.auth.can(permission);
  paymentMethods = input<string[]>(['Cash', 'Card']);
  refunded = output<SaleDetail>();
  close = output<void>();

  money = money;
  Number = Number;

  sale = signal<SaleDetail | null>(null);
  error = signal<string | null>(null);

  // Refund form
  refunding = signal(false);
  quantities = signal<Partial<Record<number, number>>>({});
  method = signal('');
  reason = signal('');
  saving = signal(false);

  isRefund = computed(() => !!this.sale()?.refund_of_sale_id);
  refundable = computed(() => (this.sale()?.items ?? []).filter((i) => this.left(i) > 0));

  /** Roughly what goes back (the server works out the exact tax share) */
  refundEstimateCents = computed(() => {
    const q = this.quantities();
    return (this.sale()?.items ?? []).reduce((sum, i) => {
      const n = q[i.id] ?? 0;
      if (!n) return sum;
      const tax = Math.round((toCents(i.tax_amount) * n) / i.quantity);
      return sum + toCents(i.price_at_sale) * n + tax;
    }, 0);
  });
  refundCount = computed(() => Object.values(this.quantities()).reduce((s: number, n) => s + (n ?? 0), 0));

  ngOnInit() {
    this.load();
  }

  load() {
    this.saleService.getSale(this.saleId()).subscribe({
      next: (s) => {
        this.sale.set(s);
        this.method.set(s.payment_method);
      },
      error: (err) => this.error.set(apiError(err, 'Could not load this sale.')),
    });
  }

  left(i: SaleItem) {
    return i.quantity - i.refunded_quantity;
  }

  print() {
    const s = this.sale();
    if (s) this.printService.printSaleReceipt(s.id);
  }

  startRefund() {
    // Start with everything that's left selected
    const all: Record<number, number> = {};
    for (const i of this.refundable()) all[i.id] = this.left(i);
    this.quantities.set(all);
    this.reason.set('');
    this.refunding.set(true);
  }

  setQuantity(i: SaleItem, value: number) {
    const n = Math.max(0, Math.min(this.left(i), Math.floor(Number(value) || 0)));
    this.quantities.update((q) => ({ ...q, [i.id]: n }));
  }

  submitRefund() {
    const s = this.sale();
    if (!s) return;
    const items = Object.entries(this.quantities())
      .filter((e): e is [string, number] => (e[1] ?? 0) > 0)
      .map(([id, quantity]) => ({ sale_item_id: Number(id), quantity }));
    if (items.length === 0) {
      this.error.set('Choose what to refund.');
      return;
    }
    if (!this.reason().trim()) {
      this.error.set('Give a reason for the refund.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.saleService.refund(s.id, { items, payment_method: this.method(), reason: this.reason().trim() }).subscribe({
      next: (refund) => {
        this.saving.set(false);
        this.refunding.set(false);
        this.printService.printSaleReceipt(refund.id);
        this.refunded.emit(refund);
        this.load();
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(apiError(err, 'Could not refund.'));
      },
    });
  }
}
