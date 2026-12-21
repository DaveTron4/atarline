import type { Permission } from '../../../../core/permissions/permissions';
import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { AuthService } from '../../../../core/services/auth';
import { ReminderService } from '../../../../core/services/reminder';
import { StoreSettingsService } from '../../../../core/services/store-settings';
import {
  OutlookItem, REMINDER_LABELS, ReminderKind, ReminderOutlook, ReminderPreview, ReminderTemplate, ReminderTemplateInfo, SentReminder,
} from '../../../../shared/models/reminder.interface';
import { apiError } from '../../../../shared/utils/format';

type View = 'upcoming' | 'sent' | 'setup';

const KINDS: ReminderKind[] = ['bill_due', 'bill_overdue', 'repair_ready'];
const HOURS = Array.from({ length: 25 }, (_, h) => h);

// Customer reminders by email: bill due soon, bill overdue, repair ready for pickup.
//   Coming up (admins): what goes out today, and customers who can't get it (no email / didn't agree)
//   Sent (everyone):    every reminder sent or failed
//   Setup (admins):     which reminders, when, reply-to address, the store's own wording, a test email
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-reminders',
  imports: [DatePipe, RouterLink],
  templateUrl: './reminders.html',
})
export class Reminders {
  private reminders = inject(ReminderService);
  private settingsService = inject(StoreSettingsService);
  private authService = inject(AuthService);

  labels = REMINDER_LABELS;
  kinds = KINDS;
  hours = HOURS;

  can = (permission: Permission) => this.authService.can(permission);
  view = signal<View>('sent');
  error = signal<string | null>(null);
  notice = signal<string | null>(null);

  // ---------- coming up ----------
  outlook = signal<ReminderOutlook | null>(null);
  outlookLoading = signal(false);
  running = signal(false);
  goingOut = computed(() => (this.outlook()?.items ?? []).filter((i) => ['waiting', 'sending', 'failed'].includes(i.state)));
  alreadySent = computed(() => (this.outlook()?.items ?? []).filter((i) => i.state === 'sent'));
  cantSend = computed(() => (this.outlook()?.items ?? []).filter((i) => i.state === 'not_opted_in' || i.state === 'no_email'));

  // ---------- sent ----------
  sent = signal<SentReminder[]>([]);
  sentLoading = signal(false);
  statusFilter = signal('');
  kindFilter = signal('');
  openId = signal<number | null>(null);

  // ---------- setup ----------
  info = signal<ReminderTemplateInfo | null>(null);
  enabled = signal(false);
  on = signal<Record<ReminderKind, boolean>>({ bill_due: true, bill_overdue: true, repair_ready: true });
  dueDays = signal(2);
  overdueDays = signal(1);
  sendFrom = signal(9);
  sendUntil = signal(20);
  replyTo = signal('');
  storeEmail = signal<string | null>(null);
  wording = signal<Record<ReminderKind, ReminderTemplate>>({
    bill_due: { subject: '', body: '' }, bill_overdue: { subject: '', body: '' }, repair_ready: { subject: '', body: '' },
  });
  editingKind = signal<ReminderKind | null>(null);
  preview = signal<ReminderPreview | null>(null);
  savingSetup = signal(false);
  testTo = signal('');
  testKind = signal<ReminderKind>('bill_due');
  sendingTest = signal(false);

  emailMode = computed(() => this.info()?.email_mode ?? this.outlook()?.email_mode ?? null);

  ngOnInit() {
    if (this.can('store.reminders')) {
      this.view.set('upcoming');
      this.loadOutlook();
      this.reminders.templates().subscribe({ next: (i) => this.info.set(i) });
      this.settingsService.load().subscribe({ next: (s) => this.fillSetup(s) });
    } else {
      this.loadSent();
    }
  }

  showView(view: View) {
    this.view.set(view);
    this.error.set(null);
    this.notice.set(null);
    if (view === 'upcoming') this.loadOutlook();
    if (view === 'sent') this.loadSent();
  }

  // ---------- coming up ----------

  loadOutlook() {
    this.outlookLoading.set(true);
    this.reminders.outlook().subscribe({
      next: (o) => {
        this.outlook.set(o);
        this.outlookLoading.set(false);
      },
      error: (err) => {
        this.outlookLoading.set(false);
        this.error.set(apiError(err, 'Could not load the reminders.'));
      },
    });
  }

  sendNow() {
    this.running.set(true);
    this.error.set(null);
    this.reminders.runNow().subscribe({
      next: (r) => {
        this.running.set(false);
        if (r.skipped) this.notice.set(r.skipped + '.');
        else if (!r.sent && !r.failed) this.notice.set('Nothing new to send.');
        else this.notice.set(`${r.sent} sent` + (r.failed ? `, ${r.failed} failed (see Sent for why)` : '') + '.');
        this.loadOutlook();
      },
      error: (err) => {
        this.running.set(false);
        this.error.set(apiError(err, 'Could not send the reminders.'));
      },
    });
  }

  stateLabel(item: OutlookItem) {
    switch (item.state) {
      case 'waiting': return this.outlook()?.in_send_window ? 'Goes out within a few minutes' : 'Goes out in the send hours';
      case 'sending': return 'Sending';
      case 'failed': return `Failed: ${item.error ?? ''} (tried again later)`;
      case 'sent': return 'Sent';
      case 'not_opted_in': return 'Hasn\'t agreed to email reminders';
      case 'no_email': return 'No email address';
    }
  }

  // ---------- sent ----------

  loadSent() {
    this.sentLoading.set(true);
    this.reminders.list({ status: this.statusFilter(), kind: this.kindFilter() }).subscribe({
      next: (rows) => {
        this.sent.set(rows);
        this.sentLoading.set(false);
      },
      error: (err) => {
        this.sentLoading.set(false);
        this.error.set(apiError(err, 'Could not load the reminders.'));
      },
    });
  }

  setStatusFilter(value: string) {
    this.statusFilter.set(value);
    this.loadSent();
  }

  setKindFilter(value: string) {
    this.kindFilter.set(value);
    this.loadSent();
  }

  toggle(id: number) {
    this.openId.update((current) => (current === id ? null : id));
  }

  // ---------- setup ----------

  private fillSetup(s: NonNullable<ReturnType<StoreSettingsService['settings']>>) {
    this.enabled.set(!!s.reminders_enabled);
    this.on.set({ bill_due: s.reminder_bill_due, bill_overdue: s.reminder_bill_overdue, repair_ready: s.reminder_repair_ready });
    this.dueDays.set(s.reminder_bill_due_days);
    this.overdueDays.set(s.reminder_bill_overdue_days);
    this.sendFrom.set(s.reminder_send_from);
    this.sendUntil.set(s.reminder_send_until);
    this.replyTo.set(s.reminder_reply_to ?? '');
    this.storeEmail.set(s.store?.contact_email ?? null);
    const own = s.reminder_templates ?? {};
    this.wording.set({
      bill_due: { subject: own.bill_due?.subject ?? '', body: own.bill_due?.body ?? '' },
      bill_overdue: { subject: own.bill_overdue?.subject ?? '', body: own.bill_overdue?.body ?? '' },
      repair_ready: { subject: own.repair_ready?.subject ?? '', body: own.repair_ready?.body ?? '' },
    });
  }

  setOn(kind: ReminderKind, value: boolean) {
    this.on.update((o) => ({ ...o, [kind]: value }));
  }

  hourLabel(h: number) {
    if (h === 0 || h === 24) return '12 AM (midnight)';
    if (h === 12) return '12 PM (noon)';
    return h < 12 ? `${h} AM` : `${h - 12} PM`;
  }

  editWording(kind: ReminderKind) {
    this.editingKind.update((k) => (k === kind ? null : kind));
    this.preview.set(null);
  }

  setWording(kind: ReminderKind, field: keyof ReminderTemplate, value: string) {
    this.wording.update((w) => ({ ...w, [kind]: { ...w[kind], [field]: value } }));
  }

  useDefault(kind: ReminderKind) {
    this.wording.update((w) => ({ ...w, [kind]: { subject: '', body: '' } }));
    this.preview.set(null);
  }

  /** Starts editing from the default text, so the store only changes what it wants */
  startFromDefault(kind: ReminderKind) {
    const d = this.info()?.defaults[kind];
    if (d) this.wording.update((w) => ({ ...w, [kind]: { subject: w[kind].subject || d.subject, body: w[kind].body || d.body } }));
  }

  insertPlaceholder(kind: ReminderKind, name: string) {
    this.startFromDefault(kind);
    this.setWording(kind, 'body', `${this.wording()[kind].body}{${name}}`);
  }

  placeholderList(kind: ReminderKind) {
    return Object.entries(this.info()?.placeholders[kind] ?? {}).map(([name, meaning]) => ({ name, meaning }));
  }

  showPreview(kind: ReminderKind) {
    const w = this.wording()[kind];
    this.reminders.preview(kind, w.subject, w.body).subscribe({
      next: (p) => this.preview.set(p),
      error: (err) => this.error.set(apiError(err, 'Could not show the preview.')),
    });
  }

  isCustom(kind: ReminderKind) {
    const w = this.wording()[kind];
    return !!(w.subject.trim() || w.body.trim());
  }

  saveSetup() {
    if (this.sendFrom() === this.sendUntil() % 24) {
      this.error.set('The send hours must not start and end at the same time.');
      return;
    }
    const own: Partial<Record<ReminderKind, ReminderTemplate>> = {};
    for (const kind of KINDS) {
      const w = this.wording()[kind];
      // Saving the default text unchanged counts as using the default (so later improvements reach the store)
      const d = this.info()?.defaults[kind];
      const subject = w.subject.trim() === d?.subject ? '' : w.subject.trim();
      const body = w.body.trim() === d?.body ? '' : w.body.trim();
      if (subject || body) own[kind] = { subject, body };
    }
    this.savingSetup.set(true);
    this.error.set(null);
    this.settingsService
      .update({
        reminders_enabled: this.enabled(),
        reminder_bill_due: this.on().bill_due,
        reminder_bill_overdue: this.on().bill_overdue,
        reminder_repair_ready: this.on().repair_ready,
        reminder_bill_due_days: Number(this.dueDays()),
        reminder_bill_overdue_days: Number(this.overdueDays()),
        reminder_send_from: Number(this.sendFrom()),
        reminder_send_until: Number(this.sendUntil()),
        reminder_reply_to: this.replyTo().trim() || null,
        reminder_templates: own,
      })
      .subscribe({
        next: (s) => {
          this.savingSetup.set(false);
          this.fillSetup(s);
          this.notice.set(s.reminders_enabled ? 'Saved. Reminders are on.' : 'Saved. Reminders are off.');
        },
        error: (err) => {
          this.savingSetup.set(false);
          this.error.set(apiError(err, 'Could not save.'));
        },
      });
  }

  sendTest() {
    const to = this.testTo().trim();
    if (!to) {
      this.error.set('Enter the email address to send the test to.');
      return;
    }
    this.sendingTest.set(true);
    this.error.set(null);
    this.reminders.sendTest(to, this.testKind()).subscribe({
      next: (r) => {
        this.sendingTest.set(false);
        this.notice.set(
          r.email_mode === 'smtp'
            ? `Test sent to ${r.recipient}. Check the inbox (and the spam folder).`
            : `Test recorded for ${r.recipient}, but email isn't set up on the server yet, so it wasn't really sent.`
        );
      },
      error: (err) => {
        this.sendingTest.set(false);
        this.error.set(apiError(err, 'The test email could not be sent.'));
      },
    });
  }
}
