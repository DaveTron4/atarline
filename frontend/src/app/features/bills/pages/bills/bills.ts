import type { Permission } from '../../../../core/permissions/permissions';
import { Component, DestroyRef, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { AuthService } from '../../../../core/services/auth';
import { BillPaymentService } from '../../../../core/services/bill-payment';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { PrintService } from '../../../../core/services/print';
import { BillPayment } from '../../../../shared/models/billPayment.interface';
import { BILL_STATUS_LABELS, BILL_STATUS_STYLES, Subscription } from '../../../../shared/models/subscription.interface';
import { BillPaymentModal } from '../../../../shared/components/bill-payment-modal/bill-payment-modal';
import { apiError, money, phone, shortDate, todayIn } from '../../../../shared/utils/format';
import { CommissionReportView } from '../../components/commission-report/commission-report';
import { BillSetup } from '../../components/bill-setup/bill-setup';

type View = 'payments' | 'due' | 'report' | 'setup';

// Carrier bill payments: the day's payments, accounts due, the commission report and setup.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-bills',
  imports: [DatePipe, RouterLink, BillPaymentModal, CommissionReportView, BillSetup],
  templateUrl: './bills.html',
})
export class Bills {
  private bills = inject(BillPaymentService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);
  private authService = inject(AuthService);
  private destroyRef = inject(DestroyRef);

  money = money;
  phone = phone;
  shortDate = shortDate;
  Number = Number;
  statusLabels = BILL_STATUS_LABELS;
  statusStyles = BILL_STATUS_STYLES;

  can = (permission: Permission) => this.authService.can(permission);
  view = signal<View>('payments');

  // Payments
  day = signal('');
  search = signal('');
  private search$ = new Subject<void>();
  payments = signal<BillPayment[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  paid = computed(() => this.payments().filter((p) => p.status === 'Paid'));
  missingConfirmation = computed(() => this.paid().filter((p) => !p.confirmation_number));
  dayTotals = computed(() => {
    const rows = this.paid();
    const sum = (key: 'amount_paid' | 'customer_fee' | 'total_collected') =>
      rows.reduce((s, p) => s + Math.round(Number(p[key]) * 100), 0) / 100;
    return { count: rows.length, bills: sum('amount_paid'), fees: sum('customer_fee'), collected: sum('total_collected') };
  });

  // Confirmation entry (one row at a time)
  editingConfirmation = signal<number | null>(null);
  confirmationDraft = signal('');

  // Due
  due = signal<Subscription[]>([]);
  dueLoading = signal(false);

  // Modal
  showPayment = signal(false);
  payAccount = signal<Subscription | null>(null);

  ngOnInit() {
    this.settingsService.load().subscribe({
      next: (s) => {
        this.day.set(todayIn(s.timezone));
        this.loadPayments();
        this.loadDue();
      },
      error: () => {
        this.day.set(todayIn(undefined));
        this.loadPayments();
      },
    });
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadPayments());
  }

  showView(view: View) {
    this.view.set(view);
    if (view === 'due') this.loadDue();
  }

  // ---------- payments ----------

  loadPayments() {
    this.loading.set(true);
    const q = this.search().trim();
    // Searching looks through all dates; otherwise show the chosen day
    const filters = q ? { q } : { from: this.day(), to: this.day() };
    this.bills.getPayments(filters).subscribe({
      next: (rows) => {
        this.payments.set(rows);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err, 'Could not load payments.'));
      },
    });
  }

  onDayChange(value: string) {
    if (!value) return;
    this.day.set(value);
    this.search.set('');
    this.loadPayments();
  }

  onSearch(value: string) {
    this.search.set(value);
    this.search$.next();
  }

  startConfirmation(p: BillPayment) {
    this.editingConfirmation.set(p.id);
    this.confirmationDraft.set(p.confirmation_number ?? '');
  }

  saveConfirmation(p: BillPayment) {
    const value = this.confirmationDraft().trim();
    if (!value) return;
    this.bills.setConfirmation(p.id, value).subscribe({
      next: (updated) => {
        this.replacePayment(updated);
        this.editingConfirmation.set(null);
      },
      error: (err) => this.error.set(apiError(err, 'Could not save the confirmation number.')),
    });
  }

  printReceipt(p: BillPayment) {
    this.printService.printBillReceipt(p.id);
  }

  voidPayment(p: BillPayment) {
    const reason = window.prompt(`Void receipt #${p.receipt_number} (${money(p.total_collected)})? Give a reason:`);
    if (!reason?.trim()) return;
    this.bills.voidPayment(p.id, reason.trim()).subscribe({
      next: (updated) => {
        this.replacePayment(updated);
        this.notice.set(`Receipt #${p.receipt_number} voided. Remember to undo the payment with the carrier if it was sent.`);
        this.loadDue();
      },
      error: (err) => this.error.set(apiError(err, 'Could not void the payment.')),
    });
  }

  private replacePayment(updated: BillPayment) {
    this.payments.update((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
  }

  // ---------- due ----------

  loadDue() {
    this.dueLoading.set(true);
    this.bills.getDue().subscribe({
      next: (rows) => {
        this.due.set(rows);
        this.dueLoading.set(false);
      },
      error: (err) => {
        this.dueLoading.set(false);
        this.error.set(apiError(err, 'Could not load accounts due.'));
      },
    });
  }

  overdueCount = computed(() => this.due().filter((a) => a.status === 'overdue').length);

  // ---------- new payment ----------

  newPayment(account: Subscription | null = null) {
    this.payAccount.set(account);
    this.showPayment.set(true);
  }

  onPaid(payment: BillPayment) {
    this.showPayment.set(false);
    this.payAccount.set(null);
    this.error.set(null);
    this.notice.set(`Saved receipt #${payment.receipt_number}: ${money(payment.total_collected)} for ${payment.carrier_name}.`
      + (payment.confirmation_number ? '' : ' Add the confirmation number once the carrier gives it.'));
    this.view.set('payments');
    this.search.set('');
    this.loadPayments();
    this.loadDue();
  }
}
