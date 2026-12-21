import { Component, ElementRef, HostListener, inject, signal, viewChild, ChangeDetectionStrategy, AfterViewInit } from '@angular/core';
import { CostsService } from '../../../core/services/costs';
import { apiError } from '../../utils/format';

/** What was typed in a PIN box, digits only */
export const onlyDigits = (event: Event): string => (event.target as HTMLInputElement).value.replace(/\D/g, '');

// "Type your cost PIN": shows costs, commissions and profit for 15 minutes. Opened from the lock in the top bar
// or from any hidden cost ("••••").
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-cost-pin-dialog',
  template: `
    <div class="fixed inset-0 z-[60] flex items-start justify-center overflow-y-auto bg-black/50 p-4 pt-[15vh]" (click)="close()">
      <form role="dialog" aria-modal="true" aria-labelledby="cost-pin-title" class="w-full max-w-sm rounded-lg bg-white p-6 shadow-xl"
        (click)="$event.stopPropagation()" (submit)="$event.preventDefault(); submit()">
        <h2 id="cost-pin-title" class="text-lg font-semibold text-gray-900">Show costs</h2>
        <p class="mt-1 text-sm text-gray-600">Type your cost PIN to see costs, commissions and profit for 15 minutes.</p>
        <label class="field mt-4">Cost PIN
          <input #pinInput type="password" inputmode="numeric" autocomplete="off" maxlength="8" class="text-center font-mono text-xl tracking-[0.4em]"
            [value]="pin()" (input)="pin.set(digits($event))" />
        </label>
        @if (error()) {
          <p class="mt-3 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700" role="alert">{{ error() }}</p>
        }
        <div class="mt-5 flex justify-end gap-2">
          <button type="button" class="btn-outline" (click)="close()">Cancel</button>
          <button type="submit" class="btn-primary-action" [disabled]="busy()">{{ busy() ? 'Checking…' : 'Show costs' }}</button>
        </div>
      </form>
    </div>
  `,
})
export class CostPinDialog implements AfterViewInit {
  private costs = inject(CostsService);
  private input = viewChild<ElementRef<HTMLInputElement>>('pinInput');
  pin = signal('');
  digits = onlyDigits;
  error = signal<string | null>(null);
  busy = signal(false);

  ngAfterViewInit() {
    this.input()?.nativeElement.focus();
  }

  @HostListener('document:keydown.escape')
  close() {
    this.costs.dialogOpen.set(false);
  }

  /** Empty the box for another try (also in the page: the typed digits may never have been drawn by Angular) */
  private clearInput() {
    this.pin.set('');
    const el = this.input()?.nativeElement;
    if (el) {
      el.value = '';
      el.focus();
    }
  }

  submit() {
    // Read the box itself: Enter right after the last digit can come before the screen catches up
    const el = this.input()?.nativeElement;
    if (el) this.pin.set(el.value.replace(/\D/g, ''));
    if (this.busy()) return;
    if (this.pin().length < 4) {
      this.error.set('The PIN is 4 to 8 digits.');
      return;
    }
    this.busy.set(true);
    this.error.set(null);
    this.costs.unlockWith(this.pin()).subscribe({
      next: (err) => {
        this.busy.set(false);
        if (err) {
          this.error.set(err);
          this.clearInput();
        } else {
          this.close();
        }
      },
      error: (e) => {
        this.busy.set(false);
        this.clearInput();
        this.error.set(apiError(e, 'Could not check the PIN.'));
      },
    });
  }
}
