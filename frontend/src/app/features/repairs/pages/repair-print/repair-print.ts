import { Component, DestroyRef, ElementRef, afterNextRender, computed, inject, signal, Injector, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute } from '@angular/router';
import { forkJoin } from 'rxjs';
import { RepairService } from '../../../../core/services/repair';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { RepairTicketDetail } from '../../../../shared/models/repair.interface';
import { StoreSettings } from '../../../../shared/models/storeSettings.interface';
import { apiError, money } from '../../../../shared/utils/format';

// Printable claim slip (customer keeps it) and device tag (goes with the phone), sized to the
// store's receipt paper. Opened in a hidden iframe by PrintService with ?autoprint=1, or directly to preview.
// The passcode is never printed: it stays in the app.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-repair-print',
  imports: [DatePipe],
  templateUrl: './repair-print.html',
  styleUrl: '../../../../shared/styles/receipt.css',
})
export class RepairPrint {
  private route = inject(ActivatedRoute);
  private repairService = inject(RepairService);
  private settingsService = inject(StoreSettingsService);
  private injector = inject(Injector);
  private host = inject(ElementRef<HTMLElement>);
  private destroyRef = inject(DestroyRef);

  ticket = signal<RepairTicketDetail | null>(null);
  settings = signal<StoreSettings | null>(null);
  error = signal<string | null>(null);
  autoprint = this.route.snapshot.queryParamMap.get('autoprint') === '1';

  money = money;

  paperWidth = computed(() => this.settings()?.receipt_paper_width_mm ?? 80);

  storeAddress = computed(() => {
    const s = this.settings()?.store;
    if (!s) return '';
    const cityLine = [s.address_city, [s.address_state, s.address_zip].filter(Boolean).join(' ')].filter(Boolean).join(', ');
    return [s.address_line1, cityLine].filter(Boolean).join(' · ');
  });

  deviceName = computed(() => {
    const t = this.ticket();
    if (!t) return '';
    const name = [t.manufacturer, t.model].filter(Boolean).join(' ') || t.device_label || 'Device';
    return t.device_color ? `${name} (${t.device_color})` : name;
  });

  ngOnInit() {
    const id = Number(this.route.snapshot.paramMap.get('id'));
    forkJoin({ ticket: this.repairService.getRepair(id), settings: this.settingsService.load() }).subscribe({
      next: ({ ticket, settings }) => {
        this.ticket.set(ticket);
        this.settings.set(settings);
        this.applyPageSize(settings.receipt_paper_width_mm);
        if (this.autoprint) {
          // Print once the slip has been drawn
          afterNextRender(() => window.print(), { injector: this.injector });
        }
      },
      error: (err) => this.error.set(apiError(err, 'Could not load this repair ticket.')),
    });
  }

  print() {
    window.print();
  }

  // @page can't use Angular bindings, so the paper size is set with a <style> tag
  private applyPageSize(widthMm: number) {
    const style = document.createElement('style');
    style.textContent = `@page { size: ${widthMm}mm auto; margin: 0; }`;
    document.head.appendChild(style);
    this.destroyRef.onDestroy(() => style.parentNode?.removeChild(style));
  }
}
