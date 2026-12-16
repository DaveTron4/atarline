import { Component, Input, Output, EventEmitter, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { RouterLink } from '@angular/router';
import { Client } from '../../../../shared/models/client.interface';
import { phone } from '../../../../shared/utils/format';

@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-client-table',
  imports: [DatePipe, RouterLink],
  templateUrl: './client-table.html',
})
export class ClientTable {
  @Input() clients: Client[] = [];
  @Output() onEdit = new EventEmitter<Client>();

  phone = phone;

  /** "JD" for John Doe, "MA" for Madonna */
  initials(name: string) {
    const words = (name ?? '').trim().split(/\s+/).filter(Boolean);
    if (!words.length) return '?';
    return (words.length === 1 ? words[0].slice(0, 2) : words[0][0] + words[words.length - 1][0]).toUpperCase();
  }
}
