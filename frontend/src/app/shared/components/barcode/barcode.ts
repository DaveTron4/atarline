import { Component, ElementRef, effect, input, viewChild, ChangeDetectionStrategy } from '@angular/core';
import JsBarcode from 'jsbarcode';
import { barcodeKind, canPrintBarcode } from '../../utils/barcode';

// A scannable barcode as SVG (bars only; the page prints the digits itself so they stay sharp at any size).
// It stretches to its box: give the host a width and height. Bars are always black on white, in dark mode too,
// because scanners need that contrast.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-barcode',
  template: `<svg #svg class="absolute inset-0 block h-full w-full" preserveAspectRatio="none" role="img" [attr.aria-label]="'Barcode ' + code()"></svg>`,
  host: { class: 'relative block overflow-hidden bg-white' },
})
export class Barcode {
  code = input.required<string>();
  /** Blank space either side, in bar widths; scanners need some */
  quiet = input(10);

  private svg = viewChild.required<ElementRef<SVGSVGElement>>('svg');

  constructor() {
    effect(() => {
      const el = this.svg().nativeElement;
      const code = this.code();
      while (el.firstChild) el.removeChild(el.firstChild);
      if (!canPrintBarcode(code)) return;
      const kind = barcodeKind(code);
      try {
        JsBarcode(el, kind === 'UPC' ? code.slice(0, 11) : kind === 'EAN13' ? code.slice(0, 12) : code, {
          format: kind,
          displayValue: false,
          width: 2,
          height: 100,
          margin: 0,
          marginLeft: this.quiet() * 2,
          marginRight: this.quiet() * 2,
          background: '#ffffff',
          lineColor: '#000000',
          flat: true,
        });
      } catch {
        // Not encodable: leave it blank; the digits below still show
      }
      // JsBarcode sets a fixed pixel size; let CSS size it instead
      const w = el.getAttribute('width');
      const h = el.getAttribute('height');
      if (w && h && !el.getAttribute('viewBox')) el.setAttribute('viewBox', `0 0 ${parseFloat(w)} ${parseFloat(h)}`);
      el.removeAttribute('width');
      el.removeAttribute('height');
      el.setAttribute('preserveAspectRatio', 'none');
    });
  }
}
