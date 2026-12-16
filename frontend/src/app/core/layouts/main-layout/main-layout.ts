import { Component, HostListener, inject, OnInit, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterOutlet } from '@angular/router';

import { Sidebar } from '../../../shared/components/sidebar/sidebar';
import { Header } from '../../../shared/components/header/header';
import { PlanService } from '../../services/plan';

// Logged-in screens: menu on the left (a drawer on phones and tablets), top bar, and the page.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-main-layout',
  imports: [Sidebar, Header, RouterOutlet],
  templateUrl: './main-layout.html',
})
export class MainLayout implements OnInit {
  private planService = inject(PlanService);
  drawerOpen = signal(false);

  ngOnInit() {
    this.planService.loadPlan();
  }

  @HostListener('document:keydown.escape')
  closeDrawer() {
    this.drawerOpen.set(false);
  }
}
