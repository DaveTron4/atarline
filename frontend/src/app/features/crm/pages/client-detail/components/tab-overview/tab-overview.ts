import { Component, Input, OnChanges, SimpleChanges, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { forkJoin } from 'rxjs';
import { Client } from '../../../../../../shared/models/client.interface';
import { Subscription } from '../../../../../../shared/models/subscription.interface';
import { ClientSummary } from '../../../../../../shared/models/clientSummary.interface';
import { BillPayment } from '../../../../../../shared/models/billPayment.interface';
import { SubscriptionService } from '../../../../../../core/services/subscription';
import { ClientService } from '../../../../../../core/services/client';
import { BillPaymentService } from '../../../../../../core/services/bill-payment';
import { PrintService } from '../../../../../../core/services/print';
import { SubscriptionCard } from '../../../../components/subscription-card/subscription-card';
import { SubscriptionFormModal } from '../../../../../../shared/components/subscriptions-form-modal/subscription-form-modal/subscription-form-modal';
import { BillPaymentModal } from '../../../../../../shared/components/bill-payment-modal/bill-payment-modal';
import { apiError, money, phone } from '../../../../../../shared/utils/format';

// Customer page, first tab: what they owe the store, their carrier accounts and recent bill payments.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-tab-overview',
  imports: [DatePipe, SubscriptionCard, SubscriptionFormModal, BillPaymentModal],
  templateUrl: './tab-overview.html',
})
export class TabOverview implements OnChanges {
  @Input() client: Client | null = null;

  private subscriptionService = inject(SubscriptionService);
  private clientService = inject(ClientService);
  private billPaymentService = inject(BillPaymentService);
  private printService = inject(PrintService);

  money = money;
  phone = phone;

  subscriptions = signal<Subscription[]>([]);
  payments = signal<BillPayment[]>([]);
  summary = signal<ClientSummary | null>(null);
  loading = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  // Modals
  showAccountForm = signal<'create' | 'edit' | null>(null);
  editing = signal<Subscription | undefined>(undefined);
  payingAccount = signal<Subscription | null>(null);
  showPayment = signal(false);

  activeCount = computed(() => this.subscriptions().filter((s) => s.is_active).length);
  attentionCount = computed(() => this.subscriptions().filter((s) => s.status === 'overdue' || s.status === 'due_soon').length);

  ngOnChanges(changes: SimpleChanges) {
    if (changes['client'] && this.client?.id) this.loadData();
  }

  loadData() {
    const id = this.client?.id;
    if (!id) return;
    this.loading.set(true);
    this.error.set(null);
    forkJoin({
      subscriptions: this.subscriptionService.getClientSubscriptions(id),
      summary: this.clientService.getClientSummary(id),
      payments: this.billPaymentService.getPayments({ clientId: id }),
    }).subscribe({
      next: (r) => {
        this.subscriptions.set(r.subscriptions);
        this.summary.set(r.summary);
        this.payments.set(r.payments.slice(0, 10));
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(apiError(err, 'Could not load this customer\'s accounts.'));
        this.loading.set(false);
      },
    });
  }

  get balanceDue(): number {
    return this.summary()?.balanceDue || 0;
  }

  addAccount() {
    this.editing.set(undefined);
    this.showAccountForm.set('create');
  }

  editAccount(s: Subscription) {
    this.editing.set(s);
    this.showAccountForm.set('edit');
  }

  onAccountSaved() {
    this.showAccountForm.set(null);
    this.loadData();
  }

  payBill(s: Subscription | null) {
    this.payingAccount.set(s);
    this.showPayment.set(true);
  }

  onPaid(p: BillPayment) {
    this.showPayment.set(false);
    this.notice.set(`Saved receipt #${p.receipt_number}: ${money(p.total_collected)} for ${p.carrier_name}.`);
    this.loadData();
  }

  printReceipt(p: BillPayment) {
    this.printService.printBillReceipt(p.id);
  }
}
