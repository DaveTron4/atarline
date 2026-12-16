import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ThemeService } from './core/services/theme';
import { BrandingService } from './core/services/branding';
import { RouterOutlet } from '@angular/router';


@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-root',
  imports: [RouterOutlet],
  templateUrl: './app.html',
})
export class App {
  protected readonly title = signal('frontend');
  // Created at startup so light/dark mode and the store's colors apply before the first screen
  private theme = inject(ThemeService);
  private branding = inject(BrandingService);
}
