import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';
import { LucideDynamicIcon, provideLucideIcons, LucideShoppingCart, LucideWrench, LucideReceipt, LucideUserPlus, LucidePackage, LucidePhone, LucideChevronRight, LucideTrendingUp, LucideTrendingDown, LucideMinus, LucideRefreshCw, LucideCircleCheck, LucideTable, LucideChartColumn } from '@lucide/angular';

import { AuthService } from '../../../../core/services/auth';
import { DashboardService } from '../../../../core/services/dashboard';
import { PlanService } from '../../../../core/services/plan';
import { Dashboard as DashboardData } from '../../../../shared/models/dashboard.interface';
import { apiError, money, phone, shortDate } from '../../../../shared/utils/format';
import { DayColumn, DayColumns } from '../../components/day-columns/day-columns';

type Trend = { text: string; dir: 'up' | 'down' | 'same' } | null;

// Home: the answers someone at the counter needs first. How today is going, who is waiting on us,
// who to call about a bill, and what to reorder. Every card opens the page where the work is done.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-dashboard',
  imports: [RouterLink, LucideDynamicIcon, DayColumns],
  templateUrl: './dashboard.html',
  providers: [
    provideLucideIcons(LucideShoppingCart, LucideWrench, LucideReceipt, LucideUserPlus, LucidePackage, LucidePhone, LucideChevronRight, LucideTrendingUp, LucideTrendingDown, LucideMinus, LucideRefreshCw, LucideCircleCheck, LucideTable, LucideChartColumn),
  ],
})
export class Dashboard {
  private api = inject(DashboardService);
  private auth = inject(AuthService);
  private plan = inject(PlanService);

  data = signal<DashboardData | null>(null);
  loading = signal(true);
  error = signal<string | null>(null);
  showTable = signal(false);

  money = money;
  phone = phone;
  shortDate = shortDate;
  moneyAxis = (v: number) => (v >= 1000 ? `$${(v / 1000).toFixed(v % 1000 ? 1 : 0)}k` : `$${v}`);
  countAxis = (v: number) => String(v);

  firstName = computed(() => {
    const u = this.auth.currentUser();
    return (u?.fullName || u?.username || '').split(' ')[0];
  });

  greeting = computed(() => {
    const h = new Date().getHours();
    return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
  });

  todayLabel = computed(() => {
    const d = this.data()?.today;
    if (!d) return '';
    const [y, m, day] = d.split('-').map(Number);
    return new Date(y, m - 1, day).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric' });
  });

  /** Same weekday last week, e.g. "last Monday" */
  lastWeekday = computed(() => {
    const d = this.data()?.today;
    if (!d) return 'last week';
    const [y, m, day] = d.split('-').map(Number);
    return 'last ' + new Date(y, m - 1, day).toLocaleDateString('en-US', { weekday: 'long' });
  });

  canRepairs = computed(() => this.plan.canAccess('repairs') && !!this.data()?.repairs);
  canBills = computed(() => this.plan.canAccess('subscriptions') && !!this.data()?.bills);

  moneyTrend = computed<Trend>(() => {
    const t = this.data()?.today_summary;
    if (!t || t.store_money === null || t.store_money_last_week === null) return null;
    return this.trend(t.store_money - t.store_money_last_week, (n) => money(n));
  });

  salesTrend = computed<Trend>(() => {
    const t = this.data()?.today_summary;
    if (!t || t.sales_last_week === null) return null;
    return this.trend(t.sales - t.sales_last_week, (n) => `${n} ${n === 1 ? 'sale' : 'sales'}`);
  });

  private trend(diff: number, fmt: (n: number) => string): Trend {
    const when = this.lastWeekday();
    if (Math.abs(diff) < 0.005) return { text: `Same as ${when}`, dir: 'same' };
    return diff > 0
      ? { text: `${fmt(diff)} more than ${when}`, dir: 'up' }
      : { text: `${fmt(-diff)} less than ${when}`, dir: 'down' };
  }

  /** The chart: store money per day, or the number of sales when money is hidden */
  chart = computed<DayColumn[]>(() => {
    const d = this.data();
    if (!d) return [];
    const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
    return d.days.map((day) => {
      const bills = day.bill_payments ? plural(day.bill_payments, 'bill payment', 'bill payments') : '';
      return {
        day: day.day,
        value: d.show_money ? day.store_money ?? 0 : day.sales,
        detail: d.show_money
          ? plural(day.sales, 'sale', 'sales') + (bills ? `, ${bills}` : '')
          : bills || undefined,
      };
    });
  });

  chartTotal = computed(() => this.chart().reduce((s, c) => s + c.value, 0));

  /** How many quick-number cards show, so they fill whole rows (6 → two rows of 3) */
  kpiCount = computed(() => {
    const d = this.data();
    if (!d) return 5;
    // always: sales today, running low
    return 2 + (d.show_money ? 1 : 0) + (this.canRepairs() ? 1 : 0) + (this.canBills() ? 1 : 0) + (d.commission_this_month ? 1 : 0);
  });

  oldestWaiting = computed(() => this.data()?.repairs?.ready[0]?.days_waiting ?? 0);

  ngOnInit() {
    this.load();
  }

  load() {
    this.loading.set(true);
    this.error.set(null);
    this.api.get().subscribe({
      next: (d) => {
        this.data.set(d);
        this.loading.set(false);
      },
      error: (err) => {
        this.loading.set(false);
        this.error.set(apiError(err, 'Could not load today\'s numbers.'));
      },
    });
  }

  chartDay(day: string) {
    const [y, m, d] = day.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric' });
  }

  waitingText(days: number) {
    if (days <= 0) return 'Ready today';
    return days === 1 ? 'Waiting 1 day' : `Waiting ${days} days`;
  }

  billText(a: { status: string; days_overdue: number | null; days_until_due: number | null }) {
    if (a.status === 'overdue') return a.days_overdue === 1 ? '1 day late' : `${a.days_overdue} days late`;
    if (a.days_until_due === 0) return 'Due today';
    return a.days_until_due === 1 ? 'Due tomorrow' : `Due in ${a.days_until_due} days`;
  }
}
