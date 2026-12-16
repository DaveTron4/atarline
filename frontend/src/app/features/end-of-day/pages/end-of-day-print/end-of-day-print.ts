import { Component, DestroyRef, Injector, afterNextRender, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { EndOfDayService } from '../../../../core/services/end-of-day';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { DayReport } from '../../../../shared/models/endOfDay.interface';
import { StoreSettings } from '../../../../shared/models/storeSettings.interface';
import { apiError, money } from '../../../../shared/utils/format';

// The end-of-day report on the receipt printer, to keep with the day's paperwork.
// Opened in a hidden iframe by PrintService with ?autoprint=1, or directly to preview.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-end-of-day-print',
  imports: [DatePipe],
  templateUrl: './end-of-day-print.html',
  styleUrl: '../../../../shared/styles/receipt.css',
})
export class EndOfDayPrint {
  private route = inject(ActivatedRoute);
  private eod = inject(EndOfDayService);
  private settingsService = inject(StoreSettingsService);
  private injector = inject(Injector);
  private destroyRef = inject(DestroyRef);

  report = signal<DayReport | null>(null);
  settings = signal<StoreSettings | null>(null);
  error = signal<string | null>(null);
  autoprint = this.route.snapshot.queryParamMap.get('autoprint') === '1';
  printedAt = new Date();

  money = money;

  paperWidth = computed(() => this.settings()?.receipt_paper_width_mm ?? 80);
  dayLabel = computed(() => {
    const day = this.report()?.day;
    return day ? new Date(`${day}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }) : '';
  });

  ngOnInit() {
    const day = this.route.snapshot.paramMap.get('day') ?? undefined;
    forkJoin({ report: this.eod.getDay(day), settings: this.settingsService.load() }).subscribe({
      next: ({ report, settings }) => {
        // Staff at a store that closes blind don't get the day's totals
        if (report.blind) {
          this.error.set('The end-of-day report is for admins at this store.');
          return;
        }
        this.report.set(report);
        this.settings.set(settings);
        this.applyPageSize(settings.receipt_paper_width_mm);
        if (this.autoprint) afterNextRender(() => window.print(), { injector: this.injector });
      },
      error: (err) => this.error.set(apiError(err, 'Could not load the day.')),
    });
  }

  print() {
    window.print();
  }

  private applyPageSize(widthMm: number) {
    const style = document.createElement('style');
    style.textContent = `@page { size: ${widthMm}mm auto; margin: 0; }`;
    document.head.appendChild(style);
    this.destroyRef.onDestroy(() => style.parentNode?.removeChild(style));
  }
}
