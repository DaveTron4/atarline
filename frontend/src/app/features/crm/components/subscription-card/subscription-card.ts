import { Component, EventEmitter, Input, Output, ChangeDetectionStrategy } from '@angular/core';
import { DatePipe } from '@angular/common';
import { BILL_STATUS_LABELS, BILL_STATUS_STYLES, Subscription } from '../../../../shared/models/subscription.interface';
import { money, phone, shortDate } from '../../../../shared/utils/format';

// One carrier account on the customer page: carrier, number, bill status, and quick actions.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-subscription-card',
  imports: [DatePipe],
  templateUrl: './subscription-card.html',
})
export class SubscriptionCard {
  @Input() subscription: Subscription | null = null;
  @Output() edit = new EventEmitter<Subscription>();
  @Output() pay = new EventEmitter<Subscription>();

  money = money;
  phone = phone;
  shortDate = shortDate;
  statusLabels = BILL_STATUS_LABELS;
  statusStyles = BILL_STATUS_STYLES;
}
