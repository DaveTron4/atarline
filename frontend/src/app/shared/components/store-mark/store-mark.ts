import { Component, Input, computed, signal, ChangeDetectionStrategy } from '@angular/core';

// The store's logo. Until stores can upload one, a placeholder: the store's initials on its primary color.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-store-mark',
  template: `
    <span
      class="inline-flex shrink-0 items-center justify-center rounded-[12px] bg-primary font-bold text-on-primary select-none"
      [style.width.px]="size" [style.height.px]="size" [style.font-size.px]="size * 0.38"
      role="img" [attr.aria-label]="label()">{{ initials() }}</span>
  `,
})
export class StoreMark {
  private nameValue = signal('');
  @Input() size = 44;
  @Input() set name(value: string | null | undefined) {
    this.nameValue.set(value ?? '');
  }

  initials = computed(() => {
    const words = this.nameValue().replace(/[^\p{L}\p{N} ]/gu, ' ').split(/\s+/).filter(Boolean);
    if (!words.length) return 'T';
    return (words.length === 1 ? words[0]!.slice(0, 2) : words[0]![0]! + words[1]![0]!).toUpperCase();
  });
  label = computed(() => `${this.nameValue() || 'Store'} logo`);
}
