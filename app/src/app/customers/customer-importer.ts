import { inject, Injectable } from '@angular/core';

import type { ImportPlan } from '../core/csv';
import type { Importer, ImportOutcome } from '../import/importer';
import { TeamService } from '../team/team.service';

import type { ImportRow } from './csv';
import { CSV_TEMPLATE, planImport } from './csv';
import { CustomersService } from './customers.service';

@Injectable({ providedIn: 'root' })
export class CustomerImporter implements Importer<ImportRow> {
  private readonly customers = inject(CustomersService);
  private readonly team = inject(TeamService);

  readonly title = 'Import customers';
  readonly noun = 'customers';
  readonly listPath = '/app/customers';
  readonly columnsHelp =
    'Use one row per customer. Only Name is required. Other columns we understand: Category, Phone, Email, Address, ' +
    'City, Pincode, GSTIN, Latitude, Longitude, Rep email, Contact name, Designation, Contact phone.';
  readonly template = CSV_TEMPLATE;
  readonly templateName = 'fieldpulse-customers-template.csv';
  readonly note = 'Customers whose phone number is already in your list are skipped, not duplicated.';
  readonly preview: Importer<ImportRow>['preview'] = [
    { label: 'Name', value: (r) => r.name },
    { label: 'Category', value: (r) => r.category ?? '' },
    { label: 'Phone', value: (r) => r.phone ?? '' },
    { label: 'City', value: (r) => r.city ?? '' },
    { label: 'Contact', value: (r) => r.contact_name ?? '' },
  ];

  async plan(cells: string[][]): Promise<ImportPlan<ImportRow>> {
    return planImport(cells, await this.team.list().catch(() => []));
  }

  async run(rows: ImportRow[]): Promise<ImportOutcome | { error: string }> {
    const result = await this.customers.import(rows);
    if ('error' in result) return result;
    return {
      heading: `Imported ${result.inserted} customers`,
      detail: result.skipped ? `Skipped ${result.skipped} already in your list (same phone number).` : null,
    };
  }
}
