import { Component, HostListener, inject, OnInit, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { Sidebar } from '../../../shared/components/sidebar/sidebar';
import { Header } from '../../../shared/components/header/header';
import { PlanService } from '../../services/plan';
import { AuthService } from '../../services/auth';
import { CostsService } from '../../services/costs';
import { CostPinDialog } from '../../../shared/components/cost-pin-dialog/cost-pin-dialog';

// Logged-in screens: menu on the left (a drawer on phones and tablets), top bar, and the page.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-main-layout',
  imports: [Sidebar, Header, RouterOutlet, CostPinDialog],
  templateUrl: './main-layout.html',
})
export class MainLayout implements OnInit {
  private planService = inject(PlanService);
  private auth = inject(AuthService);
  costs = inject(CostsService);
  drawerOpen = signal(false);

  ngOnInit() {
    this.planService.loadPlan();
    // Whether this admin has a cost PIN (set or removed on another device since they logged in here)
    this.auth.me().subscribe({ error: () => {} });
  }

  @HostListener('document:keydown.escape')
  closeDrawer() {
    this.drawerOpen.set(false);
  }
}
