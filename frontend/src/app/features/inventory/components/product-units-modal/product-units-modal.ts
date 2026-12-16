import { Component, computed, inject, input, output, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { FormControl, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { ProductService } from '../../../../core/services/product';
import { Product, ProductUnit, ReceiveUnitsInput, UNIT_CONDITIONS, UnitStatus } from '../../../../shared/models/product.interface';
import { apiError, money } from '../../../../shared/utils/format';

const CARRIER_LOCKS = ['Unlocked', 'AT&T', 'T-Mobile', 'Verizon', 'Metro', 'Cricket', 'Boost', 'Other'];

// The phones of one product tracked by IMEI: what's in stock, what sold, and receiving new ones (admins).
// Receiving: scan the IMEIs one per line; the details below apply to all of them.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-product-units-modal',
  imports: [DatePipe, ReactiveFormsModule],
  templateUrl: './product-units-modal.html',
})
export class ProductUnitsModal {
  private products = inject(ProductService);

  product = input.required<Product>();
  isAdmin = input(false);
  /** Open straight on the receive form */
  startReceiving = input(false);
  changed = output<Product | null>();
  close = output<void>();

  money = money;
  conditions = UNIT_CONDITIONS;
  carrierLocks = CARRIER_LOCKS;

  status = signal<UnitStatus | 'all'>('in_stock');
  units = signal<ProductUnit[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  receiving = signal(false);
  saving = signal(false);
  receiveForm = new FormGroup({
    imeis: new FormControl('', { nonNullable: true }),
    condition: new FormControl('New', { nonNullable: true }),
    carrier_lock: new FormControl('Unlocked', { nonNullable: true }),
    color: new FormControl('', { nonNullable: true }),
    storage: new FormControl('', { nonNullable: true }),
    cost: new FormControl<number | null>(null),
    price: new FormControl<number | null>(null),
  });

  /** The IMEIs typed or scanned, one per line (spaces and dashes are fine) */
  scanned = computed(() => this.imeiText().split(/[\n,]+/).map((s) => s.trim()).filter(Boolean));
  private imeiText = signal('');

  ngOnInit() {
    this.receiveForm.controls.imeis.valueChanges.subscribe((v) => this.imeiText.set(v));
    if (this.startReceiving() && this.isAdmin()) this.receiving.set(true);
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
    const v = this.receiveForm.getRawValue();
    const blankToNull = (s: string) => s.trim() || null;
    const numOrNull = (n: number | null) => (n === null || (n as unknown) === '' ? null : Number(n));
    const input: ReceiveUnitsInput = {
      imeis,
      condition: v.condition,
      carrier_lock: v.carrier_lock,
      color: blankToNull(v.color),
      storage: blankToNull(v.storage),
      cost: numOrNull(v.cost),
      price: numOrNull(v.price),
    };
    this.saving.set(true);
    this.error.set(null);
    this.products.receiveUnits(this.product().id, input).subscribe({
      next: (res) => {
        this.saving.set(false);
        this.notice.set(`Received ${res.received} phone${res.received === 1 ? '' : 's'}. ${res.product.stock_quantity} in stock now.`);
        // Keep the details for the next batch; clear the IMEIs
        this.receiveForm.controls.imeis.setValue('');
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
    return [u.condition, u.carrier_lock, u.color, u.storage].filter(Boolean).join(' · ');
  }
}
