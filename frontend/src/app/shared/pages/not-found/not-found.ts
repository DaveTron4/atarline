import { Component, ChangeDetectionStrategy } from '@angular/core';
import { RouterLink } from '@angular/router';

// Any address the app doesn't know
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-not-found',
  imports: [RouterLink],
  template: `
    <main class="flex min-h-screen items-center justify-center bg-canvas p-6">
      <div class="panel max-w-md text-center">
        <h1 class="page-title">This page doesn't exist</h1>
        <p class="mt-2 text-muted">The link may be old or mistyped.</p>
        <a routerLink="/" class="btn-primary-action mt-5">Go to the home screen</a>
      </div>
    </main>
  `,
})
export class NotFoundPage {}
