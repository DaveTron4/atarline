// ==========================================
// Reading a spreadsheet in the browser
// ==========================================
// A CSV file, or cells copied from Excel / Google Sheets and pasted (which arrive tab-separated).
// The first row is the column names. Matching columns to Atarline's fields is a guess the person can fix.

export type ImportKind = 'products' | 'customers';

export type SheetRow = { /** Row number as the spreadsheet shows it (the header is row 1) */ line: number; cells: string[] };
export type Sheet = { headers: string[]; rows: SheetRow[] };

export type FieldDef = {
  key: string;
  label: string;
  /** Shown under the dropdown so people know what goes in it */
  hint?: string;
  required?: boolean;
  /** Column names that mean this field (compared without case, spaces or punctuation) */
  synonyms: string[];
};

export const PRODUCT_FIELDS: FieldDef[] = [
  { key: 'name', label: 'Name', required: true, synonyms: ['name', 'product', 'productname', 'item', 'itemname', 'description', 'title', 'model'] },
  { key: 'price', label: 'Price', required: true, hint: 'What the customer pays', synonyms: ['price', 'retail', 'retailprice', 'sellprice', 'saleprice', 'sellingprice', 'msrp', 'unitprice'] },
  { key: 'barcode', label: 'Barcode', hint: 'UPC or SKU. Blank: Atarline makes one', synonyms: ['barcode', 'upc', 'sku', 'ean', 'code', 'itemcode', 'productcode', 'upccode'] },
  { key: 'category', label: 'Category', synonyms: ['category', 'type', 'department', 'group', 'productcategory'] },
  { key: 'cost', label: 'Cost', hint: 'What the store paid', synonyms: ['cost', 'unitcost', 'costprice', 'wholesale', 'purchaseprice', 'ourcost'] },
  { key: 'stock_quantity', label: 'Quantity in stock', synonyms: ['qty', 'quantity', 'stock', 'onhand', 'qtyonhand', 'instock', 'count', 'inventory', 'stockquantity', 'units'] },
  { key: 'min_stock_level', label: 'Low-stock level', hint: 'Warn when stock gets this low', synonyms: ['minstock', 'reorderpoint', 'reorderlevel', 'minimum', 'min', 'lowstock', 'minstocklevel', 'reorderat'] },
  { key: 'is_taxable', label: 'Taxable', hint: 'yes or no (blank: yes)', synonyms: ['taxable', 'tax', 'istaxable', 'chargetax'] },
  { key: 'track_imei', label: 'Tracked by IMEI', hint: 'yes for phones sold by IMEI', synonyms: ['imei', 'trackimei', 'trackedbyimei', 'serialized', 'serial'] },
];

export const CUSTOMER_FIELDS: FieldDef[] = [
  { key: 'full_name', label: 'Full name', synonyms: ['name', 'fullname', 'customer', 'customername', 'client', 'clientname', 'contact'] },
  { key: 'first_name', label: 'First name', synonyms: ['first', 'firstname', 'givenname', 'fname'] },
  { key: 'last_name', label: 'Last name', synonyms: ['last', 'lastname', 'surname', 'familyname', 'lname'] },
  { key: 'phone_number', label: 'Phone', synonyms: ['phone', 'phonenumber', 'mobile', 'cell', 'cellphone', 'telephone', 'tel', 'contactnumber', 'number'] },
  { key: 'email', label: 'Email', synonyms: ['email', 'emailaddress', 'mail', 'correo'] },
  { key: 'zip_code', label: 'ZIP code', synonyms: ['zip', 'zipcode', 'postalcode', 'postcode'] },
  { key: 'notes', label: 'Notes', synonyms: ['notes', 'note', 'comments', 'comment', 'remarks'] },
  { key: 'email_opt_in', label: 'Email reminders OK', hint: 'yes only if they agreed to reminder emails', synonyms: ['emailoptin', 'optin', 'emailreminders', 'consent', 'reminders'] },
  { key: 'carrier', label: 'Carrier', hint: 'Must match a carrier under Bill pay → Setup', synonyms: ['carrier', 'provider', 'company', 'network', 'service'] },
  { key: 'account_number', label: 'Account number', synonyms: ['accountnumber', 'account', 'acct', 'acctnumber', 'accountno', 'acctno', 'accountphone'] },
  { key: 'account_name', label: 'Name on account', synonyms: ['accountname', 'nameonaccount', 'accountholder', 'holder'] },
  { key: 'account_pin', label: 'Account PIN', synonyms: ['pin', 'accountpin', 'passcode', 'securitypin'] },
  { key: 'plan_amount', label: 'Monthly amount', synonyms: ['amount', 'planamount', 'monthly', 'monthlyamount', 'plan', 'bill', 'billamount', 'payment', 'monthlybill'] },
  { key: 'payment_due_day', label: 'Due day', hint: 'Day of the month, 1-31', synonyms: ['dueday', 'duedate', 'due', 'paymentdueday', 'billingday', 'day'] },
];

export const fieldsFor = (kind: ImportKind) => (kind === 'products' ? PRODUCT_FIELDS : CUSTOMER_FIELDS);

const squash = (s: string) => s.toLowerCase().replace(/[^a-z0-9]/g, '');

/** Tab when pasted from a spreadsheet; otherwise whichever of , and ; the header row uses more */
export const detectDelimiter = (text: string): string => {
  const first = text.split(/\r?\n/, 1)[0] ?? '';
  if (first.includes('\t')) return '\t';
  const count = (c: string) => first.split(c).length - 1;
  return count(';') > count(',') ? ';' : ',';
};

/** CSV/TSV with quoted cells ("a, b", "say ""hi""", line breaks inside quotes), a BOM, and \r\n endings */
export const parseSheet = (input: string): Sheet => {
  const text = input.replace(/^﻿/, '');
  const delim = detectDelimiter(text);
  const records: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (quoted) {
      if (ch === '"') {
        if (text[i + 1] === '"') { cell += '"'; i++; }
        else quoted = false;
      } else cell += ch;
    } else if (ch === '"' && cell === '') quoted = true;
    else if (ch === delim) { row.push(cell); cell = ''; }
    else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && text[i + 1] === '\n') i++;
      row.push(cell); records.push(row); row = []; cell = '';
    } else cell += ch;
  }
  if (cell !== '' || row.length) { row.push(cell); records.push(row); }

  const headerIndex = records.findIndex((r) => r.some((c) => c.trim()));
  if (headerIndex < 0) return { headers: [], rows: [] };
  const headers = records[headerIndex]!.map((h) => h.trim());
  const rows: SheetRow[] = [];
  for (let i = headerIndex + 1; i < records.length; i++) {
    const cells = records[i]!.map((c) => c.trim());
    if (cells.some((c) => c)) rows.push({ line: i - headerIndex + 1, cells });
  }
  return { headers, rows };
};

/** For each column, the field it probably is ('' = don't import). Each field is used once. */
export const guessMapping = (headers: string[], fields: FieldDef[]): string[] => {
  const names = headers.map(squash);
  const result = headers.map(() => '');
  const take = (field: FieldDef, wanted: string) => {
    const i = names.findIndex((h, i) => h && h === wanted && !result[i]);
    if (i < 0) return false;
    result[i] = field.key;
    return true;
  };
  // Each field takes the column with its best name: "Name" wins over "Description" for a product's name
  for (const f of fields) {
    [...f.synonyms.map(squash), squash(f.key), squash(f.label)].some((w) => take(f, w));
  }
  return result;
};

/** Rows as the API takes them: { field: value } for the columns that are matched */
export const toApiRows = (sheet: Sheet, mapping: string[]) =>
  sheet.rows.map((r) => {
    const o: Record<string, string> = {};
    mapping.forEach((key, i) => {
      if (key) o[key] = r.cells[i] ?? '';
    });
    return o;
  });

/** What's still missing before a preview can run, or null */
export const missingFields = (kind: ImportKind, mapping: string[]): string | null => {
  const has = (k: string) => mapping.includes(k);
  if (kind === 'products') {
    const missing = PRODUCT_FIELDS.filter((f) => f.required && !has(f.key)).map((f) => f.label);
    return missing.length ? `Choose the column for ${missing.join(' and ')}.` : null;
  }
  if (!has('full_name') && !has('first_name')) return 'Choose the column with the customer\'s name (Full name, or First name).';
  if (has('account_number') && !has('carrier')) return 'Choose the Carrier column too, to import bill-pay accounts.';
  return null;
};

const csvCell = (v: string) => (/[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v);

/** A starter file with the column names and an example row */
export const templateCsv = (kind: ImportKind): string => {
  const rows =
    kind === 'products'
      ? [
          ['Name', 'Price', 'Barcode', 'Category', 'Cost', 'Quantity', 'Low-stock level', 'Taxable', 'Tracked by IMEI'],
          ['USB-C cable 6ft', '12.99', '0123456789012', 'Cable', '3.50', '25', '5', 'yes', 'no'],
          ['Tempered glass iPhone 15', '19.99', '', 'Screen protector', '2.00', '40', '10', 'yes', 'no'],
          ['Moto G Play 2024', '149.99', '', 'Phone', '95.00', '', '1', 'yes', 'yes'],
        ]
      : [
          ['Full name', 'Phone', 'Email', 'ZIP code', 'Notes', 'Email reminders OK', 'Carrier', 'Account number', 'Name on account', 'Account PIN', 'Monthly amount', 'Due day'],
          ['Maria Lopez', '770-555-0101', 'maria@example.com', '30301', '', 'yes', 'Cricket Wireless', '770-555-0101', 'Maria Lopez', '1234', '55.00', '15'],
          ['Maria Lopez', '770-555-0101', '', '', '', '', 'Xfinity', '8771 2000 1234', 'Maria Lopez', '', '80.00', '3'],
          ['James Carter', '404-555-0188', '', '', 'Prefers texts', 'no', '', '', '', '', '', ''],
        ];
  return rows.map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
};
