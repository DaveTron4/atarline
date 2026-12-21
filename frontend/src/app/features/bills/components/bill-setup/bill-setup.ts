import { untracked, effect, Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { BillPaymentService } from '../../../../core/services/bill-payment';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { Carrier, CarrierInput, CommissionType, PaymentService, SUGGESTED_CARRIERS } from '../../../../shared/models/billPayment.interface';
import { SERVICE_TYPES } from '../../../../shared/models/subscription.interface';
import { apiError, money } from '../../../../shared/utils/format';

const carrierForm = () => new FormGroup({
  name: new FormControl('', { nonNullable: true }),
  service_type: new FormControl('Phone', { nonNullable: true }),
  commission_type: new FormControl<CommissionType>('percent', { nonNullable: true }),
  commission_value: new FormControl<number | null>(0),
  customer_fee: new FormControl<number | null>(0),
});

// Admin setup for bill payments: the store's carriers (commission and fee), where payments are sent,
// and the bill settings (time zone, due-soon window, receipt note).
import { CostsService } from '../../../../core/services/costs';
import { Cost } from '../../../../shared/components/cost/cost';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-bill-setup',
  imports: [Cost, ReactiveFormsModule],
  templateUrl: './bill-setup.html',
})
export class BillSetup {
  costs = inject(CostsService);
  // Costs were unlocked or locked: load again, so the amounts appear or go
  private reloadOnCosts = effect(() => {
    if (this.costs.version()) untracked(() => this.loadCarriers());
  });
  private bills = inject(BillPaymentService);
  private settingsService = inject(StoreSettingsService);

  money = money;
  serviceTypes = SERVICE_TYPES;

  carriers = signal<Carrier[]>([]);
  services = signal<PaymentService[]>([]);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  // Carriers
  newCarrier = carrierForm();
  editingId = signal<number | null>(null);
  editCarrier = carrierForm();
  suggestions = computed(() => {
    const have = new Set(this.carriers().map((c) => c.name.toLowerCase()));
    return SUGGESTED_CARRIERS.filter((s) => !have.has(s.name.toLowerCase()));
  });

  // Payment services
  newServiceName = new FormControl('', { nonNullable: true });

  // Settings
  timeZones = this.listTimeZones();
  settingsForm = new FormGroup({
    timezone: new FormControl('America/New_York', { nonNullable: true }),
    bill_due_soon_days: new FormControl(3, { nonNullable: true }),
    bill_receipt_note: new FormControl('', { nonNullable: true }),
  });

  ngOnInit() {
    this.loadCarriers();
    this.loadServices();
    this.settingsService.load().subscribe({
      next: (s) => this.settingsForm.setValue({
        timezone: s.timezone,
        bill_due_soon_days: s.bill_due_soon_days,
        bill_receipt_note: s.bill_receipt_note ?? '',
      }),
    });
  }

  commissionLabel(c: Carrier): string {
    if (c.commission_type === 'percent') return `${Number(c.commission_value)}%`;
    if (c.commission_type === 'flat') return `${money(c.commission_value)} each`;
    return 'None';
  }

  // ---------- carriers ----------

  loadCarriers() {
    this.bills.getCarriers(true).subscribe({
      next: (c) => this.carriers.set(c),
      error: (err) => this.error.set(apiError(err, 'Could not load carriers.')),
    });
  }

  private toInput(form: ReturnType<typeof carrierForm>): CarrierInput {
    const v = form.getRawValue();
    return {
      name: v.name.trim(),
      service_type: v.service_type,
      commission_type: v.commission_type,
      commission_value: v.commission_type === 'none' ? 0 : Number(v.commission_value) || 0,
      customer_fee: Number(v.customer_fee) || 0,
    };
  }

  addCarrier() {
    const input = this.toInput(this.newCarrier);
    if (!input.name) return this.error.set('Enter the carrier name.');
    this.bills.createCarrier(input).subscribe({
      next: (c) => {
        this.done(`${c.name} added.`);
        this.newCarrier.reset();
        this.loadCarriers();
      },
      error: (err) => this.error.set(apiError(err, 'Could not add the carrier.')),
    });
  }

  addSuggested(name: string, serviceType: string) {
    this.newCarrier.patchValue({ name, service_type: serviceType });
    document.getElementById('new-carrier-commission')?.focus();
  }

  startEdit(c: Carrier) {
    this.editingId.set(c.id);
    this.editCarrier.setValue({
      name: c.name,
      service_type: c.service_type,
      commission_type: c.commission_type,
      commission_value: Number(c.commission_value),
      customer_fee: Number(c.customer_fee),
    });
  }

  saveEdit(c: Carrier) {
    const input = this.toInput(this.editCarrier);
    if (!input.name) return this.error.set('Enter the carrier name.');
    this.bills.updateCarrier(c.id, input).subscribe({
      next: () => {
        this.editingId.set(null);
        this.done(`${input.name} saved. New rates apply to payments from now on.`);
        this.loadCarriers();
      },
      error: (err) => this.error.set(apiError(err, 'Could not save the carrier.')),
    });
  }

  toggleCarrier(c: Carrier) {
    this.bills.updateCarrier(c.id, { is_active: !c.is_active }).subscribe({
      next: () => this.loadCarriers(),
      error: (err) => this.error.set(apiError(err, 'Could not update the carrier.')),
    });
  }

  // ---------- payment services ----------

  loadServices() {
    this.bills.getServices(true).subscribe({
      next: (s) => this.services.set(s),
      error: (err) => this.error.set(apiError(err, 'Could not load payment services.')),
    });
  }

  addService() {
    const name = this.newServiceName.value.trim();
    if (!name) return;
    this.bills.createService(name).subscribe({
      next: () => {
        this.newServiceName.reset();
        this.loadServices();
      },
      error: (err) => this.error.set(apiError(err, 'Could not add it.')),
    });
  }

  renameService(s: PaymentService) {
    const name = window.prompt('New name', s.name)?.trim();
    if (!name || name === s.name) return;
    this.bills.updateService(s.id, { name }).subscribe({
      next: () => this.loadServices(),
      error: (err) => this.error.set(apiError(err, 'Could not rename it.')),
    });
  }

  toggleService(s: PaymentService) {
    this.bills.updateService(s.id, { is_active: !s.is_active }).subscribe({
      next: () => this.loadServices(),
      error: (err) => this.error.set(apiError(err, 'Could not update it.')),
    });
  }

  // ---------- settings ----------

  saveSettings() {
    const v = this.settingsForm.getRawValue();
    this.settingsService.update({
      timezone: v.timezone,
      bill_due_soon_days: Number(v.bill_due_soon_days),
      bill_receipt_note: v.bill_receipt_note.trim() || null,
    }).subscribe({
      next: () => this.done('Bill settings saved.'),
      error: (err) => this.error.set(apiError(err, 'Could not save the settings.')),
    });
  }

  private done(message: string) {
    this.error.set(null);
    this.notice.set(message);
  }

  private listTimeZones(): string[] {
    const intl = Intl as unknown as { supportedValuesOf?: (key: string) => string[] };
    return intl.supportedValuesOf?.('timeZone') ?? ['America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles'];
  }
}
