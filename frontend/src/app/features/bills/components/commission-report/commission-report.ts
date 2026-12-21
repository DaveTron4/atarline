import { untracked, effect, Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { BillPaymentService } from '../../../../core/services/bill-payment';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { CommissionReport } from '../../../../shared/models/billPayment.interface';
import { apiError, money, todayIn } from '../../../../shared/utils/format';

// Monthly (or any range) totals per carrier and per payment service, so the store can check the
// commission each carrier actually paid against what it should have paid.
import { CostsService } from '../../../../core/services/costs';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-commission-report',
  templateUrl: './commission-report.html',
})
export class CommissionReportView {
  costs = inject(CostsService);
  // Costs were unlocked or locked: load again, so the amounts appear or go
  private reloadOnCosts = effect(() => {
    if (this.costs.version()) untracked(() => this.load());
  });
  private bills = inject(BillPaymentService);
  private settingsService = inject(StoreSettingsService);

  money = money;
  from = signal('');
  to = signal('');
  report = signal<CommissionReport | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);

  ngOnInit() {
    this.settingsService.load().subscribe({
      next: (s) => this.setMonth(todayIn(s.timezone).slice(0, 7)),
      error: () => this.setMonth(todayIn(undefined).slice(0, 7)),
    });
  }

  /** 'YYYY-MM' → the whole month (up to today for the current month; the server caps nothing, it's just a range) */
  setMonth(month: string) {
    if (!/^\d{4}-\d{2}$/.test(month)) return;
    const [y, m] = month.split('-').map(Number);
    const lastDay = new Date(y, m, 0).getDate();
    this.from.set(`${month}-01`);
    this.to.set(`${month}-${String(lastDay).padStart(2, '0')}`);
    this.load();
  }

  setRange(from: string, to: string) {
    if (!from || !to) return;
    this.from.set(from);
    this.to.set(to);
    this.load();
  }

  load() {
    if (this.costs.locked()) {
      this.report.set(null);
      return;
    }
    this.loading.set(true);
    this.error.set(null);
    this.bills.getReport(this.from(), this.to()).subscribe({
      next: (r) => {
        this.report.set(r);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err, 'Could not load the report.'));
      },
    });
  }

  /** Spreadsheet of the carrier rows, to compare with carrier statements */
  downloadCsv() {
    const r = this.report();
    if (!r) return;
    const quote = (v: string | number) => `"${String(v).replace(/"/g, '""')}"`;
    const lines = [
      ['Carrier', 'Payments', 'Bills collected', 'Store fees', 'Commission expected'].map(quote).join(','),
      ...r.by_carrier.map((row) => [row.carrier, row.payments, row.bill_total, row.fees, row.commission].map(quote).join(',')),
      ['Total', r.totals.payments, r.totals.bill_total, r.totals.fees, r.totals.commission].map(quote).join(','),
    ];
    const blob = new Blob([lines.join('\n')], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = `commission-${r.from}-to-${r.to}.csv`;
    link.click();
    URL.revokeObjectURL(url);
  }
}
