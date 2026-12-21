import { Component, ElementRef, EventEmitter, HostListener, Output, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { Router } from '@angular/router';
import { forkJoin, of, Subject, Subscription } from 'rxjs';
import { catchError, debounceTime, switchMap } from 'rxjs/operators';
import { LucideDynamicIcon, provideLucideIcons, LucideMenu, LucideSearch, LucideMoon, LucideSun, LucideMonitor, LucideLogOut, LucideX, LucideKeyRound, LucideLock, LucideLockOpen } from '@lucide/angular';

import { AuthService } from '../../../core/services/auth';
import { ThemeService, ThemeMode } from '../../../core/services/theme';
import { ClientService } from '../../../core/services/client';
import { ProductService } from '../../../core/services/product';
import { RepairService } from '../../../core/services/repair';
import { PlanService } from '../../../core/services/plan';
import { CostsService } from '../../../core/services/costs';
import { Client } from '../../models/client.interface';

type Result = { kind: 'Customer' | 'Repair' | 'Product'; title: string; detail: string; link: unknown[]; query?: Record<string, string> };

// The top bar: menu button (phones/tablets), search for customers, repairs and products,
// light/dark mode and the person's menu.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-header',
  imports: [LucideDynamicIcon],
  templateUrl: './header.html',
  providers: [
    provideLucideIcons(LucideMenu, LucideSearch, LucideMoon, LucideSun, LucideMonitor, LucideLogOut, LucideX, LucideKeyRound, LucideLock, LucideLockOpen),
  ],
})
export class Header {
  @Output() openMenu = new EventEmitter<void>();

  private authService = inject(AuthService);
  private clientService = inject(ClientService);
  private productService = inject(ProductService);
  private repairService = inject(RepairService);
  private planService = inject(PlanService);
  private router = inject(Router);
  private el = inject(ElementRef);
  theme = inject(ThemeService);
  costs = inject(CostsService);

  user = this.authService.currentUser;
  initials = computed(() => {
    const name = this.user()?.fullName || this.user()?.username || '';
    const parts = name.split(/\s+/).filter(Boolean);
    return (parts.length > 1 ? parts[0]![0]! + parts[1]![0]! : name.slice(0, 2)).toUpperCase() || '?';
  });
  roleLabel = computed(() => this.user()?.roleName ?? ({ superadmin: 'Super admin', admin: 'Owner', employee: 'Staff' })[this.user()?.role ?? 'employee'] ?? '');

  menuOpen = signal(false);

  // ---------- search ----------
  query = signal('');
  results = signal<Result[]>([]);
  searching = signal(false);
  searchOpen = signal(false);
  active = signal(0);
  private search$ = new Subject<string>();
  private sub: Subscription;
  private clients: Client[] | null = null;

  constructor() {
    this.sub = this.search$
      .pipe(
        debounceTime(200),
        switchMap((q) => {
          if (q.trim().length < 2) return of(null);
          this.searching.set(true);
          const canRepairs = this.planService.canAccess('repairs');
          return forkJoin({
            clients: this.clients ? of(this.clients) : this.clientService.getClients().pipe(catchError(() => of([] as Client[]))),
            products: this.productService.getProducts({ q }).pipe(catchError(() => of([]))),
            repairs: canRepairs ? this.repairService.getRepairs({ q }).pipe(catchError(() => of([]))) : of([]),
          });
        })
      )
      .subscribe((r) => {
        this.searching.set(false);
        if (!r) {
          this.results.set([]);
          return;
        }
        this.clients = r.clients;
        this.results.set(this.build(this.query(), r));
        this.active.set(0);
      });
  }

  ngOnDestroy() {
    this.sub.unsubscribe();
  }

  private build(q: string, r: { clients: Client[]; products: any[]; repairs: any[] }): Result[] {
    const needle = q.trim().toLowerCase();
    const digits = needle.replace(/\D/g, '');
    const customers = r.clients
      .filter((c) =>
        c.full_name.toLowerCase().includes(needle) ||
        (c.email ?? '').toLowerCase().includes(needle) ||
        (digits.length >= 3 && (c.phone_number ?? '').replace(/\D/g, '').includes(digits))
      )
      .slice(0, 5)
      .map((c): Result => ({ kind: 'Customer', title: c.full_name, detail: c.phone_number || c.email || '', link: ['/clients', c.id] }));
    const repairs = r.repairs.slice(0, 4).map((t: any): Result => ({
      kind: 'Repair', title: `#${t.ticket_number} · ${t.client_name}`, detail: `${t.model ?? t.device_model ?? ''} ${t.status === 'Done' ? '· Ready' : '· ' + t.status}`.trim(),
      link: ['/repairs', t.id],
    }));
    const products = r.products.slice(0, 4).map((p: any): Result => ({
      kind: 'Product', title: p.name, detail: `${p.barcode ?? 'No barcode'} · ${p.stock_quantity} in stock`, link: ['/inventory'], query: { q: p.name },
    }));
    return [...customers, ...repairs, ...products];
  }

  onSearch(value: string) {
    this.query.set(value);
    this.searchOpen.set(true);
    this.search$.next(value);
  }

  onSearchKey(event: KeyboardEvent) {
    const list = this.results();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.active.update((i) => Math.min(i + 1, list.length - 1));
    } else if (event.key === 'ArrowUp') {
      event.preventDefault();
      this.active.update((i) => Math.max(i - 1, 0));
    } else if (event.key === 'Enter' && list[this.active()]) {
      event.preventDefault();
      this.go(list[this.active()]!);
    } else if (event.key === 'Escape') {
      this.searchOpen.set(false);
    }
  }

  go(result: Result) {
    this.router.navigate(result.link, { queryParams: result.query });
    this.query.set('');
    this.results.set([]);
    this.searchOpen.set(false);
  }

  // ---------- menu ----------
  setTheme(mode: ThemeMode) {
    this.theme.set(mode);
  }

  openAccount() {
    this.menuOpen.set(false);
    this.router.navigate(['/account']);
  }

  logout() {
    this.menuOpen.set(false);
    this.authService.logout();
  }

  @HostListener('document:click', ['$event'])
  onDocumentClick(event: MouseEvent) {
    if (!this.el.nativeElement.contains(event.target)) {
      this.menuOpen.set(false);
      this.searchOpen.set(false);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape() {
    this.menuOpen.set(false);
    this.searchOpen.set(false);
  }
}
