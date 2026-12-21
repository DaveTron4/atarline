// Sales (checkout receipts). Money comes from the API as strings; refunds are sales with negative amounts.
export interface SaleItem {
  id: number;
  product_id: number | null;
  product_unit_id: number | null;
  repair_ticket_id: number | null;
  description: string;
  quantity: number;
  price_at_sale: string;       // per item, after any discount
  list_price: string | null;   // the shelf price, when it was discounted
  tax_amount: string;
  refunded_quantity: number;
  refund_of_item_id: number | null;
  line_total: string;
  imei: string | null;
  carrier_lock: string | null;
  color?: string | null;
  storage?: string | null;
  ticket_number: number | null;
}

export interface SaleRefundSummary {
  id: number;
  receipt_number: number;
  created_at: string;
  total_amount: string;
  payment_method: string;
  note: string | null;
}

export interface Sale {
  id: number;
  receipt_number: number;
  created_at: string;
  client_id: number | null;
  subtotal: string;
  tax_amount: string;
  total_amount: string;
  payment_method: string;
  refund_of_sale_id: number | null;
  refund_of_receipt_number: number | null;
  note: string | null;
  client_name: string | null;
  client_phone: string | null;
  employee_name: string | null;
}

/** One row in the sales list */
export interface SaleRow extends Sale {
  summary: string | null;
}

export interface SaleDetail extends Sale {
  items: SaleItem[];
  refunds: SaleRefundSummary[];
}

/** A line sent to checkout */
export type SaleLineInput =
  | { product_id: number; quantity: number; price?: number }
  | { product_unit_id: number; price?: number }
  | { repair_ticket_id: number; amount: number };

export interface SaleInput {
  client_id?: number | null;
  payment_method: string;
  note?: string | null;
  items: SaleLineInput[];
}

export interface RefundInput {
  items: { sale_item_id: number; quantity: number }[];
  payment_method: string;
  reason: string;
}
