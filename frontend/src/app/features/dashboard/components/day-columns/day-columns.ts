import { Component, ElementRef, computed, inject, input, signal, ChangeDetectionStrategy } from '@angular/core';

export interface DayColumn {
  day: string; // 'YYYY-MM-DD'
  value: number;
  /** Second line in the tooltip, e.g. "8 sales" */
  detail?: string;
}

const HEIGHT = 220;
const PAD = { top: 12, right: 8, bottom: 32, left: 56 };
const MAX_BAR = 24;

/** 0, a round step, ... up to just above the largest value (at most 4 lines) */
const niceTicks = (max: number): number[] => {
  if (max <= 0) return [0, 1];
  const rough = max / 3;
  const pow = Math.pow(10, Math.floor(Math.log10(rough)));
  const step = [1, 2, 2.5, 5, 10].map((m) => m * pow).find((s) => s >= rough) ?? 10 * pow;
  const ticks: number[] = [];
  for (let t = 0; t < max + step; t += step) ticks.push(Math.round(t * 100) / 100);
  return ticks;
};

const dayLabel = (day: string, opts: Intl.DateTimeFormatOptions) => {
  const [y, m, d] = day.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en-US', opts);
};

// One column per day, single series in the store's primary color. Hover (or tap) a day for its
// numbers; "Show as table" gives the same data as text for screen readers and anyone who prefers it.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-day-columns',
  template: `
    <div class="relative" (mouseleave)="hover.set(null)">
      <svg [attr.width]="width()" [attr.height]="height" class="block select-none" role="img" [attr.aria-label]="summary()"
           (mousemove)="track($event)" (click)="track($event)">
        @for (t of ticks(); track t) {
          <line [attr.x1]="pad.left" [attr.x2]="width() - pad.right" [attr.y1]="y(t)" [attr.y2]="y(t)" class="stroke-line" stroke-width="1" />
          <text [attr.x]="pad.left - 8" [attr.y]="y(t)" dy="0.32em" text-anchor="end" class="fill-muted text-[12px] money">{{ format()(t) }}</text>
        }
        @for (c of bars(); track c.day) {
          @if (hover() === $index) {
            <rect [attr.x]="c.slotX" [attr.y]="pad.top" [attr.width]="c.slotW" [attr.height]="plotH" rx="6" class="fill-surface-2" />
          }
          @if (c.h > 0) {
            <path [attr.d]="c.path" class="fill-primary" [attr.opacity]="hover() === null || hover() === $index ? 1 : 0.55" />
          }
          @if (c.showLabel) {
            <text [attr.x]="c.cx" [attr.y]="height - 10" text-anchor="middle"
                  [attr.class]="c.isLast ? 'fill-ink text-[12px] font-bold' : 'fill-muted text-[12px]'">{{ c.label }}</text>
          }
        }
      </svg>
      @if (hovered(); as h) {
        <div class="pointer-events-none absolute z-10 rounded-[10px] bg-surface px-3 py-2 text-sm shadow-[var(--shadow-float)] ring-1 ring-line"
             [style.left.px]="h.left" [style.top.px]="0">
          <div class="font-bold text-ink">{{ h.title }}</div>
          <div class="money text-ink-2">{{ format()(h.value) }}</div>
          @if (h.detail) { <div class="text-muted">{{ h.detail }}</div> }
        </div>
      }
    </div>
  `,
  host: { class: 'block w-full' },
})
export class DayColumns {
  data = input.required<DayColumn[]>();
  format = input<(v: number) => string>((v) => String(v));
  label = input('Daily totals');

  private el = inject(ElementRef<HTMLElement>);
  width = signal(600);
  hover = signal<number | null>(null);
  height = HEIGHT;
  pad = PAD;
  plotH = HEIGHT - PAD.top - PAD.bottom;

  private resize = new ResizeObserver(([e]) => this.width.set(Math.max(240, Math.floor(e.contentRect.width))));
  ngOnInit() { this.resize.observe(this.el.nativeElement); }
  ngOnDestroy() { this.resize.disconnect(); }

  ticks = computed(() => niceTicks(Math.max(0, ...this.data().map((d) => d.value))));
  private top = computed(() => this.ticks()[this.ticks().length - 1] || 1);

  y(v: number) {
    return PAD.top + this.plotH - (Math.max(0, v) / this.top()) * this.plotH;
  }

  private slot = computed(() => (this.width() - PAD.left - PAD.right) / Math.max(1, this.data().length));

  bars = computed(() => {
    const data = this.data();
    const slot = this.slot();
    const barW = Math.min(MAX_BAR, Math.max(4, slot - 6));
    // Phone width: label every other day, ending on today
    const every = slot < 34 ? 2 : 1;
    const base = PAD.top + this.plotH;
    return data.map((d, i) => {
      const slotX = PAD.left + i * slot;
      const cx = slotX + slot / 2;
      const x = cx - barW / 2;
      const h = base - this.y(d.value);
      const r = Math.min(4, h, barW / 2);
      // rounded at the data end, square at the baseline
      const path = h > 0
        ? `M${x},${base} V${base - h + r} Q${x},${base - h} ${x + r},${base - h} H${x + barW - r} Q${x + barW},${base - h} ${x + barW},${base - h + r} V${base} Z`
        : '';
      return {
        day: d.day, slotX: slotX + 1, slotW: slot - 2, cx, h, path,
        label: dayLabel(d.day, slot < 44 ? { day: 'numeric' } : { month: 'short', day: 'numeric' }),
        showLabel: (data.length - 1 - i) % every === 0,
        isLast: i === data.length - 1,
      };
    });
  });

  hovered = computed(() => {
    const i = this.hover();
    if (i === null) return null;
    const d = this.data()[i];
    if (!d) return null;
    const cx = PAD.left + (i + 0.5) * this.slot();
    const tipW = 170;
    const left = Math.min(Math.max(0, cx + 12), this.width() - tipW);
    return {
      left: cx + 12 + tipW > this.width() ? Math.max(0, cx - tipW - 12) : left,
      title: dayLabel(d.day, { weekday: 'long', month: 'short', day: 'numeric' }),
      value: d.value,
      detail: d.detail,
    };
  });

  summary = computed(() => {
    const d = this.data();
    if (!d.length) return this.label();
    const best = d.reduce((a, b) => (b.value > a.value ? b : a));
    return `${this.label()}, last ${d.length} days. Highest: ${dayLabel(best.day, { month: 'short', day: 'numeric' })}, ${this.format()(best.value)}.`;
  });

  track(e: MouseEvent) {
    const svg = e.currentTarget as SVGElement;
    const x = e.clientX - svg.getBoundingClientRect().left - PAD.left;
    const i = Math.floor(x / this.slot());
    this.hover.set(i >= 0 && i < this.data().length ? i : null);
  }
}
