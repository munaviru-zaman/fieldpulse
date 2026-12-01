// Maps a product / price-list CSV to rows for the import_products database function.

import type { CellReader, ImportPlan } from '../core/csv';
import { parseAmount, planRows, tooLong } from '../core/csv';

/** One row as sent to import_products. Null means "not in the file": existing values are kept. */
export interface ProductImportRow {
  sku: string | null;
  name: string;
  category: string | null;
  unit: string | null;
  price: number | null;
  mrp: number | null;
  tax_rate: number | null;
  hsn: string | null;
}

export const PRODUCT_TEMPLATE =
  'SKU,Name,Category,Unit,Price,MRP,GST %,HSN\n' +
  'SOAP-100,Neem Soap 100g,Personal care,pcs,32.50,40,18,3401\n' +
  'OIL-1L,Coconut Oil 1 L,Edible oil,bottle,210,245,5,1513\n';

type Field = keyof ProductImportRow;

const ALIASES: Record<Field, string[]> = {
  name: ['name', 'productname', 'product', 'item', 'itemname', 'description', 'productdescription'],
  sku: ['sku', 'code', 'itemcode', 'productcode', 'skucode', 'partno'],
  category: ['category', 'group', 'itemgroup', 'productgroup', 'segment'],
  unit: ['unit', 'uom', 'units', 'pack', 'packing'],
  price: ['price', 'rate', 'sellingprice', 'saleprice', 'dealerprice', 'distributorprice', 'ptr', 'unitprice'],
  mrp: ['mrp', 'maxretailprice'],
  tax_rate: ['gst', 'gstrate', 'gstpercent', 'tax', 'taxrate', 'taxpercent', 'igst'],
  hsn: ['hsn', 'hsncode', 'hsnsac', 'saccode'],
};

const LIMITS: Partial<Record<Field, [string, number]>> = {
  name: ['Name', 160],
  sku: ['SKU', 60],
  category: ['Category', 60],
  unit: ['Unit', 20],
  hsn: ['HSN', 10],
};

export function planProductImport(cells: string[][]): ImportPlan<ProductImportRow> {
  // The same SKU twice in one file is almost always a copy-paste mistake.
  const seen = new Set<string>();
  return planRows(cells, ALIASES, (get) => {
    const row = readRow(get);
    if (typeof row === 'string') return row;
    const k = row.sku?.toLowerCase();
    if (k) {
      if (seen.has(k)) return `SKU "${row.sku}" is already used on an earlier line.`;
      seen.add(k);
    }
    return row;
  });
}

function readRow(get: CellReader<Field>): ProductImportRow | string {
  const name = get('name');
  if (!name) return 'Name is missing.';
  const long = tooLong(get, LIMITS);
  if (long) return long;

  const price = parseAmount(get('price'));
  if (price === 'invalid' || (price !== null && price < 0)) return `Price "${get('price')}" is not a valid amount.`;
  const mrp = parseAmount(get('mrp'));
  if (mrp === 'invalid' || (mrp !== null && mrp < 0)) return `MRP "${get('mrp')}" is not a valid amount.`;
  const tax = parseAmount(get('tax_rate'));
  if (tax === 'invalid' || (tax !== null && (tax < 0 || tax > 100))) {
    return `GST "${get('tax_rate')}" must be a percentage between 0 and 100.`;
  }

  return {
    sku: get('sku'),
    name,
    category: get('category'),
    unit: get('unit'),
    price,
    mrp,
    tax_rate: tax,
    hsn: get('hsn'),
  };
}
