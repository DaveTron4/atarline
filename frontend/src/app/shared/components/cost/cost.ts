import { Component, computed, inject, input, ChangeDetectionStrategy } from '@angular/core';
import { CostsService } from '../../../core/services/costs';
import { money } from '../../utils/format';

// A cost, commission or profit: the amount when costs are shown, "••••" (tap to type the PIN) while an
// admin's costs are locked. Only used where admins look; staff never get these amounts from the server.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-cost',
  template: `
    @if (costs.visible()) {
      {{ text() }}
    } @else if (costs.locked()) {
      <button type="button" class="rounded px-1 font-mono tracking-widest text-gray-500 hover:bg-gray-100 hover:text-gray-900"
        (click)="$event.stopPropagation(); costs.dialogOpen.set(true)" aria-label="Hidden. Type your cost PIN to show costs" title="Type your cost PIN to show">••••</button>
    }
  `,
})
export class Cost {
  costs = inject(CostsService);
  /** The amount (null or missing shows "—") */
  value = input<string | number | null | undefined>(null);
  /** Shown instead of the amount (e.g. "38%") */
  label = input<string | null>(null);
  text = computed(() => this.label() ?? (this.value() === null || this.value() === undefined ? '—' : money(this.value() as string)));
}
