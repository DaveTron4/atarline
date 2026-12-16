import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { Router, RouterLink } from '@angular/router';
import { Subject, debounceTime } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { RepairService } from '../../../../core/services/repair';
import { RepairFormModal } from '../../../../shared/components/repair-form-modal/repair-form-modal';
import {
  ACTIVE_REPAIR_STATUSES,
  ALL_REPAIR_STATUSES,
  REPAIR_STATUS_LABELS,
  REPAIR_STATUS_STYLES,
  RepairStatus,
  RepairTicket,
  RepairTicketDetail,
} from '../../../../shared/models/repair.interface';
import { apiError, isOverdue, money } from '../../../../shared/utils/format';

// Repairs home: a board of everything in the shop (one column per status), and a searchable list of all tickets.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-repairs',
  imports: [DatePipe, RouterLink, RepairFormModal],
  templateUrl: './repairs.html',
  styleUrl: './repairs.css',
})
export class Repairs {
  private repairService = inject(RepairService);
  private router = inject(Router);

  readonly labels = REPAIR_STATUS_LABELS;
  readonly styles = REPAIR_STATUS_STYLES;
  readonly boardColumns = ACTIVE_REPAIR_STATUSES;
  readonly allStatuses = ALL_REPAIR_STATUSES;
  money = money;
  isOverdue = isOverdue;
  Number = Number;

  view = signal<'board' | 'list'>('board');
  loading = signal(false);
  error = signal<string | null>(null);
  showIntake = signal(false);

  // Board: active tickets only
  activeTickets = signal<RepairTicket[]>([]);
  // List: server-side search and status filter
  listTickets = signal<RepairTicket[]>([]);
  search = signal('');
  statusFilter = signal<RepairStatus | ''>('');
  private searchChanges = new Subject<void>();

  columns = computed(() =>
    this.boardColumns.map((status) => ({
      status,
      tickets: this.activeTickets()
        .filter((t) => t.status === status)
        // Oldest first: what's been waiting longest is at the top
        .sort((a, b) => new Date(a.created_at).getTime() - new Date(b.created_at).getTime()),
    }))
  );

  overdueCount = computed(() => this.activeTickets().filter((t) => isOverdue(t.promised_at, t.status)).length);
  readyCount = computed(() => this.activeTickets().filter((t) => t.status === 'Done').length);

  constructor() {
    this.searchChanges.pipe(debounceTime(250), takeUntilDestroyed()).subscribe(() => this.loadList());
  }

  ngOnInit() {
    this.loadBoard();
  }

  loadBoard() {
    this.loading.set(true);
    this.error.set(null);
    this.repairService.getRepairs({ active: true }).subscribe({
      next: (tickets) => {
        this.activeTickets.set(tickets);
        this.loading.set(false);
      },
      error: (err) => this.fail(err, 'Could not load repairs.'),
    });
  }

  loadList() {
    this.loading.set(true);
    this.error.set(null);
    const status = this.statusFilter();
    this.repairService.getRepairs({ q: this.search(), status: status ? [status] : undefined }).subscribe({
      next: (tickets) => {
        this.listTickets.set(tickets);
        this.loading.set(false);
      },
      error: (err) => this.fail(err, 'Could not load repairs.'),
    });
  }

  showView(view: 'board' | 'list') {
    this.view.set(view);
    view === 'board' ? this.loadBoard() : this.loadList();
  }

  refresh() {
    this.view() === 'board' ? this.loadBoard() : this.loadList();
  }

  onSearch(value: string) {
    this.search.set(value);
    this.searchChanges.next();
  }

  onStatusFilter(value: string) {
    this.statusFilter.set(value as RepairStatus | '');
    this.loadList();
  }

  onCreated(ticket: RepairTicketDetail) {
    this.router.navigate(['/repairs', ticket.id]);
  }

  private fail(err: unknown, fallback: string) {
    this.error.set(apiError(err as any, fallback));
    this.loading.set(false);
  }
}
