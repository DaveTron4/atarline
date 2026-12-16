import { Component, EventEmitter, Output, computed, inject, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink, RouterLinkActive } from '@angular/router';
import { LucideDynamicIcon, provideLucideIcons, LucideHouse, LucideShoppingCart, LucideCalculator, LucidePackage, LucideUsers, LucideWrench, LucideReceipt, LucideBell, LucideUserCog, LucideSettings, LucideX } from '@lucide/angular';

import { AuthService } from '../../../core/services/auth';
import { PlanService } from '../../../core/services/plan';
import { StoreSettingsService } from '../../../core/services/store-settings';
import { StoreMark } from '../store-mark/store-mark';

type NavItem = { path: string; label: string; icon: string; show?: () => boolean };
type NavGroup = { label: string | null; items: NavItem[] };

// The main menu: always shows names next to icons, grouped by what people do.
// On phones and tablets it opens as a drawer from the top bar's menu button.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-sidebar',
  imports: [RouterLink, RouterLinkActive, LucideDynamicIcon, StoreMark],
  templateUrl: './sidebar.html',
  providers: [
    provideLucideIcons(LucideHouse, LucideShoppingCart, LucideCalculator, LucidePackage, LucideUsers, LucideWrench, LucideReceipt, LucideBell, LucideUserCog, LucideSettings, LucideX),
  ],
})
export class Sidebar {
  /** Phones/tablets: close the drawer after choosing a page */
  @Output() navigate = new EventEmitter<void>();
  @Output() close = new EventEmitter<void>();

  private authService = inject(AuthService);
  private planService = inject(PlanService);
  private settingsService = inject(StoreSettingsService);

  constructor() {
    // The store can switch modules off; settings are cached, so this is one request per login
    this.settingsService.load().subscribe({ error: () => undefined });
  }

  storeName = computed(() => this.settingsService.settings()?.store?.store_name ?? 'Your store');
  tier = this.planService.tier;

  private isAdmin = computed(() => ['admin', 'superadmin'].includes(this.authService.currentUser()?.role ?? ''));
  private modules = computed(() => this.settingsService.settings()?.enabled_modules);
  private canRepairs = computed(
    () => this.planService.loaded() && this.planService.canAccess('repairs') && (this.modules()?.repairs ?? true)
  );
  private canBills = computed(
    () => this.planService.loaded() && this.planService.canAccess('subscriptions') && (this.modules()?.bill_payments ?? true)
  );

  groups: NavGroup[] = [
    {
      label: null,
      items: [
        { path: '/dashboard', label: 'Home', icon: 'house' },
        { path: '/checkout', label: 'Checkout', icon: 'shopping-cart' },
      ],
    },
    {
      label: 'Customers',
      items: [
        { path: '/clients', label: 'Customers', icon: 'users' },
        { path: '/repairs', label: 'Repairs', icon: 'wrench', show: () => this.canRepairs() },
        { path: '/bills', label: 'Bill pay', icon: 'receipt', show: () => this.canBills() },
        { path: '/reminders', label: 'Reminders', icon: 'bell' },
      ],
    },
    {
      label: 'Store',
      items: [
        { path: '/inventory', label: 'Inventory', icon: 'package' },
        { path: '/end-of-day', label: 'End of day', icon: 'calculator' },
        { path: '/employees', label: 'Employees', icon: 'user-cog', show: () => this.isAdmin() },
        { path: '/settings', label: 'Settings', icon: 'settings', show: () => this.isAdmin() },
      ],
    },
  ];

  visible(item: NavItem) {
    return item.show ? item.show() : true;
  }
}
