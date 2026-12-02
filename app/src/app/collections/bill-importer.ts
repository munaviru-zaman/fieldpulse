import { inject, Injectable } from '@angular/core';

import type { ImportPlan } from '../core/csv';
import type { Importer, ImportOutcome } from '../import/importer';
import { formatPrice } from '../products/products.service';

import { BILL_TEMPLATE, planBillImport } from './bill-csv';
import type { BillImportRow } from './collections.service';
import { CollectionsService } from './collections.service';

@Injectable({ providedIn: 'root' })
export class BillImporter implements Importer<BillImportRow> {
  private readonly collections = inject(CollectionsService);

  readonly title = 'Import outstanding bills';
  readonly noun = 'bills';
  readonly listPath = '/app/collections';
  readonly columnsHelp =
    'Use one row per bill, exported from your accounts (Tally: Bills Receivable). Required: Customer, Bill No, ' +
    'Bill Date, Amount. Optional: GSTIN (matches the customer exactly), Due Date, Outstanding (left blank = the full amount). ' +
    'Dates as DD-MM-YYYY.';
  readonly template = BILL_TEMPLATE;
  readonly templateName = 'fieldpulse-bills-template.csv';
  readonly note =
    'Customers are matched by GSTIN, else by exact name. Bills already here (same Bill No) get the new outstanding amount; fully paid new bills are skipped.';
  readonly preview: Importer<BillImportRow>['preview'] = [
    { label: 'Customer', value: (r) => r.customer },
    { label: 'Bill No', value: (r) => r.bill_no },
    { label: 'Date', value: (r) => r.bill_date },
    { label: 'Amount', value: (r) => formatPrice(r.amount) },
    { label: 'Outstanding', value: (r) => formatPrice(r.outstanding ?? r.amount) },
  ];

  plan(cells: string[][]): Promise<ImportPlan<BillImportRow>> {
    return Promise.resolve(planBillImport(cells));
  }

  async run(rows: BillImportRow[]): Promise<ImportOutcome | { error: string }> {
    const result = await this.collections.importBills(rows);
    if ('error' in result) return result;
    const parts: string[] = [];
    if (result.updated) parts.push(`Updated ${result.updated} existing bills.`);
    if (result.errors.length) {
      const shown = result.errors.slice(0, 5).map((e) => `line ${e.line}: ${e.error}`);
      const more = result.errors.length > 5 ? ` and ${result.errors.length - 5} more` : '';
      parts.push(`${result.errors.length} rows not imported (${shown.join('; ')}${more}).`);
    }
    return { heading: `Imported ${result.added} new bills`, detail: parts.join(' ') || null };
  }
}
