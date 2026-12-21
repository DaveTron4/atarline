// Inventory. Money comes from the API as strings ("19.99").
// Two kinds of products:
//   * counted (cases, chargers, parts): stock_quantity goes up and down.
//   * tracked by IMEI (phones): each phone is a ProductUnit; stock_quantity is how many are in stock.
export interface Product {
  id: number;
  name: string;
  barcode: string | null;
  category: string;
  is_generic: boolean;
  price: string;
  cost: string | null;
  stock_quantity: number;
  min_stock_level: number;
  properties: Record<string, unknown> | null;
  track_imei: boolean;
  is_taxable: boolean;
  is_active: boolean;
  created_at: string;
  updated_at: string | null;
}

export interface ProductInput {
  name: string;
  barcode?: string | null;
  category?: string;
  price: number;
  cost?: number | null;
  stock_quantity?: number;     // counted products only, when adding
  min_stock_level?: number;
  track_imei?: boolean;        // only when adding
  is_taxable?: boolean;
  generate_barcode?: boolean;  // no barcode: give it the store's next own barcode
}

export const PRODUCT_CATEGORIES = ['Phone', 'Tablet', 'Case', 'Screen protector', 'Charger', 'Cable', 'Audio', 'Part', 'Accessory', 'Service', 'Other'];

export const UNIT_CONDITIONS = ['New', 'Open box', 'Like new', 'Good', 'Fair', 'Refurbished'];
export const ACTIVATION_LOCKS = ['Off', 'On'];
export const IMEI_STATUSES = ['Clean', 'Blacklisted', 'Unpaid balance'];
/** Suggestions only: any color or size can be typed */
export const COMMON_COLORS = ['Black', 'White', 'Silver', 'Gold', 'Blue', 'Green', 'Red', 'Purple', 'Pink', 'Yellow', 'Gray', 'Graphite', 'Natural Titanium'];
export const COMMON_STORAGE = ['32GB', '64GB', '128GB', '256GB', '512GB', '1TB'];

export type UnitStatus = 'in_stock' | 'sold' | 'removed';

/** One phone (or other device) tracked by its IMEI or serial number */
export interface ProductUnit {
  id: number;
  product_id: number;
  product_name: string;
  imei: string;
  condition: string;
  carrier_lock: string | null;
  color: string | null;
  storage: string | null;
  cost: string | null;
  price: string | null;        // this phone's own price, if different from the product's
  sale_price: string;          // what it sells for (its own price or the product's)
  notes: string | null;
  battery_health: number | null;     // percent
  activation_lock: string | null;    // iCloud / Google lock: 'Off' | 'On', null = not checked
  imei_status: string | null;        // 'Clean' | 'Blacklisted' | 'Unpaid balance', null = not checked
  source: string | null;             // where it came from (supplier, trade-in)
  status: UnitStatus;
  received_at: string;
  sold_at: string | null;
  removed_reason: string | null;
  sale_id: number | null;
  receipt_number: number | null;
}

export interface ReceiveUnitsInput {
  imeis: string[];
  condition?: string;
  carrier_lock?: string | null;
  color?: string | null;
  storage?: string | null;
  cost?: number | null;
  price?: number | null;
  battery_health?: number | null;
  activation_lock?: string | null;
  imei_status?: string | null;
  source?: string | null;
  notes?: string | null;
}

/** Changing one phone: the same details as receiving, without the IMEIs */
export type UnitDetailsInput = Omit<ReceiveUnitsInput, 'imeis'>;

/** What a scanned or typed code is */
export type LookupResult =
  | { type: 'unit'; unit: ProductUnit; product: Product }
  | { type: 'product_units'; product: Product; units: ProductUnit[] }
  | { type: 'product'; product: Product }
  | { type: 'sold_unit' | 'removed_unit'; unit: ProductUnit; message: string }
  | { type: 'not_found'; message: string };
