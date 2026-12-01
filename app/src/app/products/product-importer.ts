import { inject, Injectable } from '@angular/core';

import type { ImportPlan } from '../core/csv';
import type { Importer, ImportOutcome } from '../import/importer';

import type { ProductImportRow } from './csv';
import { planProductImport, PRODUCT_TEMPLATE } from './csv';
import { formatPrice, ProductsService } from './products.service';

@Injectable({ providedIn: 'root' })
export class ProductImporter implements Importer<ProductImportRow> {
  private readonly products = inject(ProductsService);

  readonly title = 'Import products';
  readonly noun = 'products';
  readonly listPath = '/app/products';
  readonly columnsHelp =
    'Use one row per product. Only Name is required; add SKU so later price lists update the right product. ' +
    'Other columns we understand: Category, Unit, Price (before tax), MRP, GST %, HSN.';
  readonly template = PRODUCT_TEMPLATE;
  readonly templateName = 'fieldpulse-products-template.csv';
  readonly note = 'Products already in your catalogue (same SKU) get the new prices; the rest are added.';
  readonly preview: Importer<ProductImportRow>['preview'] = [
    { label: 'SKU', value: (r) => r.sku ?? '' },
    { label: 'Name', value: (r) => r.name },
    { label: 'Unit', value: (r) => r.unit ?? '' },
    { label: 'Price', value: (r) => (r.price === null ? '' : formatPrice(r.price)) },
    { label: 'GST', value: (r) => (r.tax_rate === null ? '' : `${r.tax_rate}%`) },
  ];

  plan(cells: string[][]): Promise<ImportPlan<ProductImportRow>> {
    return Promise.resolve(planProductImport(cells));
  }

  async run(rows: ProductImportRow[]): Promise<ImportOutcome | { error: string }> {
    const result = await this.products.import(rows);
    if ('error' in result) return result;
    return {
      heading: `Imported ${result.inserted} new products`,
      detail: result.updated ? `Updated ${result.updated} existing products with the new details.` : null,
    };
  }
}
