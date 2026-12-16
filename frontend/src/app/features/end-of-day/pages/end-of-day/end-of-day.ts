import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth';
import { EndOfDayService } from '../../../../core/services/end-of-day';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { PrintService } from '../../../../core/services/print';
import { BlindDayReport, DayCloseRow, DayReport } from '../../../../shared/models/endOfDay.interface';
import { apiError, money, shortDate, todayIn } from '../../../../shared/utils/format';

type View = 'day' | 'history' | 'setup';

// US bills and coins, for counting the drawer
const DENOMINATIONS = [100, 50, 20, 10, 5, 2, 1, 0.25, 0.1, 0.05, 0.01];
const toCents = (v: number | string | null | undefined) => Math.round(Number(v ?? 0) * 100);

// End of day: the day's money split three ways (the store's, the carriers', commission), money by payment
// method, and closing the cash drawer (count, over/short). Each store sets (Setup tab, admins): how a day
// starts (fixed amount or carry over), who can close (anyone or admins) and blind closing (staff count
// without seeing the expected cash). Admins can change a closed day and see commission, per-person totals
// and the history.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-end-of-day',
  imports: [DatePipe, RouterLink],
  templateUrl: './end-of-day.html',
})
export class EndOfDay {
  private eod = inject(EndOfDayService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);
  private authService = inject(AuthService);

  money = money;
  shortDate = shortDate;
  denominations = DENOMINATIONS;

  isAdmin = computed(() => ['admin', 'superadmin'].includes(this.authService.currentUser()?.role ?? ''));
  view = signal<View>('day');
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  today = signal('');
  day = signal('');
  report = signal<DayReport | BlindDayReport | null>(null);
  /** The full report (admins, or staff when not closing blind) */
  full = computed(() => {
    const r = this.report();
    return r && !r.blind ? r : null;
  });
  /** Staff at a store that closes blind: only the count */
  blindReport = computed(() => {
    const r = this.report();
    return r && r.blind ? r : null;
  });
  loading = signal(false);

  // Drawer form (amounts in dollars as typed)
  editing = signal(false);
  startingCash = signal<number | null>(null);
  cashOut = signal<number | null>(null);
  note = signal('');
  counted = signal<number | null>(null);
  deposit = signal<number | null>(null);
  counting = signal(false);
  counts = signal<Partial<Record<string, number>>>({});
  saving = signal(false);

  usd = computed(() => (this.settingsService.settings()?.store?.currency ?? 'USD').toUpperCase() === 'USD');

  expectedCents = computed(() => {
    const r = this.full();
    if (!r) return 0;
    return toCents(this.startingCash()) + toCents(r.cash_in.total) - toCents(this.cashOut());
  });
  /** What stays in the drawer after the deposit (the next day's start when carrying over) */
  leftCents = computed(() => (this.counted() === null ? null : toCents(this.counted()) - toCents(this.deposit())));
  countTotalCents = computed(() =>
    Object.entries(this.counts()).reduce((s: number, [d, n]) => s + Math.round(Number(d) * 100) * (n || 0), 0)
  );
  overShortCents = computed(() => (this.counted() === null ? null : toCents(this.counted()) - this.expectedCents()));
  showForm = computed(() => {
    const r = this.report();
    return !!r && ((!r.close && r.can_close) || this.editing());
  });

  // History (admins)
  history = signal<DayCloseRow[]>([]);
  historyLoading = signal(false);
  startingDefault = signal<number | null>(null);

  // Setup (admins)
  startMode = signal<'fixed' | 'carry_over'>('fixed');
  closeBy = signal<'anyone' | 'admins'>('anyone');
  blindClose = signal(false);
  savingSetup = signal(false);

  ngOnInit() {
    this.settingsService.load().subscribe({
      next: (s) => {
        this.today.set(todayIn(s.timezone));
        this.startingDefault.set(Number(s.drawer_starting_cash ?? 0));
        this.startMode.set(s.drawer_start_mode ?? 'fixed');
        this.closeBy.set(s.day_close_by ?? 'anyone');
        this.blindClose.set(!!s.blind_close);
        this.load(this.today());
      },
      error: () => {
        this.today.set(todayIn(undefined));
        this.load(this.today());
      },
    });
  }

  showView(view: View) {
    this.view.set(view);
    if (view === 'history') this.loadHistory();
    // Settings or the close may have changed (here or at another register)
    if (view === 'day' && this.day()) this.load(this.day());
  }

  load(day: string) {
    this.day.set(day);
    this.loading.set(true);
    this.editing.set(false);
    this.eod.getDay(day).subscribe({
      next: (r) => {
        this.loading.set(false);
        this.setReport(r);
      },
      error: (err) => {
        this.loading.set(false);
        this.report.set(null);
        this.error.set(apiError(err, 'Could not load the day.'));
      },
    });
  }

  setReport(r: DayReport | BlindDayReport) {
    this.report.set(r);
    this.startingCash.set(r.drawer.starting_cash);
    this.cashOut.set(r.close && 'cash_out' in r.close ? r.close.cash_out : null);
    this.deposit.set(r.close ? r.close.deposit || null : null);
    this.note.set(r.close?.note ?? '');
    this.counted.set(r.close ? r.close.counted_cash : null);
    this.counts.set({});
    this.counting.set(false);
  }

  onDayChange(value: string) {
    if (value) this.load(value);
  }

  shiftDay(days: number) {
    const d = new Date(`${this.day()}T12:00:00Z`);
    d.setUTCDate(d.getUTCDate() + days);
    const next = d.toISOString().slice(0, 10);
    if (next <= this.today()) this.load(next);
  }

  num(value: string): number | null {
    return value === '' ? null : Number(value);
  }

  // ---------- counting ----------

  setCount(denomination: number, value: string) {
    const n = Math.max(0, Math.floor(Number(value) || 0));
    this.counts.update((c) => ({ ...c, [denomination]: n }));
    this.counted.set(this.countTotalCents() / 100);
  }

  denominationLabel(d: number) {
    return d >= 1 ? `$${d}` : `${Math.round(d * 100)}¢`;
  }

  // ---------- closing ----------

  closeDay() {
    const r = this.report();
    if (!r) return;
    if (this.counted() === null) {
      this.error.set('Count the cash in the drawer and enter the total.');
      return;
    }
    if (this.leftCents() !== null && this.leftCents()! < 0) {
      this.error.set('The deposit can\'t be more than the cash counted.');
      return;
    }
    if (toCents(this.cashOut()) > 0 && !this.note().trim()) {
      this.error.set('Say what the cash paid out was for.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    this.eod
      .closeDay({
        day: r.day,
        counted_cash: Number(this.counted()),
        opening_cash: Number(this.startingCash() ?? 0),
        cash_out: Number(this.cashOut() ?? 0),
        deposit: Number(this.deposit() ?? 0),
        note: this.note().trim() || null,
      })
      .subscribe({
        next: (updated) => {
          this.saving.set(false);
          const wasClosed = !!r.close;
          this.setReport(updated);
          this.editing.set(false);
          const done = `${wasClosed ? 'Updated' : 'Closed'} ${this.dayLabel(updated.day)}.`;
          if (updated.blind) {
            this.notice.set(`${done} Counted ${money(updated.close?.counted_cash)}.`);
          } else {
            const os = updated.close!.over_short;
            this.notice.set(
              `${done} ` + (os === 0 ? 'The drawer is right on.' : os > 0 ? `The drawer is ${money(os)} over.` : `The drawer is ${money(-os)} short.`)
            );
          }
        },
        error: (err) => {
          this.saving.set(false);
          this.error.set(apiError(err, 'Could not close the day.'));
        },
      });
  }

  print() {
    this.printService.printEndOfDay(this.day());
  }

  dayLabel(day: string) {
    if (day === this.today()) return 'today';
    const d = new Date(`${day}T12:00:00Z`);
    return d.toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  }

  // ---------- history (admins) ----------

  loadHistory() {
    this.historyLoading.set(true);
    this.eod.getHistory().subscribe({
      next: (rows) => {
        this.history.set(rows);
        this.historyLoading.set(false);
      },
      error: (err) => {
        this.historyLoading.set(false);
        this.error.set(apiError(err, 'Could not load the history.'));
      },
    });
  }

  historyTotals = computed(() => {
    const rows = this.history();
    return {
      overShort: rows.reduce((s, r) => s + toCents(r.over_short), 0) / 100,
      store: rows.reduce((s, r) => s + toCents(r.store_money), 0) / 100,
      commission: rows.reduce((s, r) => s + toCents(r.commission_expected), 0) / 100,
    };
  });

  openDay(day: string) {
    this.view.set('day');
    this.load(day);
  }

  saveSetup() {
    const value = Number(this.startingDefault() ?? 0);
    if (!Number.isFinite(value) || value < 0) {
      this.error.set('Enter a starting cash amount of 0 or more.');
      return;
    }
    this.savingSetup.set(true);
    this.settingsService
      .update({ drawer_starting_cash: value, drawer_start_mode: this.startMode(), day_close_by: this.closeBy(), blind_close: this.blindClose() })
      .subscribe({
        next: () => {
          this.savingSetup.set(false);
          this.notice.set('Saved how your store closes the day.');
        },
        error: (err) => {
          this.savingSetup.set(false);
          this.error.set(apiError(err, 'Could not save.'));
        },
      });
  }
}
