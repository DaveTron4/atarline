import type { Permission } from '../../../../core/permissions/permissions';
import { untracked, effect, Component, DestroyRef, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Subject, debounceTime } from 'rxjs';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth';
import { ProductService } from '../../../../core/services/product';
import { PRODUCT_CATEGORIES, Product } from '../../../../shared/models/product.interface';
import { apiError, money } from '../../../../shared/utils/format';
import { ProductFormModal } from '../../components/product-form-modal/product-form-modal';
import { ProductUnitsModal } from '../../components/product-units-modal/product-units-modal';
import { PrintLabelsModal } from '../../components/print-labels-modal/print-labels-modal';

// Inventory: what's on the shelf. Everyone can look; admins add products, receive stock and phones.
import { CostsService } from '../../../../core/services/costs';
import { Cost } from '../../../../shared/components/cost/cost';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-inventory-dashboard',
  imports: [Cost, RouterLink, ProductFormModal, ProductUnitsModal, PrintLabelsModal],
  templateUrl: './inventory-dashboard.html',
})
export class InventoryDashboard {
  costs = inject(CostsService);
  // Costs were unlocked or locked: load again, so the amounts appear or go
  private reloadOnCosts = effect(() => {
    if (this.costs.version()) untracked(() => this.load());
  });
  private productService = inject(ProductService);
  private authService = inject(AuthService);
  private destroyRef = inject(DestroyRef);
  private route = inject(ActivatedRoute);

  money = money;
  categories = PRODUCT_CATEGORIES;

  can = (permission: Permission) => this.authService.can(permission);

  products = signal<Product[]>([]);
  loading = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  search = signal('');
  category = signal('');
  lowStockOnly = signal(false);
  showArchived = signal(false);
  private search$ = new Subject<void>();

  // Filter by category and low stock on the screen; search goes to the server (names, barcodes)
  shown = computed(() =>
    this.products().filter(
      (p) => (!this.category() || p.category === this.category()) && (!this.lowStockOnly() || this.isLow(p))
    )
  );
  lowCount = computed(() => this.products().filter((p) => p.is_active && this.isLow(p)).length);
  stockValue = computed(() =>
    this.products().filter((p) => p.is_active).reduce((sum, p) => sum + Math.round(Number(p.cost ?? 0) * 100) * p.stock_quantity, 0) / 100
  );
  usedCategories = computed(() => {
    const seen = new Set(this.products().map((p) => p.category));
    return [...this.categories.filter((c) => seen.has(c)), ...[...seen].filter((c) => !this.categories.includes(c))];
  });

  // Modals
  editing = signal<Product | 'new' | null>(null);
  unitsOf = signal<Product | null>(null);
  unitsReceive = signal(false);
  stockOf = signal<Product | null>(null);
  stockMode = signal<'add' | 'set'>('add');
  stockQty = signal<number | null>(null);
  stockSaving = signal(false);

  ngOnInit() {
    // ?q= from the top bar's search or a home screen link: open with that search (and again if it changes)
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((params) => {
      this.search.set(params.get('q') ?? '');
      this.load();
    });
    this.search$.pipe(debounceTime(300), takeUntilDestroyed(this.destroyRef)).subscribe(() => this.load());
  }

  isLow(p: Product) {
    return p.stock_quantity <= p.min_stock_level;
  }

  load() {
    this.loading.set(true);
    this.productService.getProducts({ q: this.search(), includeInactive: this.showArchived() }).subscribe({
      next: (rows) => {
        this.products.set(rows);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err, 'Could not load inventory.'));
      },
    });
  }

  onSearch(value: string) {
    this.search.set(value);
    this.search$.next();
  }

  toggleArchived(value: boolean) {
    this.showArchived.set(value);
    this.load();
  }

  // ---------- labels ----------
  /** Products ticked in the list, to print labels for several at once */
  selected = signal<Set<number>>(new Set());
  labelsFor = signal<{ products: Product[]; copies: Record<number, number> } | null>(null);
  /** After receiving stock or adding a product: offer labels for what came in */
  labelOffer = signal<{ product: Product; copies: number } | null>(null);
  allShownSelected = computed(() => this.shown().length > 0 && this.shown().every((p) => this.selected().has(p.id)));

  toggleSelected(p: Product, on: boolean) {
    this.selected.update((s) => {
      const next = new Set(s);
      if (on) next.add(p.id);
      else next.delete(p.id);
      return next;
    });
  }

  clearSelection() {
    this.selected.set(new Set());
  }

  toggleAllShown(on: boolean) {
    this.selected.set(on ? new Set(this.shown().map((p) => p.id)) : new Set());
  }

  openLabels(products: Product[], copies: Record<number, number> = {}) {
    this.labelOffer.set(null);
    this.labelsFor.set({ products, copies });
  }

  openOffer(o: { product: Product; copies: number }) {
    this.openLabels([o.product], { [o.product.id]: o.copies });
  }

  labelsForSelected() {
    const ids = this.selected();
    this.openLabels(this.products().filter((p) => ids.has(p.id)));
  }

  onBarcodeMade(p: Product) {
    this.products.update((rows) => rows.map((r) => (r.id === p.id ? p : r)));
  }

  // ---------- add / edit ----------

  onSaved(p: Product) {
    const isNew = this.editing() === 'new';
    this.editing.set(null);
    this.notice.set(isNew ? `Added ${p.name}.` : `Saved ${p.name}.`);
    this.load();
    // A new counted product with a barcode: offer labels for what was put on the shelf
    if (isNew && !p.track_imei && p.barcode && p.stock_quantity > 0) this.labelOffer.set({ product: p, copies: p.stock_quantity });
    // A new phone product has nothing in stock yet: go straight to receiving its phones
    if (isNew && p.track_imei) this.openUnits(p, true);
  }

  archive(p: Product) {
    if (!window.confirm(`Archive "${p.name}"? It disappears from inventory and checkout. Past sales keep it.`)) return;
    this.productService.archiveProduct(p.id).subscribe({
      next: () => {
        this.notice.set(`Archived ${p.name}.`);
        this.load();
      },
      error: (err) => this.error.set(apiError(err, 'Could not archive the product.')),
    });
  }

  // ---------- phones by IMEI ----------

  openUnits(p: Product, receive = false) {
    this.unitsReceive.set(receive);
    this.unitsOf.set(p);
  }

  onUnitsChanged(updated: Product | null) {
    if (updated) this.products.update((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
    else this.load();
  }

  // ---------- counted stock ----------

  openStock(p: Product) {
    this.stockOf.set(p);
    this.stockMode.set('add');
    this.stockQty.set(null);
  }

  saveStock() {
    const p = this.stockOf();
    const qty = Number(this.stockQty());
    if (!p || !Number.isInteger(qty) || qty < 0 || (this.stockMode() === 'add' && qty === 0)) {
      this.error.set('Enter a whole number.');
      return;
    }
    this.stockSaving.set(true);
    const change = this.stockMode() === 'add' ? { add: qty } : { set_quantity: qty };
    this.productService.adjustStock(p.id, change).subscribe({
      next: (updated) => {
        this.stockSaving.set(false);
        this.stockOf.set(null);
        this.products.update((rows) => rows.map((r) => (r.id === updated.id ? updated : r)));
        this.notice.set(`${updated.name}: ${updated.stock_quantity} in stock.`);
        if (this.stockMode() === 'add') this.labelOffer.set({ product: updated, copies: qty });
      },
      error: (err) => {
        this.stockSaving.set(false);
        this.error.set(apiError(err, 'Could not change the stock.'));
      },
    });
  }
}
