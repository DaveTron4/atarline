import { Component, Output, EventEmitter, inject, ChangeDetectionStrategy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormArray, FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { LucideDynamicIcon, provideLucideIcons, LucideX } from '@lucide/angular';
import { forkJoin, of } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';

// Services
import { ClientService } from '../../../../core/services/client';
import { SubscriptionService } from '../../../../core/services/subscription';
import { BillPaymentService } from '../../../../core/services/bill-payment';
import { Carrier } from '../../../../shared/models/billPayment.interface';

// Client Interface
import { Client } from '../../../../shared/models/client.interface';
import { Subscription } from '../../../../shared/models/subscription.interface';


@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-client-form-modal',
  imports: [CommonModule, ReactiveFormsModule, LucideDynamicIcon],
  templateUrl: './client-form-modal.html',
  styleUrl: './client-form-modal.css',
  providers: [
    provideLucideIcons(LucideX)
  ]
})
export class ClientFormModal {
  @Output() close = new EventEmitter<void>();

  clientForm: FormGroup;
  private clientService = inject(ClientService);
  private subscriptionService = inject(SubscriptionService);
  private billPaymentService = inject(BillPaymentService);

  /** The store's carriers (set up by an admin under Bill pay → Setup) */
  carriers: Carrier[] = [];

  constructor() {
    this.billPaymentService.getCarriers().subscribe({ next: (c) => (this.carriers = c), error: () => (this.carriers = []) });

    this.clientForm = new FormGroup({
      fullName: new FormControl('', Validators.required),
      phone: new FormControl(''),
      email: new FormControl(''),
      emailOptIn: new FormControl(false),
      zipCode: new FormControl(''),
      notes: new FormControl(''),
      subscriptions: new FormArray([]),
      status: new FormControl('Active'),
    });

    this.addSubscription();
  }

  get subscriptionsArray() {
    return this.clientForm.get('subscriptions') as FormArray;
  }

  get subscriptionControls() {
    return this.subscriptionsArray.controls;
  }

  addSubscription() {
    const subscriptionGroup = new FormGroup({
      carrier_id: new FormControl<number | null>(null),
      account_number: new FormControl(''),
      plan_amount: new FormControl(''),
      payment_due_day: new FormControl(''),
    });

    this.subscriptionsArray.push(subscriptionGroup);
  }

  removeSubscription(index: number) {
    this.subscriptionsArray.removeAt(index);
  }

  // ==========================================================
  // SUBMIT NEW CLIENT
  // ==========================================================
  onSubmit() {
    // Validate that at least fullName is filled
    if (!this.clientForm.get('fullName')?.value?.trim()) {
      alert('Please enter customer full name.');
      return;
    }

    const formValue = this.clientForm.value;
    if (formValue.emailOptIn && !formValue.email?.trim()) {
      alert('Add the customer\'s email so reminders can be sent.');
      return;
    }
    const newClient: Client = {
      full_name: formValue.fullName,
      phone_number: formValue.phone,
      email: formValue.email,
      email_opt_in: !!formValue.emailOptIn,
      zip_code: formValue.zipCode,
      notes: formValue.notes,
      status: formValue.status,
      last_visit: new Date().toISOString(),
    };

    // Only accounts with a carrier chosen are saved
    const subscriptions = this.subscriptionsArray.value
      .map((subscription: any) => ({
        carrier_id: subscription.carrier_id ? Number(subscription.carrier_id) : null,
        account_number: subscription.account_number?.trim() || (formValue.phone?.trim() || null),
        plan_amount: Number(subscription.plan_amount) || 0,
        payment_due_day: subscription.payment_due_day ? Number(subscription.payment_due_day) : null,
      }))
      .filter((subscription: any) => subscription.carrier_id);

    // Create client first
    this.clientService.createClient(newClient).pipe(
      switchMap((createdClient) => {
        console.log('Client created with ID:', createdClient.id);
        
        // If there are subscriptions to add, create them
        if (subscriptions.length > 0) {
          const requests = subscriptions.map((subscription: any) => {
            console.log('Creating subscription:', { ...subscription, client_id: createdClient.id });
            return this.subscriptionService.createSubscription({
              ...subscription,
              client_id: createdClient.id,
            }).pipe(
              // Use catchError to handle individual subscription failures
              switchMap(
                (subResponse) => {
                  console.log('Subscription created:', subResponse);
                  return of(subResponse);
                }
              )
            );
          });
          return forkJoin(requests).pipe(
            map(() => createdClient),
            switchMap(() => of(createdClient))
          );
        }

        // No subscriptions to add
        return of(createdClient);
      })
    ).subscribe({
      next: (response) => {
        console.log('Client and subscriptions created successfully:', response);
        const subText = subscriptions.length > 0 ? ` with ${subscriptions.length} carrier account(s)` : '';
        alert(`Client created successfully${subText}!`);
        this.close.emit();
      },
      error: (error) => {
        console.error('Error during client/subscription creation:', error);
        console.error('Full error details:', JSON.stringify(error));
        
        // Show user-friendly error message
        let errorMessage = 'Failed to create client or subscriptions.';
        if (error.error?.error) {
          errorMessage += ` Server: ${error.error.error}`;
        }
        alert(errorMessage);
      }
    });
  }
}
