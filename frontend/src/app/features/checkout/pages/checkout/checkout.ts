import type { Permission } from '../../../../core/permissions/permissions';
import { Component, DestroyRef, ElementRef, computed, inject, signal, viewChild, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { AuthService } from '../../../../core/services/auth';
import { ProductService } from '../../../../core/services/product';
import { SaleService } from '../../../../core/services/sale';
import { ClientService } from '../../../../core/services/client';
import { RepairService } from '../../../../core/services/repair';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { PrintService } from '../../../../core/services/print';
import { Product, ProductUnit } from '../../../../shared/models/product.interface';
import { SaleDetail, SaleLineInput, SaleRow } from '../../../../shared/models/sale.interface';
import { Client } from '../../../../shared/models/client.interface';
import { RepairTicket } from '../../../../shared/models/repair.interface';
import { apiError, money, phone, todayIn } from '../../../../shared/utils/format';
import { SaleDetailModal } from '../../components/sale-detail-modal/sale-detail-modal';
import { unitSummary, unitWarnings } from '../../../../shared/utils/unit-details';

type View = 'register' | 'sales' | 'setup';

/** A line in the cart. Money in cents. */
interface CartLine {
  key: string;
  kind: 'product' | 'unit' | 'repair';
  id: number;                 // product, phone (unit) or repair ticket id
  description: string;
  detail: string;             // IMEI, condition... shown under the name
  quantity: number;
  listCents: number;          // shelf price (or the repair balance)
  priceCents: number;         // what the customer pays per item
  taxable: boolean;
  maxQuantity: number | null; // stock on hand for counted products
}

const PRINT_KEY = 'atarline_print_sale_receipt';
const toCents = (v: string | number | null | undefined) => Math.round(Number(v ?? 0) * 100);

// The register: scan phones by IMEI and products by barcode, take repair payments, and record the sale.
// Card payments are run on the store's own card terminal; Atarline records the method.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-checkout',
  imports: [DatePipe, RouterLink, SaleDetailModal],
  templateUrl: './checkout.html',
})
export class Checkout {
  private productService = inject(ProductService);
  private saleService = inject(SaleService);
  private clientService = inject(ClientService);
  private repairService = inject(RepairService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);
  private authService = inject(AuthService);
  private destroyRef = inject(DestroyRef);

  money = money;
  phone = phone;
  Number = Number;

  scanInput = viewChild<ElementRef<HTMLInputElement>>('scan');

  can = (permission: Permission) => this.authService.can(permission);
  view = signal<View>('register');
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  settings = this.settingsService.settings;
  taxRate = computed(() => Number(this.settings()?.store?.tax_rate ?? 0));
  /** "8" or "8.875" */
  taxPercent = computed(() => String(Math.round(this.taxRate() * 100000) / 1000));
  paymentMethods = computed(() => this.settings()?.payment_methods ?? ['Cash', 'Card']);

  // ---------- scanning ----------
  products = signal<Product[]>([]);
  code = signal('');
  scanMessage = signal<string | null>(null);
  looking = signal(false);
  /** A phone product whose barcode was scanned: pick which phone */
  pickFrom = signal<{ product: Product; units: ProductUnit[] } | null>(null);

  /** Products matching what's typed, for items without a barcode */
  matches = computed(() => {
    const q = this.code().trim().toLowerCase();
    if (q.length < 2 || /^\d{8,}$/.test(q)) return [];
    return this.products()
      .filter((p) => p.name.toLowerCase().includes(q) || (p.barcode ?? '').toLowerCase().includes(q))
      .slice(0, 8);
  });

  // ---------- product grid ----------
  gridCategory = signal('');
  /** 'All' plus the categories this store actually has products in */
  gridCategories = computed(() => ['', ...new Set(this.products().filter((p) => p.is_active).map((p) => p.category))]);
  gridProducts = computed(() =>
    this.products()
      .filter((p) => p.is_active && (!this.gridCategory() || p.category === this.gridCategory()))
      .sort((a, b) => a.name.localeCompare(b.name))
  );

  inCartCount(p: Product) {
    return this.cart()
      .filter((l) => (l.kind === 'product' && l.id === p.id) || (l.kind === 'unit' && l.description === p.name))
      .reduce((s, l) => s + l.quantity, 0);
  }

  // ---------- cart ----------
  cart = signal<CartLine[]>([]);
  subtotalCents = computed(() => this.cart().reduce((s, l) => s + l.priceCents * l.quantity, 0));
  taxCents = computed(() =>
    this.cart().reduce((s, l) => s + (l.taxable ? Math.round(l.priceCents * l.quantity * this.taxRate()) : 0), 0)
  );
  totalCents = computed(() => this.subtotalCents() + this.taxCents());
  discountCents = computed(() =>
    this.cart().reduce((s, l) => s + (l.kind !== 'repair' ? (l.listCents - l.priceCents) * l.quantity : 0), 0)
  );

  // ---------- customer ----------
  clients = signal<Client[]>([]);
  customer = signal<Client | null>(null);
  customerSearch = signal('');
  customerMatches = computed(() => {
    const q = this.customerSearch().trim().toLowerCase();
    if (q.length < 2) return [];
    const digits = q.replace(/\D/g, '');
    return this.clients()
      .filter((c) => c.full_name.toLowerCase().includes(q) || (digits.length >= 3 && (c.phone_number ?? '').replace(/\D/g, '').includes(digits)))
      .slice(0, 6);
  });
  openRepairs = signal<RepairTicket[]>([]);

  // ---------- payment ----------
  paymentMethod = signal('Cash');
  tendered = signal<number | null>(null);
  changeCents = computed(() => {
    const t = this.tendered();
    return t === null ? null : toCents(t) - this.totalCents();
  });
  note = signal('');
  printReceipt = signal(this.readPrintPref());
  completing = signal(false);
  lastSale = signal<SaleDetail | null>(null);

  // ---------- sales ----------
  day = signal('');
  salesSearch = signal('');
  private salesSearch$ = new Subject<void>();
  sales = signal<SaleRow[]>([]);
  salesLoading = signal(false);
  openSaleId = signal<number | null>(null);
  dayTotals = computed(() => {
    const rows = this.sales();
    const byMethod = new Map<string, number>();
    let net = 0;
    let tax = 0;
    for (const s of rows) {
      net += toCents(s.total_amount);
      tax += toCents(s.tax_amount);
      byMethod.set(s.payment_method, (byMethod.get(s.payment_method) ?? 0) + toCents(s.total_amount));
    }
    return { count: rows.filter((s) => !s.refund_of_sale_id).length, net, tax, byMethod: [...byMethod.entries()] };
  });

  // ---------- setup ----------
  taxDraft = signal<number | null>(null);
  savingSetup = signal(false);

  ngOnInit() {
    this.settingsService.load().subscribe({
      next: (s) => {
        this.day.set(todayIn(s.timezone));
        if (!s.payment_methods.includes(this.paymentMethod())) this.paymentMethod.set(s.payment_methods[0] ?? 'Cash');
        this.taxDraft.set(Math.round(Number(s.store.tax_rate) * 100000) / 1000);
      },
      error: () => this.day.set(todayIn(undefined)),
    });
    this.loadProducts();
    this.clientService.getClients().subscribe({ next: (c) => this.clients.set(c), error: () => undefined });
    this.salesSearch$.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.loadSales());
  }

  showView(view: View) {
    this.view.set(view);
    if (view === 'sales') this.loadSales();
    if (view === 'register') this.focusScan();
  }

  private loadProducts() {
    this.productService.getProducts().subscribe({ next: (p) => this.products.set(p), error: () => undefined });
  }

  focusScan() {
    setTimeout(() => this.scanInput()?.nativeElement.focus());
  }

  // ---------- scanning ----------

  /** Enter in the scan box: a barcode scanner types the code and presses Enter */
  onScan() {
    const code = this.code().trim();
    if (!code) return;
    // Typed a name and there's exactly one match: add it
    const typed = this.matches();
    if (typed.length === 1 && !/^\d{8,}$/.test(code) && typed[0].barcode !== code) {
      this.addProduct(typed[0]);
      return;
    }
    this.looking.set(true);
    this.scanMessage.set(null);
    this.productService.lookup(code).subscribe({
      next: (r) => {
        this.looking.set(false);
        switch (r.type) {
          case 'unit':
            this.addUnit(r.unit, r.product);
            break;
          case 'product_units':
            this.choosePhone(r.product, r.units);
            break;
          case 'product':
            this.addProduct(r.product);
            break;
          default:
            this.scanMessage.set(r.message);
            this.code.set('');
        }
      },
      error: (err) => {
        this.looking.set(false);
        this.scanMessage.set(apiError(err, 'Could not look that up.'));
      },
    });
  }

  /** Picked from the typed matches */
  pickProduct(p: Product) {
    if (p.track_imei) {
      this.productService.getUnits(p.id, 'in_stock').subscribe({
        next: (units) => this.choosePhone(p, units),
        error: (err) => this.scanMessage.set(apiError(err, 'Could not load the phones.')),
      });
    } else {
      this.addProduct(p);
    }
  }

  private choosePhone(product: Product, units: ProductUnit[]) {
    const available = units.filter((u) => !this.cart().some((l) => l.kind === 'unit' && l.id === u.id));
    this.code.set('');
    if (available.length === 0) {
      this.scanMessage.set(`No ${product.name} in stock${units.length ? ' that isn\'t already in the cart' : ''}. Scan the phone's IMEI.`);
      return;
    }
    this.pickFrom.set({ product, units: available });
  }

  unitDetails(u: ProductUnit) {
    return unitSummary(u);
  }

  unitWarnings(u: ProductUnit) {
    return unitWarnings(u);
  }

  addUnit(unit: ProductUnit, product: Product) {
    this.pickFrom.set(null);
    this.code.set('');
    if (this.cart().some((l) => l.kind === 'unit' && l.id === unit.id)) {
      this.scanMessage.set(`${unit.imei} is already in the cart.`);
      this.focusScan();
      return;
    }
    const price = toCents(unit.sale_price);
    this.cart.update((c) => [
      ...c,
      {
        key: `u${unit.id}`,
        kind: 'unit',
        id: unit.id,
        description: product.name,
        detail: [`IMEI ${unit.imei}`, this.unitDetails(unit), ...unitWarnings(unit).map((w) => `Warning: ${w}`)].filter(Boolean).join(' · '),
        quantity: 1,
        listCents: price,
        priceCents: price,
        taxable: product.is_taxable,
        maxQuantity: 1,
      },
    ]);
    this.scanMessage.set(null);
    this.focusScan();
  }

  addProduct(p: Product) {
    this.code.set('');
    this.scanMessage.set(null);
    if (p.track_imei) {
      this.pickProduct(p);
      return;
    }
    const existing = this.cart().find((l) => l.kind === 'product' && l.id === p.id);
    if (existing) {
      this.setQuantity(existing, existing.quantity + 1);
    } else {
      if (p.stock_quantity < 1) this.scanMessage.set(`${p.name} shows 0 in stock. Fix the count in Inventory if it's on the shelf.`);
      const price = toCents(p.price);
      this.cart.update((c) => [
        ...c,
        {
          key: `p${p.id}`,
          kind: 'product',
          id: p.id,
          description: p.name,
          detail: p.barcode ?? '',
          quantity: 1,
          listCents: price,
          priceCents: price,
          taxable: p.is_taxable,
          maxQuantity: p.stock_quantity,
        },
      ]);
    }
    this.focusScan();
  }

  // ---------- cart ----------

  setQuantity(line: CartLine, quantity: number) {
    if (!Number.isInteger(quantity) || quantity < 1) return;
    if (line.maxQuantity !== null && quantity > line.maxQuantity) {
      this.scanMessage.set(`Only ${line.maxQuantity} ${line.description} in stock.`);
      quantity = Math.max(1, line.maxQuantity);
    }
    this.cart.update((c) => c.map((l) => (l.key === line.key ? { ...l, quantity } : l)));
  }

  setPrice(line: CartLine, value: string) {
    if (line.kind !== 'repair' && !this.can('sales.price')) return; // the server refuses it too
    const cents = toCents(value);
    if (!Number.isFinite(cents) || cents < 0 || value === '') return;
    if (line.kind === 'repair' && (cents === 0 || cents > line.listCents)) {
      this.scanMessage.set(`A repair payment can be up to the ${money(line.listCents / 100)} owed.`);
      return;
    }
    this.cart.update((c) => c.map((l) => (l.key === line.key ? { ...l, priceCents: cents } : l)));
  }

  removeLine(line: CartLine) {
    this.cart.update((c) => c.filter((l) => l.key !== line.key));
    this.focusScan();
  }

  clearSale() {
    if (this.cart().length && !window.confirm('Clear this sale?')) return;
    this.resetSale();
  }

  private resetSale() {
    this.cart.set([]);
    this.customer.set(null);
    this.customerSearch.set('');
    this.openRepairs.set([]);
    this.tendered.set(null);
    this.note.set('');
    this.scanMessage.set(null);
    this.pickFrom.set(null);
    this.focusScan();
  }

  // ---------- customer ----------

  selectCustomer(c: Client) {
    // Repair payments belong to one customer
    const otherRepairs = this.cart().filter((l) => l.kind === 'repair');
    if (otherRepairs.length && this.customer()?.id !== c.id) this.cart.update((cart) => cart.filter((l) => l.kind !== 'repair'));
    this.customer.set(c);
    this.customerSearch.set('');
    this.openRepairs.set([]);
    if (!c.id) return;
    this.repairService.getRepairs({ clientId: c.id }).subscribe({
      next: (rows) => this.openRepairs.set(rows.filter((r) => r.status !== 'Cancelled' && Number(r.balance) > 0)),
      error: () => undefined,
    });
  }

  removeCustomer() {
    this.customer.set(null);
    this.openRepairs.set([]);
    this.cart.update((c) => c.filter((l) => l.kind !== 'repair'));
  }

  addRepairPayment(r: RepairTicket) {
    if (this.cart().some((l) => l.kind === 'repair' && l.id === r.id)) return;
    const balance = toCents(r.balance);
    this.cart.update((c) => [
      ...c,
      {
        key: `r${r.id}`,
        kind: 'repair',
        id: r.id,
        description: `Repair ticket #${r.ticket_number}`,
        detail: [r.device_label, r.status].filter(Boolean).join(' · ') + ' · balance ' + money(r.balance),
        quantity: 1,
        listCents: balance,
        priceCents: balance,
        taxable: false,
        maxQuantity: 1,
      },
    ]);
  }

  inCart(r: RepairTicket) {
    return this.cart().some((l) => l.kind === 'repair' && l.id === r.id);
  }

  // ---------- payment ----------

  quickCash(): number[] {
    const total = this.totalCents() / 100;
    if (total <= 0) return [];
    const options = [Math.ceil(total), Math.ceil(total / 5) * 5, Math.ceil(total / 20) * 20, Math.ceil(total / 50) * 50, Math.ceil(total / 100) * 100];
    return [...new Set(options)].slice(0, 4);
  }

  setPrintReceipt(value: boolean) {
    this.printReceipt.set(value);
    try { localStorage.setItem(PRINT_KEY, value ? '1' : '0'); } catch { /* private window */ }
  }

  private readPrintPref() {
    try { return localStorage.getItem(PRINT_KEY) !== '0'; } catch { return true; }
  }

  canComplete = computed(() => {
    if (this.cart().length === 0 || this.completing()) return false;
    const change = this.changeCents();
    return !(this.paymentMethod() === 'Cash' && change !== null && change < 0);
  });

  complete() {
    if (!this.canComplete()) return;
    const items: SaleLineInput[] = this.cart().map((l) => {
      const price = l.priceCents / 100;
      if (l.kind === 'unit') return { product_unit_id: l.id, price };
      if (l.kind === 'repair') return { repair_ticket_id: l.id, amount: price };
      return { product_id: l.id, quantity: l.quantity, price };
    });
    const change = this.paymentMethod() === 'Cash' ? this.changeCents() : null;
    this.completing.set(true);
    this.error.set(null);
    this.saleService
      .checkout({ client_id: this.customer()?.id ?? null, payment_method: this.paymentMethod(), note: this.note().trim() || null, items })
      .subscribe({
        next: ({ sale }) => {
          this.completing.set(false);
          this.lastSale.set(sale);
          this.notice.set(
            `Receipt #${sale.receipt_number}: ${money(sale.total_amount)} ${sale.payment_method}.` +
              (change !== null && change > 0 ? ` Change due: ${money(change / 100)}.` : '')
          );
          if (this.printReceipt()) this.printService.printSaleReceipt(sale.id);
          this.resetSale();
          this.loadProducts();
        },
        error: (err) => {
          this.completing.set(false);
          this.error.set(apiError(err, 'Could not complete the sale.'));
          this.loadProducts();
        },
      });
  }

  reprintLast() {
    const s = this.lastSale();
    if (s) this.printService.printSaleReceipt(s.id);
  }

  // ---------- sales ----------

  loadSales() {
    this.salesLoading.set(true);
    const q = this.salesSearch().trim();
    const filters = q ? { q } : { from: this.day(), to: this.day() };
    this.saleService.getSales(filters).subscribe({
      next: (rows) => {
        this.sales.set(rows);
        this.salesLoading.set(false);
      },
      error: (err) => {
        this.salesLoading.set(false);
        this.error.set(apiError(err, 'Could not load sales.'));
      },
    });
  }

  onDayChange(value: string) {
    if (!value) return;
    this.day.set(value);
    this.salesSearch.set('');
    this.loadSales();
  }

  onSalesSearch(value: string) {
    this.salesSearch.set(value);
    this.salesSearch$.next();
  }

  onRefunded(refund: SaleDetail) {
    this.notice.set(`Refund receipt #${refund.receipt_number}: ${money(refund.total_amount)} back by ${refund.payment_method}.`);
    this.loadSales();
    this.loadProducts();
  }

  // ---------- setup ----------

  saveTaxRate() {
    const pct = Number(this.taxDraft());
    if (!Number.isFinite(pct) || pct < 0 || pct > 25) {
      this.error.set('Enter a tax rate between 0 and 25%.');
      return;
    }
    this.savingSetup.set(true);
    this.settingsService.update({ tax_rate: Math.round(pct * 1000) / 100000 }).subscribe({
      next: () => {
        this.savingSetup.set(false);
        this.notice.set(`Sales tax set to ${pct}%.`);
      },
      error: (err) => {
        this.savingSetup.set(false);
        this.error.set(apiError(err, 'Could not save the tax rate.'));
      },
    });
  }
}
