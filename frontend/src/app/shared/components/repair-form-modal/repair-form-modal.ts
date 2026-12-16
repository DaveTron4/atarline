import { Component, EventEmitter, Input, Output, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Client } from '../../models/client.interface';
import { Device } from '../../models/device.interface';
import { RepairIntakeInput, RepairTicketDetail, Technician } from '../../models/repair.interface';
import { ClientService } from '../../../core/services/client';
import { DeviceService } from '../../../core/services/device';
import { RepairService } from '../../../core/services/repair';
import { StoreSettingsService } from '../../../core/services/store-settings';
import { PrintService } from '../../../core/services/print';
import { apiError, fromDateTimeLocal } from '../../utils/format';

// Repair intake: customer (existing or new walk-in) → device (existing or new) → problem,
// quote and deposit. Everything is saved in one request, so a failed intake leaves nothing half-created.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-repair-form-modal',
  imports: [ReactiveFormsModule],
  templateUrl: './repair-form-modal.html',
  styleUrl: './repair-form-modal.css',
})
export class RepairFormModal {
  /** Pre-select a customer (e.g. opened from the customer page) */
  @Input() clientId?: number;
  /** Pre-select one of that customer's devices */
  @Input() deviceId?: number;
  @Output() close = new EventEmitter<void>();
  @Output() submitted = new EventEmitter<RepairTicketDetail>();

  private clientService = inject(ClientService);
  private deviceService = inject(DeviceService);
  private repairService = inject(RepairService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);

  readonly deviceTypes = ['Phone', 'Tablet', 'Laptop', 'Watch', 'Game console', 'Other'];

  clients = signal<Client[]>([]);
  devices = signal<Device[]>([]);
  technicians = signal<Technician[]>([]);
  paymentMethods = computed(() => this.settingsService.settings()?.payment_methods ?? ['Cash', 'Card']);

  // Customer step
  customerMode = signal<'existing' | 'new'>('existing');
  customerSearch = signal('');
  selectedClient = signal<Client | null>(null);

  // Device step: an existing device id, or 'new'
  deviceChoice = signal<number | 'new' | null>(null);

  saving = signal(false);
  error = signal<string | null>(null);
  printSlip = new FormControl(true, { nonNullable: true });

  customerMatches = computed(() => {
    const q = this.customerSearch().trim().toLowerCase();
    if (!q) return [];
    const digits = q.replace(/\D/g, '');
    return this.clients()
      .filter((c) =>
        c.full_name.toLowerCase().includes(q) ||
        (digits.length >= 3 && (c.phone_number ?? '').replace(/\D/g, '').includes(digits))
      )
      .slice(0, 8);
  });

  newClient = new FormGroup({
    full_name: new FormControl('', { nonNullable: true }),
    phone_number: new FormControl('', { nonNullable: true }),
    email: new FormControl('', { nonNullable: true, validators: [Validators.email] }),
    email_opt_in: new FormControl(false, { nonNullable: true }),
  });

  newDevice = new FormGroup({
    device_type: new FormControl('Phone', { nonNullable: true }),
    manufacturer: new FormControl('', { nonNullable: true }),
    model: new FormControl('', { nonNullable: true }),
    imei_serial: new FormControl('', { nonNullable: true }),
    color: new FormControl('', { nonNullable: true }),
    device_passcode: new FormControl('', { nonNullable: true }),
  });

  repair = new FormGroup({
    issue_description: new FormControl('', { nonNullable: true }),
    condition_notes: new FormControl('', { nonNullable: true }),
    quoted_price: new FormControl<number | null>(null, [Validators.min(0)]),
    promised_at: new FormControl('', { nonNullable: true }),
    technician_id: new FormControl<number | null>(null),
    deposit_amount: new FormControl<number | null>(null, [Validators.min(0)]),
    deposit_method: new FormControl('Cash', { nonNullable: true }),
  });

  ngOnInit() {
    this.clientService.getClients().subscribe({
      next: (clients) => {
        this.clients.set([...clients].sort((a, b) => a.full_name.localeCompare(b.full_name)));
        if (this.clientId) {
          const client = this.clients().find((c) => c.id === this.clientId);
          if (client) this.selectClient(client);
        }
      },
      error: (err) => this.error.set(apiError(err, 'Could not load customers.')),
    });
    this.repairService.getTechnicians().subscribe({ next: (t) => this.technicians.set(t) });
    this.settingsService.load().subscribe({
      next: (s) => this.repair.controls.deposit_method.setValue(s.payment_methods[0] ?? 'Cash'),
    });
  }

  // ---------- customer ----------
  selectClient(client: Client) {
    this.selectedClient.set(client);
    this.customerSearch.set('');
    this.devices.set([]);
    this.deviceChoice.set(null);
    if (!client.id) return;
    this.deviceService.getDevicesByClientId(client.id).subscribe({
      next: (devices) => {
        this.devices.set(devices);
        const preselected = this.deviceId && devices.find((d) => d.id === this.deviceId);
        // Pre-select the requested device, or the only one, or ask for a new one if there are none
        this.deviceChoice.set(preselected ? this.deviceId! : devices.length === 1 ? devices[0].id! : devices.length === 0 ? 'new' : null);
      },
      error: (err) => this.error.set(apiError(err, 'Could not load this customer\'s devices.')),
    });
  }

  clearClient() {
    this.selectedClient.set(null);
    this.devices.set([]);
    this.deviceChoice.set(null);
  }

  useNewCustomer() {
    this.customerMode.set('new');
    this.clearClient();
    // A new customer has no devices yet
    this.deviceChoice.set('new');
    // Pre-fill from what was typed in the search box
    const typed = this.customerSearch().trim();
    if (typed) {
      if (/^[\d\s()+-]+$/.test(typed)) this.newClient.controls.phone_number.setValue(typed);
      else this.newClient.controls.full_name.setValue(typed);
    }
  }

  useExistingCustomer() {
    this.customerMode.set('existing');
    this.deviceChoice.set(null);
  }

  // ---------- submit ----------
  onSubmit() {
    const problem = this.validate();
    if (problem) {
      this.error.set(problem);
      return;
    }

    const r = this.repair.getRawValue();
    const intake: RepairIntakeInput = {
      issue_description: r.issue_description.trim(),
      condition_notes: r.condition_notes.trim() || undefined,
      quoted_price: r.quoted_price ?? 0,
      promised_at: fromDateTimeLocal(r.promised_at),
      technician_id: r.technician_id,
    };

    if (this.customerMode() === 'new') {
      const c = this.newClient.getRawValue();
      intake.client = {
        full_name: c.full_name.trim(),
        phone_number: c.phone_number.trim() || undefined,
        email: c.email.trim() || undefined,
        email_opt_in: c.email_opt_in,
      };
    } else {
      intake.client_id = this.selectedClient()!.id;
    }

    if (this.deviceChoice() === 'new') {
      const d = this.newDevice.getRawValue();
      intake.device = {
        device_type: d.device_type || undefined,
        manufacturer: d.manufacturer.trim() || undefined,
        model: d.model.trim(),
        imei_serial: d.imei_serial.trim() || undefined,
        color: d.color.trim() || undefined,
        device_passcode: d.device_passcode.trim() || undefined,
      };
    } else {
      intake.device_id = this.deviceChoice() as number;
    }

    if (r.deposit_amount && r.deposit_amount > 0) {
      intake.deposit = { amount: r.deposit_amount, payment_method: r.deposit_method };
    }

    this.saving.set(true);
    this.error.set(null);
    this.repairService.createRepair(intake).subscribe({
      next: ({ ticket }) => {
        if (this.printSlip.value) this.printService.printRepairSlip(ticket.id);
        this.submitted.emit(ticket);
        this.close.emit();
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(apiError(err, 'Could not create the repair ticket.'));
      },
    });
  }

  /** Returns what's missing, or null when the intake can be saved */
  private validate(): string | null {
    if (this.customerMode() === 'existing' && !this.selectedClient()) return 'Choose a customer, or add a new one.';
    if (this.customerMode() === 'new' && !this.newClient.controls.full_name.value.trim()) return 'Enter the customer\'s name.';
    if (this.newClient.controls.email.invalid) return 'The email address doesn\'t look right.';
    if (this.customerMode() === 'new' && this.newClient.controls.email_opt_in.value && !this.newClient.controls.email.value.trim()) {
      return 'Enter the customer\'s email to send them reminders.';
    }
    if (this.deviceChoice() === null) return 'Choose the device being repaired, or add a new one.';
    if (this.deviceChoice() === 'new' && !this.newDevice.controls.model.value.trim()) return 'Enter the device model.';
    if (!this.repair.controls.issue_description.value.trim()) return 'Describe the problem.';
    const r = this.repair.getRawValue();
    if ((r.quoted_price ?? 0) < 0 || (r.deposit_amount ?? 0) < 0) return 'Amounts can\'t be negative.';
    if ((r.deposit_amount ?? 0) > (r.quoted_price ?? 0)) return 'The deposit can\'t be more than the quoted price.';
    return null;
  }

  deviceLabel(d: Device) {
    return [d.manufacturer, d.model].filter(Boolean).join(' ') + (d.color ? ` · ${d.color}` : '');
  }
}
