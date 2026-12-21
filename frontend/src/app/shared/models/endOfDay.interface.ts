// End of day report. Amounts are numbers in dollars. Commission and per-person totals only come back for admins.
export interface SalesKind {
  quantity: number;
  sold: number;
  refunded: number;   // negative
  net: number;
}

/** How the store closes the day (store settings) */
export interface DayClosePreferences {
  start_mode: 'fixed' | 'carry_over';
  blind_close: boolean;
}

export interface DayClose {
  id: number;
  opening_cash: number;
  cash_out: number;
  deposit: number;         // cash taken out after counting (bank/safe)
  expected_cash: number;
  counted_cash: number;
  over_short: number;      // counted - expected: positive is over, negative is short
  note: string | null;
  closed_at: string;
  closed_by_name: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
  changed_since: boolean;  // something on the day changed after it was closed
}

export interface DayReport {
  day: string;
  timezone: string;
  is_today: boolean;
  blind: false;
  preferences: DayClosePreferences;
  can_close: boolean;
  split: {
    store_money: number;          // sales after refunds, before tax, plus bill payment fees
    sales_tax: number;
    carrier_money: number;        // customers' bills: not the store's
    commission_expected?: number; // admins
  };
  sales: {
    count: number;
    refund_count: number;
    refunds: number;
    discounts: number;
    subtotal: number;
    tax: number;
    total: number;
    phones: SalesKind;
    products: SalesKind;
    repair_payments: SalesKind;
  };
  bill_payments: {
    count: number;
    voided_count: number;
    bills: number;
    fees: number;
    collected: number;
    commission?: number;
    missing_confirmation: number;
    by_carrier: { carrier: string; count: number; bills: number; fees: number; commission?: number }[];
  };
  by_method: { method: string; sales: number; bill_payments: number; total: number }[];
  cash_in: { sales: number; bill_payments: number; total: number };
  by_employee?: { user_id: number; name: string; sale_count: number; sales_total: number; bill_count: number; bills_collected: number }[];
  drawer: { starting_cash: number; cash_in: number; cash_out: number; expected: number };
  close: DayClose | null;
}

/** What staff get when the store closes blind: just the count */
export interface BlindDayReport {
  day: string;
  timezone: string;
  is_today: boolean;
  blind: true;
  preferences: DayClosePreferences;
  can_close: boolean;
  drawer: { starting_cash: number };
  close: Pick<DayClose, 'id' | 'opening_cash' | 'counted_cash' | 'deposit' | 'note' | 'closed_at' | 'closed_by_name'> | null;
}

export interface DayCloseInput {
  day: string;
  counted_cash: number;
  opening_cash?: number;
  cash_out?: number;
  deposit?: number;
  note?: string | null;
}

export interface DayCloseRow {
  id: number;
  business_day: string;
  opening_cash: number;
  cash_out: number;
  deposit: number;
  expected_cash: number;
  counted_cash: number;
  over_short: number;
  note: string | null;
  closed_at: string;
  closed_by_name: string | null;
  updated_at: string | null;
  updated_by_name: string | null;
  store_money: number | null;
  carrier_money: number | null;
  commission_expected: number | null;
  sales_tax: number | null;
}
