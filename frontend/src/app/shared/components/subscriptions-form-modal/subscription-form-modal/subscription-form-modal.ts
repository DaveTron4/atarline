import { Component, EventEmitter, Input, OnInit, Output, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { SubscriptionService } from '../../../../core/services/subscription';
import { BillPaymentService } from '../../../../core/services/bill-payment';
import { Carrier } from '../../../models/billPayment.interface';
import { Subscription, SubscriptionInput } from '../../../models/subscription.interface';
import { apiError } from '../../../utils/format';

// Add or edit a customer's carrier account (the bill the store pays for them).
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-subscription-form-modal',
  imports: [ReactiveFormsModule],
  templateUrl: './subscription-form-modal.html',
})
export class SubscriptionFormModal implements OnInit {
  @Input() mode: 'create' | 'edit' = 'create';
  @Input() clientId?: number;
  @Input() subscription?: Subscription;
  /** Pre-fill the account number (e.g. with the customer's phone) */
  @Input() defaultAccountNumber?: string | null;
  @Output() close = new EventEmitter<void>();
  @Output() submitted = new EventEmitter<Subscription>();

  private subscriptionService = inject(SubscriptionService);
  private billPaymentService = inject(BillPaymentService);

  carriers = signal<Carrier[]>([]);
  saving = signal(false);
  error = signal<string | null>(null);

  form = new FormGroup({
    carrier_id: new FormControl<number | null>(null),
    account_number: new FormControl('', { nonNullable: true }),
    account_name: new FormControl('', { nonNullable: true }),
    account_pin: new FormControl('', { nonNullable: true }),
    plan_amount: new FormControl<number | null>(null),
    payment_due_day: new FormControl<number | null>(null),
    notes: new FormControl('', { nonNullable: true }),
    is_active: new FormControl(true, { nonNullable: true }),
  });

  ngOnInit() {
    this.billPaymentService.getCarriers().subscribe({
      next: (c) => this.carriers.set(c),
      error: (err) => this.error.set(apiError(err, 'Could not load carriers.')),
    });

    const s = this.subscription;
    if (this.mode === 'edit' && s) {
      this.form.patchValue({
        carrier_id: s.carrier_id,
        account_number: s.account_number ?? '',
        account_name: s.account_name ?? '',
        plan_amount: Number(s.plan_amount),
        payment_due_day: s.payment_due_day,
        notes: s.notes ?? '',
        is_active: s.is_active,
      });
    } else if (this.defaultAccountNumber) {
      this.form.controls.account_number.setValue(this.defaultAccountNumber);
    }
  }

  onSubmit() {
    const v = this.form.getRawValue();
    if (!v.carrier_id) return this.error.set('Choose the carrier.');
    const dueDay = v.payment_due_day ? Number(v.payment_due_day) : null;
    if (dueDay !== null && (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 31)) {
      return this.error.set('The due day must be a day of the month (1-31).');
    }

    const input: SubscriptionInput = {
      carrier_id: v.carrier_id,
      account_number: v.account_number.trim() || null,
      account_name: v.account_name.trim() || null,
      plan_amount: Number(v.plan_amount) || 0,
      payment_due_day: dueDay,
      notes: v.notes.trim() || null,
    };
    // A blank PIN keeps the saved one when editing
    if (v.account_pin.trim() || this.mode === 'create') input.account_pin = v.account_pin.trim() || null;

    this.saving.set(true);
    this.error.set(null);
    const request = this.mode === 'edit' && this.subscription
      ? this.subscriptionService.updateSubscription(this.subscription.id, { ...input, is_active: v.is_active })
      : this.subscriptionService.createSubscription({ ...input, client_id: this.clientId });

    request.subscribe({
      next: (saved) => {
        this.saving.set(false);
        this.submitted.emit(saved);
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(apiError(err, 'Could not save the account.'));
      },
    });
  }
}
