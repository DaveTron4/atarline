import type { Permission } from '../../../../core/permissions/permissions';
import { untracked, effect, Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { FormControl, FormGroup, ReactiveFormsModule, Validators } from '@angular/forms';
import { Observable } from 'rxjs';
import { RepairService } from '../../../../core/services/repair';
import { ProductService } from '../../../../core/services/product';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import { PrintService } from '../../../../core/services/print';
import { ReminderService } from '../../../../core/services/reminder';
import { ClientService } from '../../../../core/services/client';
import { SentReminder } from '../../../../shared/models/reminder.interface';
import { AuthService } from '../../../../core/services/auth';
import { Product } from '../../../../shared/models/product.interface';
import {
  REPAIR_STATUS_LABELS,
  REPAIR_STATUS_STYLES,
  RepairEvent,
  RepairStatus,
  RepairTicketDetail,
  Technician,
} from '../../../../shared/models/repair.interface';
import { apiError, fromDateTimeLocal, isOverdue, money, toDateTimeLocal } from '../../../../shared/utils/format';

type StatusAction = { status: RepairStatus; label: string; primary?: boolean };

// One repair ticket: move it through the workflow, record parts and payments, hand it back to the customer.
import { CostsService } from '../../../../core/services/costs';
import { Cost } from '../../../../shared/components/cost/cost';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-repair-detail',
  imports: [Cost, DatePipe, RouterLink, ReactiveFormsModule],
  templateUrl: './repair-detail.html',
})
export class RepairDetail {
  costs = inject(CostsService);
  // Costs were unlocked or locked: load again, so the amounts appear or go
  private reloadOnCosts = effect(() => {
    if (this.costs.version()) untracked(() => this.reloadTicket());
  });
  private route = inject(ActivatedRoute);
  private repairService = inject(RepairService);
  private productService = inject(ProductService);
  private settingsService = inject(StoreSettingsService);
  private printService = inject(PrintService);
  private authService = inject(AuthService);
  private reminderService = inject(ReminderService);
  private clientService = inject(ClientService);

  readonly labels = REPAIR_STATUS_LABELS;
  readonly styles = REPAIR_STATUS_STYLES;
  money = money;
  Number = Number;

  ticket = signal<RepairTicketDetail | null>(null);
  /** Repair-ready emails for this ticket, newest first */
  readyEmails = signal<SentReminder[]>([]);
  readyEmailsOn = computed(() => {
    const s = this.settingsService.settings();
    return !!s?.reminders_enabled && !!s?.reminder_repair_ready;
  });
  loading = signal(true);
  busy = signal(false);
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  technicians = signal<Technician[]>([]);
  products = signal<Product[]>([]);
  paymentMethods = computed(() => this.settingsService.settings()?.payment_methods ?? ['Cash', 'Card']);
  can = (permission: Permission) => this.authService.can(permission);

  showPasscode = signal(false);
  editing = signal(false);
  panel = signal<'none' | 'payment' | 'pickup' | 'refund'>('none');
  partSearch = signal('');

  balance = computed(() => Number(this.ticket()?.balance ?? 0));
  isClosed = computed(() => ['Picked Up', 'Cancelled'].includes(this.ticket()?.status ?? ''));
  overdue = computed(() => {
    const t = this.ticket();
    return !!t && isOverdue(t.promised_at, t.status);
  });
  profit = computed(() => {
    const t = this.ticket();
    return t ? Number(t.charge_amount) - Number(t.parts_cost) : 0;
  });

  /** The workflow buttons offered for the ticket's current status */
  statusActions = computed<StatusAction[]>(() => {
    switch (this.ticket()?.status) {
      case 'Intake':
        return [{ status: 'In Progress', label: 'Start repair', primary: true }];
      case 'In Progress':
        return [
          { status: 'Done', label: 'Ready for pickup', primary: true },
          { status: 'Waiting for Parts', label: 'Waiting for parts' },
        ];
      case 'Waiting for Parts':
        return [
          { status: 'In Progress', label: 'Parts arrived: resume', primary: true },
          { status: 'Done', label: 'Ready for pickup' },
        ];
      case 'Done':
        return [{ status: 'In Progress', label: 'Back to in progress' }];
      case 'Cancelled':
        return [{ status: 'Intake', label: 'Reopen ticket' }];
      default:
        return [];
    }
  });

  partMatches = computed(() => {
    const q = this.partSearch().trim().toLowerCase();
    if (!q) return [];
    return this.products()
      .filter((p) => !p.track_imei && (p.name.toLowerCase().includes(q) || (p.barcode ?? '').toLowerCase().includes(q)))
      .slice(0, 8);
  });

  editForm = new FormGroup({
    issue_description: new FormControl('', { nonNullable: true, validators: [Validators.required] }),
    condition_notes: new FormControl('', { nonNullable: true }),
    internal_notes: new FormControl('', { nonNullable: true }),
    quoted_price: new FormControl<number | null>(null, [Validators.required, Validators.min(0)]),
    promised_at: new FormControl('', { nonNullable: true }),
    technician_id: new FormControl<number | null>(null),
  });

  paymentForm = new FormGroup({
    amount: new FormControl<number | null>(null, [Validators.required, Validators.min(0.01)]),
    payment_method: new FormControl('Cash', { nonNullable: true }),
    // Pickup only: let the customer take the device without paying everything
    allow_balance: new FormControl(false, { nonNullable: true }),
    // Refund only
    reason: new FormControl('', { nonNullable: true }),
  });

  private get id() {
    return Number(this.route.snapshot.paramMap.get('id'));
  }

  ngOnInit() {
    this.reloadTicket();
    this.repairService.getTechnicians().subscribe({ next: (t) => this.technicians.set(t) });
    this.productService.getProducts().subscribe({ next: (p) => this.products.set(p) });
    this.settingsService.load().subscribe();
    this.loadReadyEmails();
  }

  reloadTicket() {
    this.repairService.getRepair(this.id).subscribe({
      next: (t) => {
        this.ticket.set(t);
        this.loading.set(false);
      },
      error: (err) => {
        this.error.set(apiError(err, 'Could not load this repair ticket.'));
        this.loading.set(false);
      },
    });
  }

  private loadReadyEmails() {
    this.reminderService.list({ repair_ticket_id: this.id }).subscribe({
      next: (rows) => this.readyEmails.set(rows),
      error: () => this.readyEmails.set([]),
    });
  }

  /** The customer said yes to email reminders (recorded on the customer) */
  customerAgreed() {
    const t = this.ticket();
    if (!t) return;
    this.clientService.updateConsent(t.client_id, { email_opt_in: true }).subscribe({
      next: () => {
        this.ticket.set({ ...t, client_email_opt_in: true });
        this.notice.set('Email reminders turned on for this customer.');
      },
      error: (err) => this.error.set(apiError(err, 'Could not save.')),
    });
  }

  // ---------- workflow ----------
  setStatus(action: StatusAction) {
    this.run(this.repairService.changeStatus(this.id, action.status), `Marked "${this.labels[action.status]}"`, () =>
      this.loadReadyEmails()
    );
  }

  cancelTicket() {
    if (!confirm('Cancel this repair? You can reopen it later.')) return;
    this.run(this.repairService.changeStatus(this.id, 'Cancelled'), 'Repair cancelled');
  }

  print() {
    this.printService.printRepairSlip(this.id);
  }

  // ---------- details ----------
  startEdit() {
    const t = this.ticket()!;
    this.editForm.reset({
      issue_description: t.issue_description ?? '',
      condition_notes: t.condition_notes ?? '',
      internal_notes: t.internal_notes ?? '',
      quoted_price: Number(t.charge_amount),
      promised_at: toDateTimeLocal(t.promised_at),
      technician_id: t.technician_id,
    });
    this.editing.set(true);
  }

  saveEdit() {
    if (this.editForm.invalid) {
      this.error.set('Describe the problem and enter a price of 0 or more.');
      return;
    }
    const v = this.editForm.getRawValue();
    this.run(
      this.repairService.updateRepair(this.id, {
        issue_description: v.issue_description.trim(),
        condition_notes: v.condition_notes.trim() || null,
        internal_notes: v.internal_notes.trim() || null,
        quoted_price: v.quoted_price ?? 0,
        promised_at: fromDateTimeLocal(v.promised_at),
        technician_id: v.technician_id,
      }),
      'Changes saved',
      () => this.editing.set(false)
    );
  }

  // ---------- parts ----------
  addPart(product: Product) {
    this.partSearch.set('');
    this.run(this.repairService.addPart(this.id, product.id, 1), `${product.name} added`, () => this.refreshProducts());
  }

  /** A barcode scanner types the code then Enter: add the exact match straight away */
  onPartSearchEnter(event: Event) {
    event.preventDefault();
    const q = this.partSearch().trim().toLowerCase();
    const exact = this.products().find((p) => !p.track_imei && p.barcode?.toLowerCase() === q);
    const pick = exact ?? (this.partMatches().length === 1 ? this.partMatches()[0] : null);
    if (pick) this.addPart(pick);
  }

  removePart(partId: number, name: string) {
    if (!confirm(`Remove ${name} from this repair and put it back in stock?`)) return;
    this.run(this.repairService.removePart(this.id, partId), `${name} returned to stock`, () => this.refreshProducts());
  }

  private refreshProducts() {
    this.productService.getProducts().subscribe({ next: (p) => this.products.set(p) });
  }

  // ---------- money ----------
  openPanel(panel: 'payment' | 'pickup' | 'refund') {
    const t = this.ticket()!;
    const amount = panel === 'refund' ? Number(t.amount_paid) : this.balance();
    this.paymentForm.reset({
      amount: amount > 0 ? amount : null,
      payment_method: this.paymentMethods()[0] ?? 'Cash',
      allow_balance: false,
      reason: '',
    });
    this.panel.set(panel);
  }

  submitPanel() {
    const v = this.paymentForm.getRawValue();
    const amount = v.amount ?? 0;
    const payment = { amount, payment_method: v.payment_method };

    switch (this.panel()) {
      case 'payment':
        if (amount <= 0) return this.error.set('Enter the amount paid.');
        this.run(this.repairService.takePayment(this.id, payment), `${money(amount)} payment recorded`, () => this.panel.set('none'));
        break;
      case 'pickup': {
        if (amount > 0 && amount > this.balance()) return this.error.set(`The balance is only ${money(this.balance())}.`);
        const leftOwing = this.balance() - amount;
        if (leftOwing > 0.004 && !v.allow_balance) {
          return this.error.set(`${money(leftOwing)} would still be owed. Tick "pay the rest later" to allow it.`);
        }
        this.run(
          this.repairService.pickUp(this.id, { payment: amount > 0 ? payment : undefined, allow_balance: v.allow_balance }),
          'Picked up',
          () => this.panel.set('none')
        );
        break;
      }
      case 'refund':
        if (amount <= 0) return this.error.set('Enter the amount to refund.');
        this.run(
          this.repairService.refund(this.id, { ...payment, reason: v.reason.trim() || undefined }),
          `${money(amount)} refunded`,
          () => this.panel.set('none')
        );
        break;
    }
  }

  // ---------- history ----------
  describeEvent(e: RepairEvent): string {
    switch (e.event_type) {
      case 'created':
        return 'Checked in';
      case 'status':
        return `${e.from_status ? this.labels[e.from_status] : ''} → ${e.to_status ? this.labels[e.to_status] : ''}`;
      case 'part_added':
        return `Part used: ${e.note}`;
      case 'part_removed':
        return `Part removed: ${e.note}`;
      default:
        return e.note ?? e.event_type;
    }
  }

  /** Runs a change, shows the updated ticket and a short confirmation */
  private run(request: Observable<RepairTicketDetail | { ticket: RepairTicketDetail }>, message: string, after?: () => void) {
    this.busy.set(true);
    this.error.set(null);
    this.notice.set(null);
    request.subscribe({
      next: (result) => {
        this.ticket.set('ticket' in result ? result.ticket : result);
        this.busy.set(false);
        this.notice.set(message);
        after?.();
      },
      error: (err) => {
        this.busy.set(false);
        this.error.set(apiError(err, 'That didn\'t work. Please try again.'));
      },
    });
  }
}
