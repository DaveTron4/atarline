import { Component, computed, inject, signal, ChangeDetectionStrategy } from '@angular/core';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { HttpErrorResponse } from '@angular/common/http';
import { LucideDynamicIcon, provideLucideIcons, LucideDownload, LucideUpload, LucideClipboardPaste, LucideX } from '@lucide/angular';
import { ImportResult, ImportService, MAX_IMPORT_ROWS } from '../../../../core/services/import';
import {
  ImportKind, Sheet, fieldsFor, guessMapping, missingFields, parseSheet, templateCsv, toApiRows,
} from '../../spreadsheet';

type Status = 'new' | 'updated' | 'skipped' | 'error';
type Filter = 'all' | Status;

const STATUS: Record<Status, { label: string; badge: string }> = {
  new: { label: 'New', badge: 'border-green-200 bg-green-50 text-green-800' },
  updated: { label: 'Updated', badge: 'border-blue-200 bg-blue-50 text-blue-800' },
  skipped: { label: 'Already here', badge: 'border-line bg-surface-3 text-ink-2' },
  error: { label: 'Problem', badge: 'border-red-300 bg-red-50 text-red-700' },
};

/** How many result rows to draw at once (the counts above cover all of them) */
const SHOWN_ROWS = 200;

// Import (admins): bring in a store's products, or its customers and their bill-pay accounts, from a
// spreadsheet. Read the file → match its columns → preview exactly what will happen → import.
@Component({
  changeDetection: ChangeDetectionStrategy.Eager,
  selector: 'app-import',
  imports: [RouterLink, LucideDynamicIcon],
  providers: [provideLucideIcons(LucideDownload, LucideUpload, LucideClipboardPaste, LucideX)],
  template: `
    <div class="page max-w-5xl">
      <header>
        <h1 class="page-title">Import from a spreadsheet</h1>
        <p class="page-subtitle">Bring in what the store already has. You'll see exactly what happens to each row before anything is saved.</p>
      </header>

      <div class="tab-nav" role="tablist" aria-label="What to import">
        <button type="button" role="tab" class="tab-button" [class.active]="kind() === 'products'" [attr.aria-selected]="kind() === 'products'" (click)="setKind('products')">Products</button>
        <button type="button" role="tab" class="tab-button" [class.active]="kind() === 'customers'" [attr.aria-selected]="kind() === 'customers'" (click)="setKind('customers')">Customers and bill-pay accounts</button>
      </div>

      @if (done(); as d) {
        <!-- ===== Finished ===== -->
        <section class="panel" aria-labelledby="done-title" role="status">
          <h2 id="done-title" class="panel-title">Import finished</h2>
          <p class="text-ink-2">{{ doneSentence(d) }}</p>
          @if (kind() === 'products' && d.counts.new > 0) {
            <p class="mt-2 text-sm text-muted">To print barcode labels for them, open Inventory, tick the products and choose Print labels.</p>
          }
          <div class="mt-4 flex flex-wrap gap-2">
            @if (kind() === 'products') { <a routerLink="/inventory" class="btn-primary-action">Go to Inventory</a> }
            @else { <a routerLink="/clients" class="btn-primary-action">Go to Customers</a> }
            <button type="button" class="btn-outline" (click)="startOver()">Import another file</button>
          </div>
        </section>
        @if (d.counts.error > 0) {
          <section class="panel" aria-labelledby="left-title">
            <h2 id="left-title" class="panel-title mb-1">Rows that weren't imported</h2>
            <p class="mb-3 text-sm text-muted">Fix these rows in the spreadsheet and import it again. Rows already imported are recognized and skipped.</p>
            <div class="overflow-x-auto rounded-[10px] border border-line">
              <table class="data-table">
                <thead><tr><th scope="col">Row</th><th scope="col">{{ nameLabel() }}</th><th scope="col">Problem</th></tr></thead>
                <tbody>
                  @for (r of errorsOf(d); track r.row) {
                    <tr><td>{{ r.row }}</td><td class="font-semibold text-ink">{{ r.name }}</td><td>{{ r.message }}</td></tr>
                  }
                </tbody>
              </table>
            </div>
          </section>
        }
      } @else {
        <!-- ===== 1. The file ===== -->
        <section class="panel" aria-labelledby="file-title">
          <h2 id="file-title" class="step-title"><span class="step-number">1</span>Add your spreadsheet</h2>
          <p class="mb-4 text-sm text-muted">
            @if (kind() === 'products') {
              One product per row. Name and price are needed; everything else is optional. Products already in Atarline (same barcode, or same name) are skipped.
            } @else {
              One customer per row. A customer with several carrier accounts can be on several rows with the same phone number. Customers already in Atarline (same phone or email) aren't added twice.
            }
          </p>

          @if (!sheet()) {
            <div class="flex flex-wrap gap-2">
              <label class="btn-primary-action cursor-pointer">
                <svg lucideIcon="upload" [size]="18" />Choose a CSV file
                <input type="file" class="sr-only" accept=".csv,.tsv,.txt,text/csv,.xlsx,.xls" (change)="onFile($event)" />
              </label>
              <button type="button" class="btn-outline" (click)="pasting.set(!pasting())" [attr.aria-expanded]="pasting()">
                <svg lucideIcon="clipboard-paste" [size]="18" />Paste from Excel
              </button>
              <button type="button" class="btn-quiet" (click)="downloadTemplate()">
                <svg lucideIcon="download" [size]="18" />Download a template
              </button>
            </div>
            <p class="mt-3 text-sm text-muted">From Excel: File → Save a copy → CSV. Or select the cells, including the column names, copy them and paste them here.</p>
            @if (pasting()) {
              <label class="field mt-4">Paste the cells, with the column names in the first row
                <textarea rows="8" class="font-mono text-sm" [value]="pasted()" (input)="pasted.set($any($event.target).value)" placeholder="Name&#9;Price&#9;Barcode"></textarea>
              </label>
              <div class="mt-3"><button type="button" class="btn-primary-action" [disabled]="!pasted().trim()" (click)="read(pasted(), 'Pasted cells')">Use these rows</button></div>
            }
          } @else {
            <div class="flex flex-wrap items-center justify-between gap-3 rounded-[10px] bg-surface-2 px-4 py-3">
              <p class="text-ink"><span class="font-semibold">{{ source() }}</span> <span class="ms-1 text-muted">· {{ sheet()!.rows.length }} rows, {{ sheet()!.headers.length }} columns</span></p>
              <button type="button" class="btn-quiet" (click)="startOver()"><svg lucideIcon="x" [size]="18" />Use a different file</button>
            </div>
          }
          @if (fileError()) { <div class="alert-error mt-4" role="alert">{{ fileError() }}</div> }
        </section>

        @if (sheet(); as s) {
          <!-- ===== 2. Columns ===== -->
          <section class="panel" aria-labelledby="cols-title">
            <h2 id="cols-title" class="step-title"><span class="step-number">2</span>Match the columns</h2>
            <p class="mb-4 text-sm text-muted">Atarline guessed what each column is. Fix any that are wrong, and choose "Don't import" for columns you don't need.</p>
            <div class="overflow-x-auto rounded-[10px] border border-line">
              <table class="data-table">
                <thead><tr><th scope="col">Your column</th><th scope="col" class="hidden sm:table-cell">First row</th><th scope="col">Goes into</th></tr></thead>
                <tbody>
                  @for (h of s.headers; track $index; let i = $index) {
                    <tr>
                      <td class="font-semibold text-ink">{{ h || '(no name)' }}</td>
                      <td class="hidden max-w-[14rem] truncate text-muted sm:table-cell">{{ s.rows[0]?.cells?.[i] }}</td>
                      <td class="min-w-[11rem]">
                        <select [attr.aria-label]="'Field for column ' + (h || i + 1)" (change)="setColumn(i, $any($event.target).value)">
                          <option value="" [selected]="!mapping()[i]">Don't import</option>
                          @for (f of fields(); track f.key) {
                            <option [value]="f.key" [selected]="mapping()[i] === f.key" [disabled]="taken(f.key, i)">{{ f.label }}{{ f.required ? ' (needed)' : '' }}</option>
                          }
                        </select>
                        @if (hintFor(mapping()[i]); as hint) { <span class="mt-1 block text-xs text-muted">{{ hint }}</span> }
                      </td>
                    </tr>
                  }
                </tbody>
              </table>
            </div>

            @if (kind() === 'products') {
              <div class="mt-4 flex flex-col gap-3">
                <label class="flex items-start gap-3 text-ink">
                  <input type="checkbox" class="mt-0.5" [checked]="makeBarcodes()" (change)="setOption(makeBarcodes, $any($event.target).checked)" />
                  <span>Make a store barcode for products that have none
                    <span class="block text-sm text-muted">So they can be scanned at checkout once you print labels. Phones tracked by IMEI don't get one.</span></span>
                </label>
                <label class="flex items-start gap-3 text-ink">
                  <input type="checkbox" class="mt-0.5" [checked]="updateExisting()" (change)="setOption(updateExisting, $any($event.target).checked)" />
                  <span>Update products that are already in Atarline
                    <span class="block text-sm text-muted">Their name, price, cost, category and tax change to the spreadsheet's. Stock never changes: receive stock in Inventory.</span></span>
                </label>
              </div>
            }
            @if (missing()) { <p class="mt-4 text-sm font-semibold text-amber-800">{{ missing() }}</p> }
            <div class="mt-4">
              <button type="button" class="btn-primary-action" [disabled]="!!missing() || busy()" (click)="preview()">
                {{ busy() && !importing() ? 'Checking…' : 'Check the rows' }}
              </button>
            </div>
          </section>
        }

        @if (checked(); as c) {
          <!-- ===== 3. Preview ===== -->
          <section class="panel" aria-labelledby="preview-title">
            <h2 id="preview-title" class="step-title"><span class="step-number">3</span>Check and import</h2>
            <p class="mb-4 text-ink-2" role="status">{{ previewSentence(c) }}</p>

            @if (c.unknown_carriers?.length) {
              <div class="mb-4 rounded-[10px] border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900">
                <p class="font-semibold">Carriers that aren't set up yet: {{ c.unknown_carriers!.join(', ') }}</p>
                <p class="mt-1">Add them under <a routerLink="/bills" class="font-semibold underline">Bill pay</a> → Setup (or fix the spelling in the spreadsheet), then check again.</p>
              </div>
            }

            <div class="mb-3 flex flex-wrap gap-2" role="group" aria-label="Show rows">
              @for (f of filters(c); track f.key) {
                <button type="button" class="chip" [class.chip-on]="filter() === f.key" [attr.aria-pressed]="filter() === f.key" (click)="filter.set(f.key)">{{ f.label }} ({{ f.count }})</button>
              }
            </div>
            <div class="overflow-x-auto rounded-[10px] border border-line">
              <table class="data-table">
                <thead><tr><th scope="col">Row</th><th scope="col">{{ nameLabel() }}</th><th scope="col">What happens</th></tr></thead>
                <tbody>
                  @for (r of shownRows(); track r.row) {
                    <tr>
                      <td>{{ r.row }}</td>
                      <td class="font-semibold text-ink">{{ r.name }}</td>
                      <td>
                        <span class="status-badge mr-2" [class]="badge(r.status)">{{ label(r.status) }}</span>
                        <span class="text-ink-2">{{ r.message }}</span>
                      </td>
                    </tr>
                  } @empty {
                    <tr><td colspan="3" class="text-muted">No rows here.</td></tr>
                  }
                </tbody>
              </table>
            </div>
            @if (hiddenCount() > 0) { <p class="mt-2 text-sm text-muted">Showing the first {{ shown }} of these rows.</p> }

            @if (importError()) { <div class="alert-error mt-4" role="alert">{{ importError() }}</div> }
            <div class="mt-5 flex flex-wrap items-center gap-3">
              <button type="button" class="btn-primary-action" [disabled]="busy() || c.counts.new + c.counts.updated === 0" (click)="runImport()">
                {{ importing() ? 'Importing…' : importLabel(c) }}
              </button>
              @if (c.counts.error > 0) {
                <span class="text-sm text-muted">Rows with a problem are left out. You can fix them and import the file again later.</span>
              }
            </div>
          </section>
        }
      }
    </div>
  `,
})
export class ImportPage {
  private importService = inject(ImportService);

  kind = signal<ImportKind>(inject(ActivatedRoute).snapshot.queryParamMap.get('type') === 'customers' ? 'customers' : 'products');
  fields = computed(() => fieldsFor(this.kind()));

  sheet = signal<Sheet | null>(null);
  source = signal('');
  fileError = signal<string | null>(null);
  pasting = signal(false);
  pasted = signal('');
  mapping = signal<string[]>([]);
  makeBarcodes = signal(true);
  updateExisting = signal(false);

  busy = signal(false);
  importing = signal(false);
  importError = signal<string | null>(null);
  /** The dry run for the current file, columns and options */
  checked = signal<ImportResult | null>(null);
  done = signal<ImportResult | null>(null);
  filter = signal<Filter>('all');
  readonly shown = SHOWN_ROWS;

  missing = computed(() => missingFields(this.kind(), this.mapping()));
  nameLabel = computed(() => (this.kind() === 'products' ? 'Product' : 'Customer'));

  /** Result rows with the name from the spreadsheet next to them */
  private named = computed(() => {
    const c = this.checked();
    return c ? this.withNames(c) : [];
  });
  private filtered = computed(() => {
    const f = this.filter();
    return f === 'all' ? this.named() : this.named().filter((r) => r.status === f);
  });
  shownRows = computed(() => this.filtered().slice(0, SHOWN_ROWS));
  hiddenCount = computed(() => Math.max(0, this.filtered().length - SHOWN_ROWS));

  // ---------- Reading the file ----------

  setKind(kind: ImportKind) {
    if (kind === this.kind()) return;
    this.kind.set(kind);
    const s = this.sheet();
    this.done.set(null);
    this.resetCheck();
    if (s) this.mapping.set(guessMapping(s.headers, this.fields()));
  }

  onFile(event: Event) {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    input.value = '';
    if (!file) return;
    if (/\.xlsx?$/i.test(file.name)) {
      this.fileError.set('That\'s an Excel file. In Excel choose File → Save a copy → CSV, then choose the CSV here. Or copy the cells and use Paste from Excel.');
      return;
    }
    if (file.size > 8 * 1024 * 1024) {
      this.fileError.set('That file is over 8 MB. Split it into smaller files.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => this.read(String(reader.result ?? ''), file.name);
    reader.onerror = () => this.fileError.set('That file couldn\'t be read. Try saving it again as CSV.');
    reader.readAsText(file);
  }

  read(text: string, source: string) {
    this.fileError.set(null);
    const sheet = parseSheet(text);
    if (!sheet.headers.length || !sheet.rows.length) {
      this.fileError.set('No rows found. The first row should be the column names, with one row per item under it.');
      return;
    }
    if (sheet.rows.length > MAX_IMPORT_ROWS) {
      this.fileError.set(`That's ${sheet.rows.length} rows. Import at most ${MAX_IMPORT_ROWS} at a time: split the file.`);
      return;
    }
    this.sheet.set(sheet);
    this.source.set(source);
    this.pasting.set(false);
    this.pasted.set('');
    this.mapping.set(guessMapping(sheet.headers, this.fields()));
    this.resetCheck();
  }

  downloadTemplate() {
    const blob = new Blob([templateCsv(this.kind())], { type: 'text/csv' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = this.kind() === 'products' ? 'atarline-products-template.csv' : 'atarline-customers-template.csv';
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  }

  startOver() {
    this.sheet.set(null);
    this.mapping.set([]);
    this.fileError.set(null);
    this.done.set(null);
    this.resetCheck();
  }

  // ---------- Columns and options ----------

  setColumn(index: number, key: string) {
    this.mapping.update((m) => m.map((k, i) => (i === index ? key : k)));
    this.resetCheck();
  }

  setOption(option: ReturnType<typeof signal<boolean>>, value: boolean) {
    option.set(value);
    this.resetCheck();
  }

  /** A field already matched to another column */
  taken(key: string, index: number) {
    return this.mapping().some((k, i) => k === key && i !== index);
  }

  hintFor(key: string | undefined) {
    return key ? this.fields().find((f) => f.key === key)?.hint ?? null : null;
  }

  private resetCheck() {
    this.checked.set(null);
    this.importError.set(null);
    this.filter.set('all');
  }

  // ---------- Preview and import ----------

  private rows() {
    return toApiRows(this.sheet()!, this.mapping());
  }

  private options() {
    return this.kind() === 'products' ? { make_barcodes: this.makeBarcodes(), update_existing: this.updateExisting() } : {};
  }

  preview() {
    this.busy.set(true);
    this.resetCheck();
    this.importService.run(this.kind(), this.rows(), true, this.options()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.checked.set(r);
        this.filter.set(r.counts.error > 0 ? 'error' : 'all');
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.fileError.set(e.error?.error ?? 'The rows couldn\'t be checked. Try again.');
      },
    });
  }

  runImport() {
    const sheet = this.sheet();
    const mapping = this.mapping();
    this.busy.set(true);
    this.importing.set(true);
    this.importError.set(null);
    this.importService.run(this.kind(), this.rows(), false, this.options()).subscribe({
      next: (r) => {
        this.busy.set(false);
        this.importing.set(false);
        // Keep the names for the "rows that weren't imported" list
        this.doneNames = this.withNames(r, sheet, mapping);
        this.done.set(r);
        this.checked.set(null);
        this.sheet.set(null);
      },
      error: (e: HttpErrorResponse) => {
        this.busy.set(false);
        this.importing.set(false);
        this.importError.set(e.error?.error ?? 'The import didn\'t finish, and nothing was saved. Try again.');
      },
    });
  }

  private doneNames: ReturnType<ImportPage['withNames']> = [];

  errorsOf(_done: ImportResult) {
    return this.doneNames.filter((r) => r.status === 'error');
  }

  /** The API numbers rows 2, 3, 4… in the order sent; these turn them back into the spreadsheet's rows and names */
  private withNames(result: ImportResult, sheet = this.sheet(), mapping = this.mapping()) {
    const col = (key: string) => mapping.indexOf(key);
    const nameCol = col(this.kind() === 'products' ? 'name' : 'full_name');
    const first = col('first_name');
    const last = col('last_name');
    return result.rows.map((r) => {
      const source = sheet?.rows[r.row - 2];
      const cells = source?.cells ?? [];
      const name = nameCol >= 0 && cells[nameCol]
        ? cells[nameCol]
        : [first >= 0 ? cells[first] : '', last >= 0 ? cells[last] : ''].filter(Boolean).join(' ');
      return { ...r, row: source?.line ?? r.row, name: name || '—' };
    });
  }

  // ---------- Words ----------

  filters(c: ImportResult): { key: Filter; label: string; count: number }[] {
    const all = { key: 'all' as Filter, label: 'All', count: c.rows.length };
    const parts = (['error', 'new', 'updated', 'skipped'] as Status[])
      .filter((s) => c.counts[s] > 0)
      .map((s) => ({ key: s as Filter, label: s === 'error' ? 'Problems' : STATUS[s].label, count: c.counts[s] }));
    return [all, ...parts];
  }

  badge(s: Status) { return STATUS[s].badge; }
  label(s: Status) { return STATUS[s].label; }

  private noun(n: number) {
    if (this.kind() === 'products') return n === 1 ? 'product' : 'products';
    return n === 1 ? 'customer' : 'customers';
  }

  previewSentence(c: ImportResult) {
    const parts: string[] = [];
    if (c.counts.new) parts.push(`${c.counts.new} new`);
    if (c.counts.updated) parts.push(`${c.counts.updated} ${this.kind() === 'products' ? 'updated' : 'existing customers get an account'}`);
    if (c.counts.skipped) parts.push(`${c.counts.skipped} already in Atarline`);
    if (c.counts.error) parts.push(`${c.counts.error} with a problem`);
    return `Of ${c.rows.length} rows: ${parts.join(', ')}. Nothing has been saved yet.`;
  }

  importLabel(c: ImportResult) {
    const n = c.counts.new + c.counts.updated;
    return `Import ${n} ${this.kind() === 'products' ? this.noun(n) : n === 1 ? 'row' : 'rows'}`;
  }

  doneSentence(d: ImportResult) {
    const parts: string[] = [];
    if (d.counts.new) parts.push(`${d.counts.new} ${this.noun(d.counts.new)} added`);
    if (d.counts.updated) parts.push(`${d.counts.updated} ${this.kind() === 'products' ? 'updated' : 'existing customers got an account'}`);
    if (d.counts.skipped) parts.push(`${d.counts.skipped} already in Atarline and left as they were`);
    if (d.counts.error) parts.push(`${d.counts.error} not imported because of a problem`);
    return parts.join(', ') + '.';
  }
}
