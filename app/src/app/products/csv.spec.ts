import { parseAmount, parseCsv } from '../core/csv';

import { planProductImport, PRODUCT_TEMPLATE } from './csv';
import { formatPrice, friendlyProductError, priceWithTax } from './products.service';

describe('parseAmount', () => {
  it('reads spreadsheet-style amounts', () => {
    expect(parseAmount('1,250.50')).toBe(1250.5);
    expect(parseAmount('₹ 99')).toBe(99);
    expect(parseAmount('Rs. 40')).toBe(40);
    expect(parseAmount('18%')).toBe(18);
    expect(parseAmount(null)).toBeNull();
    expect(parseAmount('abc')).toBe('invalid');
  });
});

describe('planProductImport', () => {
  it('reads the template', () => {
    const plan = planProductImport(parseCsv(PRODUCT_TEMPLATE));
    expect(plan.problems).toEqual([]);
    expect(plan.rows[0]).toEqual({
      sku: 'SOAP-100',
      name: 'Neem Soap 100g',
      category: 'Personal care',
      unit: 'pcs',
      price: 32.5,
      mrp: 40,
      tax_rate: 18,
      hsn: '3401',
    });
  });

  it('understands distributor price-list headers and leaves missing values empty', () => {
    const plan = planProductImport(parseCsv('Item Code,Item Name,UOM,Rate\nA1,Biscuits,box,"1,200"'));
    expect(plan.rows[0]).toEqual({
      sku: 'A1',
      name: 'Biscuits',
      category: null,
      unit: 'box',
      price: 1200,
      mrp: null,
      tax_rate: null,
      hsn: null,
    });
  });

  it('reports bad amounts and repeated SKUs by line', () => {
    const csv = ['SKU,Name,Price,GST', 'A,Good,10,5', 'B,Bad price,ten,5', 'C,Bad tax,10,180', 'a,Again,10,5'].join(
      '\n',
    );
    const plan = planProductImport(parseCsv(csv));
    expect(plan.rows.map((r) => r.name)).toEqual(['Good']);
    expect(plan.problems).toEqual([
      { line: 3, message: 'Price "ten" is not a valid amount.' },
      { line: 4, message: 'GST "180" must be a percentage between 0 and 100.' },
      { line: 5, message: 'SKU "a" is already used on an earlier line.' },
    ]);
  });
});

describe('product helpers', () => {
  it('formats rupees the Indian way and adds tax', () => {
    expect(formatPrice(125000.5)).toBe('₹1,25,000.50');
    expect(priceWithTax({ price: 100, taxRate: 18 })).toBe(118);
    expect(friendlyProductError('duplicate key value violates unique constraint "products_company_sku_idx"')).toBe(
      'Another product already uses this SKU.',
    );
  });
});
