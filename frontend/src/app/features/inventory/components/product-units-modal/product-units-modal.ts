import { AuthService } from '../../../../core/services/auth';
import type { Permission } from '../../../../core/permissions/permissions';
import { untracked, effect, Component, computed, inject, input, output, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ProductService } from '../../../../core/services/product';
import {
  ACTIVATION_LOCKS, COMMON_COLORS, COMMON_STORAGE, IMEI_STATUSES, Product, ProductUnit, ReceiveUnitsInput, UNIT_CONDITIONS,
  UnitDetailsInput, UnitStatus,
} from '../../../../shared/models/product.interface';
import { apiError, money } from '../../../../shared/utils/format';
import { unitSummary, unitWarnings } from '../../../../shared/utils/unit-details';

const CARRIER_LOCKS = ['Unlocked', 'AT&T', 'T-Mobile', 'Verizon', 'Metro', 'Cricket', 'Boost', 'Other'];

// The phones of one product tracked by IMEI: what's in stock, what sold, and receiving new ones (admins).
// Receiving: scan the IMEIs one per line; the details below apply to all of them. Admins can edit one phone
// in stock afterwards (a batch with different colors, a battery checked later).
import { CostsService } from '../../../../core/services/costs';
import { Cost } from '../../../../shared/components/cost/cost';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-product-units-modal',
  imports: [Cost, DatePipe, ReactiveFormsModule],
  templateUrl: './product-units-modal.html',
})
export class ProductUnitsModal {
  costs = inject(CostsService);
  // Costs were unlocked or locked: load again, so the amounts appear or go
  private reloadOnCosts = effect(() => {
    if (this.costs.version()) untracked(() => this.load());
  });
  private products = inject(ProductService);

  product = input.required<Product>();
  private auth = inject(AuthService);
  can = (permission: Permission) => this.auth.can(permission);
  /** Open straight on the receive form */
  startReceiving = input(false);
  changed = output<Product | null>();
  close = output<void>();

  money = money;
  conditions = UNIT_CONDITIONS;
  carrierLocks = CARRIER_LOCKS;
  activationLocks = ACTIVATION_LOCKS;
  imeiStatuses = IMEI_STATUSES;
  colors = COMMON_COLORS;
  storageSizes = COMMON_STORAGE;

  status = signal<UnitStatus | 'all'>('in_stock');
  units = signal<ProductUnit[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  receiving = signal(false);
  /** The phone being edited, if any (the form is shared with receiving) */
  editing = signal<ProductUnit | null>(null);
  saving = signal(false);
  receiveForm = new FormGroup({
    imeis: new FormControl('', { nonNullable: true }),
    condition: new FormControl('New', { nonNullable: true }),
    carrier_lock: new FormControl('Unlocked', { nonNullable: true }),
    color: new FormControl('', { nonNullable: true }),
    storage: new FormControl('', { nonNullable: true }),
    cost: new FormControl<number | null>(null),
    price: new FormControl<number | null>(null),
    battery_health: new FormControl<number | null>(null),
    activation_lock: new FormControl('', { nonNullable: true }),
    imei_status: new FormControl('', { nonNullable: true }),
    source: new FormControl('', { nonNullable: true }),
    notes: new FormControl('', { nonNullable: true }),
  });

  /** Said while filling the form: a locked or blacklisted phone can't be used by a buyer */
  lockWarning = signal<string | null>(null);

  /** The IMEIs typed or scanned, one per line (spaces and dashes are fine) */
  scanned = computed(() => this.imeiText().split(/[\n,]+/).map((s) => s.trim()).filter(Boolean));
  private imeiText = signal('');

  ngOnInit() {
    this.receiveForm.controls.imeis.valueChanges.subscribe((v) => this.imeiText.set(v));
    this.receiveForm.valueChanges.subscribe(() => {
      const v = this.receiveForm.getRawValue();
      this.lockWarning.set(this.warnings({ activation_lock: v.activation_lock || null, imei_status: v.imei_status || null }).length
        ? 'A phone still locked to an account, blacklisted or with an unpaid balance may not work for a buyer. It can be saved, and checkout will show the warning.'
        : null);
    });
    if (this.startReceiving() && this.can('inventory.stock')) this.receiving.set(true);
    this.load();
  }

  load() {
    this.loading.set(true);
    const status = this.status();
    this.products.getUnits(this.product().id, status === 'all' ? undefined : status).subscribe({
      next: (rows) => {
        this.units.set(rows);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err, 'Could not load the phones.'));
      },
    });
  }

  showStatus(status: UnitStatus | 'all') {
    this.status.set(status);
    this.load();
  }

  receive() {
    const imeis = this.scanned();
    if (imeis.length === 0) {
      this.error.set('Scan or type at least one IMEI.');
      return;
    }
    const input: ReceiveUnitsInput = { imeis, ...this.formDetails() };
    this.saving.set(true);
    this.error.set(null);
    this.products.receiveUnits(this.product().id, input).subscribe({
      next: (res) => {
        this.saving.set(false);
        this.notice.set(`Received ${res.received} phone${res.received === 1 ? '' : 's'}. ${res.product.stock_quantity} in stock now.`);
        // Keep the details for the next batch; clear the IMEIs and what's particular to these phones
        this.receiveForm.patchValue({ imeis: '', battery_health: null, notes: '' });
        this.receiving.set(false);
        this.status.set('in_stock');
        this.load();
        this.changed.emit(res.product);
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(apiError(err, 'Could not receive the phones.'));
      },
    });
  }

  /** The form's details, blanks as null (the product's cost and price apply) */
  private formDetails(): UnitDetailsInput {
    const v = this.receiveForm.getRawValue();
    const blankToNull = (s: string) => s.trim() || null;
    const numOrNull = (n: number | null) => (n === null || (n as unknown) === '' ? null : Number(n));
    return {
      condition: v.condition,
      carrier_lock: v.carrier_lock,
      color: blankToNull(v.color),
      storage: blankToNull(v.storage),
      cost: numOrNull(v.cost),
      price: numOrNull(v.price),
      battery_health: numOrNull(v.battery_health),
      activation_lock: v.activation_lock || null,
      imei_status: v.imei_status || null,
      source: blankToNull(v.source),
      notes: blankToNull(v.notes),
    };
  }

  startReceive() {
    this.editing.set(null);
    this.receiving.set(true);
  }

  edit(unit: ProductUnit) {
    this.receiving.set(false);
    this.editing.set(unit);
    this.error.set(null);
    this.receiveForm.patchValue({
      condition: unit.condition,
      carrier_lock: unit.carrier_lock ?? 'Unlocked',
      color: unit.color ?? '',
      storage: unit.storage ?? '',
      cost: unit.cost == null ? null : Number(unit.cost),
      price: unit.price === null ? null : Number(unit.price),
      battery_health: unit.battery_health,
      activation_lock: unit.activation_lock ?? '',
      imei_status: unit.imei_status ?? '',
      source: unit.source ?? '',
      notes: unit.notes ?? '',
    });
  }

  saveEdit() {
    const unit = this.editing();
    if (!unit) return;
    this.saving.set(true);
    this.error.set(null);
    this.products.updateUnit(unit.id, this.formDetails()).subscribe({
      next: () => {
        this.saving.set(false);
        this.notice.set(`Saved ${unit.imei}.`);
        this.cancelForm();
        this.load();
        this.changed.emit(null);
      },
      error: (err) => {
        this.saving.set(false);
        this.error.set(apiError(err, 'Could not save the phone.'));
      },
    });
  }

  cancelForm() {
    const wasEditing = this.editing();
    this.receiving.set(false);
    this.editing.set(null);
    // Editing filled the form with one phone's details; don't carry them into the next receive
    if (wasEditing) this.receiveForm.reset();
  }

  remove(unit: ProductUnit) {
    const reason = window.prompt(`Take ${unit.imei} out of stock? Give a reason (damaged, lost, returned to supplier…):`);
    if (!reason?.trim()) return;
    this.products.removeUnit(unit.id, reason.trim()).subscribe({
      next: () => {
        this.notice.set(`${unit.imei} was taken out of stock.`);
        this.load();
        this.changed.emit(null);
      },
      error: (err) => this.error.set(apiError(err, 'Could not remove the phone.')),
    });
  }

  details(u: ProductUnit) {
    return unitSummary(u);
  }

  /** Where it came from and notes, under the details */
  extra(u: ProductUnit) {
    return [u.source ? `Bought from: ${u.source}` : '', u.notes].filter(Boolean).join(' · ');
  }

  warnings(u: Pick<ProductUnit, 'activation_lock' | 'imei_status'>) {
    return unitWarnings(u);
  }
}
