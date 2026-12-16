import { Component, EventEmitter, Input, OnInit, Output, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ClientService } from '../../../../core/services/client';
import { Client } from '../../../../shared/models/client.interface';
import { apiError } from '../../../../shared/utils/format';

// Change a customer's name, phone, email, ZIP and notes (admins; the server only lets admins edit customers).
// Email reminder consent is changed on the customer card, where staff record that the customer agreed.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-client-edit-modal',
  template: `
    <div class="modal-overlay" (click)="close.emit()">
      <div class="modal-box max-w-xl" role="dialog" aria-modal="true" aria-labelledby="edit-client-title" (click)="$event.stopPropagation()">
        <h2 id="edit-client-title" class="mb-4 text-xl font-bold text-ink">Edit customer</h2>
        @if (error()) { <div class="alert-error mb-4" role="alert">{{ error() }}</div> }
        <form class="grid gap-4 sm:grid-cols-2" (submit)="$event.preventDefault(); save()">
          <label class="field sm:col-span-2">Name
            <input type="text" [value]="name()" (input)="name.set($any($event.target).value)" required autocomplete="off" />
          </label>
          <label class="field">Phone
            <input type="tel" [value]="phone()" (input)="phone.set($any($event.target).value)" autocomplete="off" />
          </label>
          <label class="field">Email
            <input type="email" [value]="email()" (input)="email.set($any($event.target).value)" autocomplete="off" />
          </label>
          <label class="field">ZIP
            <input type="text" inputmode="numeric" [value]="zip()" (input)="zip.set($any($event.target).value)" maxlength="10" />
          </label>
          <label class="field sm:col-span-2">Notes
            <textarea rows="3" [value]="notes()" (input)="notes.set($any($event.target).value)"></textarea>
          </label>
          <div class="flex justify-end gap-2 sm:col-span-2">
            <button type="button" class="btn-outline" (click)="close.emit()">Cancel</button>
            <button type="submit" class="btn-primary-action" [disabled]="saving()">{{ saving() ? 'Saving…' : 'Save changes' }}</button>
          </div>
        </form>
      </div>
    </div>
  `,
  host: { '(document:keydown.escape)': 'close.emit()' },
})
export class ClientEditModal implements OnInit {
  @Input({ required: true }) client!: Client;
  @Output() close = new EventEmitter<void>();
  @Output() saved = new EventEmitter<Client>();

  private clients = inject(ClientService);

  name = signal('');
  phone = signal('');
  email = signal('');
  zip = signal('');
  notes = signal('');
  saving = signal(false);
  error = signal<string | null>(null);

  ngOnInit() {
    this.name.set(this.client.full_name ?? '');
    this.phone.set(this.client.phone_number ?? '');
    this.email.set(this.client.email ?? '');
    this.zip.set(this.client.zip_code ?? '');
    this.notes.set(this.client.notes ?? '');
  }

  save() {
    if (!this.name().trim()) {
      this.error.set('Enter the customer\'s name.');
      return;
    }
    this.saving.set(true);
    this.error.set(null);
    const c = this.client;
    this.clients
      .updateClient(c.id!, {
        ...c,
        full_name: this.name().trim(),
        phone_number: this.phone().trim(),
        email: this.email().trim(),
        zip_code: this.zip().trim(),
        notes: this.notes(),
      })
      .subscribe({
        next: (updated) => {
          this.saving.set(false);
          this.saved.emit(updated as Client);
        },
        error: (err) => {
          this.saving.set(false);
          this.error.set(apiError(err, 'Could not save the customer.'));
        },
      });
  }
}
