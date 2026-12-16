import { Component, DestroyRef, EventEmitter, Input, Output, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { Subject, catchError, debounceTime, distinctUntilChanged, forkJoin, of, switchMap } from 'rxjs';
import { Client } from '../../models/client.interface';
import { BillPayment, BillPaymentInput, Carrier, PaymentService } from '../../models/billPayment.interface';
import { BILL_STATUS_LABELS, BILL_STATUS_STYLES, Subscription } from '../../models/subscription.interface';
import { BillPaymentService } from '../../../core/services/bill-payment';
import { SubscriptionService } from '../../../core/services/subscription';
import { ClientService } from '../../../core/services/client';
import { StoreSettingsService } from '../../../core/services/store-settings';
import { PrintService } from '../../../core/services/print';
import { apiError, money, phone, shortDate } from '../../utils/format';

// Where each carrier's payments were last sent, so the usual choice comes pre-selected (per device).
const LAST_SERVICE_KEY = 'atarline_bill_service_by_carrier';

const readLastServices = (): Record<string, number> => {
  try {
    return JSON.parse(localStorage.getItem(LAST_SERVICE_KEY) ?? '{}') ?? {};
  } catch {
    return {};
  }
};

// Taking a carrier bill payment at the counter:
//   1. Which account: find a saved one (by phone, name or account number) or type a carrier + number.
//   2. Amount (pre-filled from the plan), the store's fee, how the customer paid, where it was sent,
//      and the carrier's confirmation number (can be added later).
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-bill-payment-modal',
  imports: [ReactiveFormsModule],
  templateUrl: './bill-payment-modal.html',
})
export class BillPaymentModal {
  /** Pay this account (e.g. from the due list or the customer page) */
  @Input() account?: Subscription | null;
  /** Show this customer's accounts first (customer page) */
  @Input() clientId?: number | null;
  @Output() close = new EventEmitter<void>();
  @Output() submitted = new EventEmitter<BillPayment>();

  private bills = inject(BillPaymentService);
  private subscriptions = inject(SubscriptionService);
  private clientService = inject(ClientService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);
  private destroyRef = inject(DestroyRef);

  money = money;
  phone = phone;
  shortDate = shortDate;
  statusLabels = BILL_STATUS_LABELS;
  statusStyles = BILL_STATUS_STYLES;

  carriers = signal<Carrier[]>([]);
  services = signal<PaymentService[]>([]);
  paymentMethods = computed(() => this.settingsService.settings()?.payment_methods ?? ['Cash', 'Card']);

  // Step 1: account
  mode = signal<'saved' | 'number'>('saved');
  search = signal('');
  private search$ = new Subject<string>();
  results = signal<Subscription[]>([]);
  searching = signal(false);
  selected = signal<Subscription | null>(null);
  pin = signal<string | null>(null);

  // Typed number: optional customer, to save the account for reminders
  clients = signal<Client[]>([]);
  clientSearch = signal('');
  linkedClient = signal<Client | null>(null);
  clientMatches = computed(() => {
    const q = this.clientSearch().trim().toLowerCase();
    if (!q) return [];
    const digits = q.replace(/\D/g, '');
    return this.clients()
      .filter((c) => c.full_name.toLowerCase().includes(q) ||
        (digits.length >= 3 && (c.phone_number ?? '').replace(/\D/g, '').includes(digits)))
      .slice(0, 6);
  });

  numberForm = new FormGroup({
    carrier_id: new FormControl<number | null>(null),
    account_number: new FormControl('', { nonNullable: true }),
    save_account: new FormControl(true, { nonNullable: true }),
    payment_due_day: new FormControl<number | null>(null),
    account_pin: new FormControl('', { nonNullable: true }),
  });

  // Step 2: payment
  form = new FormGroup({
    amount: new FormControl<number | null>(null),
    customer_fee: new FormControl<number | null>(0),
    payment_method: new FormControl('Cash', { nonNullable: true }),
    payment_service_id: new FormControl<number | null>(null),
    confirmation_number: new FormControl('', { nonNullable: true }),
  });
  printReceipt = new FormControl(true, { nonNullable: true });

  saving = signal(false);
  error = signal<string | null>(null);

  // Signals mirroring the form, for the total and the carrier shown
  private amount = signal(0);
  private fee = signal(0);
  private typedCarrierId = signal<number | null>(null);
  total = computed(() => this.amount() + this.fee());

  carrier = computed<Carrier | null>(() => {
    const id = this.mode() === 'saved' ? this.selected()?.carrier_id : this.typedCarrierId();
    return this.carriers().find((c) => c.id === id) ?? null;
  });

  ready = computed(() => (this.mode() === 'saved' ? !!this.selected() : !!this.typedCarrierId()));

  ngOnInit() {
    // Carriers and services first: choosing an account fills in their defaults
    forkJoin({ carriers: this.bills.getCarriers(), services: this.bills.getServices() }).subscribe({
      next: ({ carriers, services }) => {
        this.carriers.set(carriers);
        this.services.set(services);
        if (this.account) {
          this.selectAccount(this.account);
        } else if (this.clientId) {
          this.subscriptions.getClientSubscriptions(this.clientId, false).subscribe({
            next: (rows) => {
              this.results.set(rows);
              if (rows.length === 1) this.selectAccount(rows[0]);
            },
          });
        }
      },
      error: (err) => this.error.set(apiError(err, 'Could not load your carriers.')),
    });
    this.settingsService.load().subscribe({
      next: (s) => this.form.controls.payment_method.setValue(s.payment_methods[0] ?? 'Cash'),
    });

    this.form.controls.amount.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((v) => this.amount.set(Number(v) || 0));
    this.form.controls.customer_fee.valueChanges.pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe((v) => this.fee.set(Number(v) || 0));
    this.numberForm.controls.carrier_id.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((id) => {
      this.typedCarrierId.set(id);
      const carrier = this.carriers().find((c) => c.id === id);
      if (carrier) this.applyCarrierDefaults(carrier);
    });

    // Search saved accounts as the employee types (or scans) a number
    this.search$.pipe(
      debounceTime(250),
      distinctUntilChanged(),
      switchMap((q) => {
        if (q.trim().length < 2) return of(null);
        this.searching.set(true);
        return this.subscriptions.search(q.trim()).pipe(catchError(() => of([] as Subscription[])));
      }),
      takeUntilDestroyed(this.destroyRef)
    ).subscribe((rows) => {
      this.searching.set(false);
      this.results.set(rows ?? []);
    });
  }

  onSearch(value: string) {
    this.search.set(value);
    this.search$.next(value);
  }

  // ---------- account ----------

  selectAccount(account: Subscription) {
    this.selected.set(account);
    this.pin.set(null);
    this.error.set(null);
    this.form.controls.amount.setValue(Number(account.plan_amount) || null);
    const carrier = this.carriers().find((c) => c.id === account.carrier_id);
    if (carrier) this.applyCarrierDefaults(carrier);
  }

  changeAccount() {
    this.selected.set(null);
    this.pin.set(null);
  }

  useTypedNumber() {
    this.mode.set('number');
    this.selected.set(null);
    const typed = this.search().trim();
    if (/^[\d\s()+-]+$/.test(typed)) this.numberForm.controls.account_number.setValue(typed);
    if (this.clientId) {
      // Opened from a customer page: link the payment to that customer
      this.clientService.getClientById(this.clientId).subscribe({ next: (c) => this.linkedClient.set(c) });
    } else if (this.clients().length === 0) {
      this.clientService.getClients().subscribe({ next: (c) => this.clients.set(c) });
    }
  }

  useSavedAccount() {
    this.mode.set('saved');
  }

  showPin() {
    const account = this.selected();
    if (!account) return;
    this.subscriptions.getPin(account.id).subscribe({
      next: (r) => this.pin.set(r.pin ?? ''),
      error: (err) => this.error.set(apiError(err, 'Could not load the PIN.')),
    });
  }

  linkClient(client: Client) {
    this.linkedClient.set(client);
    this.clientSearch.set('');
  }

  private applyCarrierDefaults(carrier: Carrier) {
    this.form.controls.customer_fee.setValue(Number(carrier.customer_fee));
    const remembered = readLastServices()[String(carrier.id)];
    const service = this.services().find((s) => s.id === remembered) ?? this.services()[0];
    this.form.controls.payment_service_id.setValue(service?.id ?? null);
  }

  // ---------- save ----------

  onSubmit() {
    this.error.set(null);
    const v = this.form.getRawValue();
    const amount = Number(v.amount);
    if (!amount || amount <= 0) return this.error.set('Enter the bill amount.');
    const fee = v.customer_fee === null || (v.customer_fee as unknown) === '' ? 0 : Number(v.customer_fee);
    if (fee < 0) return this.error.set('The fee cannot be negative.');

    const input: BillPaymentInput = {
      amount,
      customer_fee: fee,
      payment_method: v.payment_method,
      payment_service_id: v.payment_service_id,
      confirmation_number: v.confirmation_number.trim() || null,
    };

    if (this.mode() === 'saved') {
      const account = this.selected();
      if (!account) return this.error.set('Choose the account to pay.');
      input.subscription_id = account.id;
    } else {
      const n = this.numberForm.getRawValue();
      if (!n.carrier_id) return this.error.set('Choose the carrier.');
      if (!n.account_number.trim()) return this.error.set('Enter the phone or account number.');
      input.carrier_id = n.carrier_id;
      input.account_number = n.account_number.trim();
      const client = this.linkedClient();
      if (client?.id) {
        input.client_id = client.id;
        input.save_account = n.save_account;
        if (n.save_account) {
          input.payment_due_day = n.payment_due_day || null;
          input.account_pin = n.account_pin.trim() || null;
        }
      }
    }

    this.saving.set(true);
    this.bills.createPayment(input).subscribe({
      next: (payment) => {
        this.rememberService(payment);
        if (this.printReceipt.value) this.printService.printBillReceipt(payment.id);
        this.saving.set(false);
        this.submitted.emit(payment);
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(apiError(err, 'Could not save the payment.'));
      },
    });
  }

  private rememberService(payment: BillPayment) {
    if (!payment.carrier_id || !payment.payment_service_id) return;
    try {
      const map = readLastServices();
      map[String(payment.carrier_id)] = payment.payment_service_id;
      localStorage.setItem(LAST_SERVICE_KEY, JSON.stringify(map));
    } catch {
      // Storage blocked: the choice just isn't remembered
    }
  }
}
