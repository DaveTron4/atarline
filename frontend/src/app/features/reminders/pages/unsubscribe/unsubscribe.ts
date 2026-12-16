import { Component, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute } from '@angular/router';
import { ReminderService } from '../../../../core/services/reminder';

// Public page a customer reaches from "Stop these emails" in a reminder. Opening the link changes nothing
// (email apps open links to scan them); the customer presses the button to stop the emails.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-unsubscribe',
  template: `
    <main class="flex min-h-screen items-center justify-center bg-gray-50 p-6">
      <div class="w-full max-w-md rounded-lg border border-gray-200 bg-white p-6 text-center shadow-sm">
        @switch (state()) {
          @case ('loading') { <p class="text-gray-500">Loading…</p> }
          @case ('invalid') {
            <h1 class="text-lg font-semibold text-gray-900">This link isn't valid</h1>
            <p class="mt-2 text-sm text-gray-600">It may have been copied incompletely. To stop reminders, reply to the email or call the store.</p>
          }
          @case ('subscribed') {
            <h1 class="text-lg font-semibold text-gray-900">Stop reminder emails from {{ storeName() }}?</h1>
            <p class="mt-2 text-sm text-gray-600">You won't get emails about bills due or repairs ready from {{ storeName() }} anymore.</p>
            <button type="button" class="btn-primary-action mt-5 w-full" [disabled]="saving()" (click)="confirm()">
              {{ saving() ? 'Saving…' : 'Stop the emails' }}
            </button>
          }
          @case ('done') {
            <h1 class="text-lg font-semibold text-gray-900">Done</h1>
            <p class="mt-2 text-sm text-gray-600">
              You won't get reminder emails from {{ storeName() }} anymore. Changed your mind? Just ask the store next time you're in.
            </p>
          }
        }
        @if (error()) { <p class="mt-3 text-sm text-red-600">{{ error() }}</p> }
      </div>
    </main>
  `,
})
export class Unsubscribe {
  private route = inject(ActivatedRoute);
  private reminders = inject(ReminderService);

  state = signal<'loading' | 'invalid' | 'subscribed' | 'done'>('loading');
  storeName = signal('');
  saving = signal(false);
  error = signal<string | null>(null);
  private token = '';

  ngOnInit() {
    this.token = this.route.snapshot.queryParamMap.get('token') ?? '';
    if (!this.token) {
      this.state.set('invalid');
      return;
    }
    this.reminders.unsubscribeStatus(this.token).subscribe({
      next: (r) => {
        this.storeName.set(r.store_name);
        this.state.set(r.subscribed ? 'subscribed' : 'done');
      },
      error: () => this.state.set('invalid'),
    });
  }

  confirm() {
    this.saving.set(true);
    this.error.set(null);
    this.reminders.unsubscribe(this.token).subscribe({
      next: () => {
        this.saving.set(false);
        this.state.set('done');
      },
      error: () => {
        this.saving.set(false);
        this.error.set('That didn\'t work. Please try again, or reply to the email.');
      },
    });
  }
}
