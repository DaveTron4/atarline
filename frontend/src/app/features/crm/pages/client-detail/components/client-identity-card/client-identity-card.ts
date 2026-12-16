import { Component, Input, inject, OnChanges, SimpleChanges, ChangeDetectorRef, computed, signal, ChangeDetectionStrategy } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { CommonModule } from '@angular/common';

// Icons
import { LucideDynamicIcon, provideLucideIcons, LucideUser, LucideMail, LucidePhone, LucideCalendar, LucideWrench, LucideShoppingCart, LucidePencil } from '@lucide/angular';

// Components
import { ClientTabs } from '../client-tabs/client-tabs';

// Interfaces & Services
import { Client } from '../../../../../../shared/models/client.interface';
import { ClientSummary } from '../../../../../../shared/models/clientSummary.interface';
import { ClientService } from '../../../../../../core/services/client';
import { ReminderService } from '../../../../../../core/services/reminder';
import { REMINDER_LABELS, SentReminder } from '../../../../../../shared/models/reminder.interface';
import { RepairTicketDetail } from '../../../../../../shared/models/repair.interface';
import { PlanService } from '../../../../../../core/services/plan';
import { StoreSettingsService } from '../../../../../../core/services/store-settings';
import { RepairFormModal } from '../../../../../../shared/components/repair-form-modal/repair-form-modal';
import { ClientEditModal } from '../../../../components/client-edit-modal/client-edit-modal';
import { money, phone } from '../../../../../../shared/utils/format';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-client-identity-card',
  imports: [CommonModule, RouterLink, ClientTabs, LucideDynamicIcon, ClientEditModal, RepairFormModal],
  templateUrl: './client-identity-card.html',
  providers: [
    provideLucideIcons(LucideUser, LucideMail, LucidePhone, LucideCalendar, LucideWrench, LucideShoppingCart, LucidePencil)
  ]
})
export class ClientIdentityCard implements OnChanges {
  @Input() client: Client | null = null;

  private clientService = inject(ClientService);
  private reminderService = inject(ReminderService);
  private cdr = inject(ChangeDetectorRef);
  private router = inject(Router);
  private plan = inject(PlanService);
  private settings = inject(StoreSettingsService);

  money = money;
  phone = phone;
  canRepairs = computed(() => this.plan.canAccess('repairs') && (this.settings.settings()?.enabled_modules?.repairs ?? true));
  showEdit = signal(false);
  showRepair = signal(false);

  /** "JD" for John Doe */
  initials() {
    const words = (this.client?.full_name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
  }

  onEdited(updated: Client) {
    this.client = { ...this.client!, ...updated };
    this.showEdit.set(false);
    this.cdr.detectChanges();
  }

  /** A new repair opens its ticket, ready to print the slip */
  onRepairCreated(ticket: RepairTicketDetail) {
    this.showRepair.set(false);
    this.router.navigate(['/repairs', ticket.id]);
  }

  summary: ClientSummary | null = null;
  loading = false;

  // Reminders
  labels = REMINDER_LABELS;
  reminders: SentReminder[] = [];
  newEmail = '';
  savingConsent = false;
  consentError: string | null = null;

  ngOnChanges(changes: SimpleChanges) {
    if (changes['client'] && this.client?.id) {
      this.loadClientSummary();
      this.loadReminders();
    }
  }

  private loadReminders() {
    if (!this.client?.id) return;
    this.reminderService.list({ client_id: this.client.id }).subscribe({
      next: (rows) => {
        this.reminders = rows.slice(0, 5);
        this.cdr.detectChanges();
      },
      error: () => (this.reminders = []),
    });
  }

  /** Staff record whether the customer wants email reminders (asking for an email if there's none) */
  setConsent(on: boolean) {
    if (!this.client?.id) return;
    const email = this.newEmail.trim();
    if (on && !this.client.email && !email) {
      this.consentError = 'Enter the customer\'s email first.';
      return;
    }
    this.savingConsent = true;
    this.consentError = null;
    this.clientService
      .updateConsent(this.client.id, { email_opt_in: on, ...(on && !this.client.email ? { email } : {}) })
      .subscribe({
        next: (updated) => {
          this.client = { ...this.client!, ...updated };
          this.savingConsent = false;
          this.newEmail = '';
          this.cdr.detectChanges();
        },
        error: (err) => {
          this.savingConsent = false;
          this.consentError = err?.error?.error ?? 'Could not save.';
          this.cdr.detectChanges();
        },
      });
  }

  private loadClientSummary() {
    if (!this.client?.id) return;
    
    this.loading = true;
    this.clientService.getClientSummary(this.client.id).subscribe({
      next: (summary) => {
        this.summary = summary;
        this.loading = false;
        this.cdr.detectChanges(); // Force Angular to update the view
      },
      error: (error) => {
        console.error('Error loading client summary:', error);
        this.loading = false;
        this.cdr.detectChanges(); // Force update even on error
      }
    });
  }
}
