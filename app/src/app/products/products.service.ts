import { inject, Injectable } from '@angular/core';

import { SUPABASE } from '../core/supabase';

import type { ProductImportRow } from './csv';

export interface Product {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  unit: string;
  price: number;
  mrp: number | null;
  taxRate: number;
  hsn: string | null;
  active: boolean;
}

export type ProductInput = Omit<Product, 'id'>;

interface ProductRow {
  id: string;
  sku: string | null;
  name: string;
  category: string | null;
  unit: string;
  price: number | string;
  mrp: number | string | null;
  tax_rate: number | string;
  hsn: string | null;
  active: boolean;
}

export const PRODUCT_PAGE_SIZE = 200;
const COLUMNS = 'id, sku, name, category, unit, price, mrp, tax_rate, hsn, active';

const money = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR' });

/** "₹1,250.50". The company currency setting arrives with Settings (step 13); INR until then. */
export function formatPrice(amount: number): string {
  return money.format(amount);
}

/** Price including tax, e.g. 100 at 18% → 118. */
export function priceWithTax(p: Pick<Product, 'price' | 'taxRate'>): number {
  return Math.round(p.price * (100 + p.taxRate)) / 100;
}

export function productSearch(text: string): string {
  return text.replace(/[,()*%\\]/g, ' ').trim();
}

@Injectable({ providedIn: 'root' })
export class ProductsService {
  private readonly supabase = inject(SUPABASE);

  /** The catalogue, optionally filtered by name or SKU. Reps only need active products. */
  async list(search = '', includeInactive = false): Promise<Product[]> {
    let query = this.supabase.from('products').select(COLUMNS).order('name').limit(PRODUCT_PAGE_SIZE);
    if (!includeInactive) query = query.eq('active', true);
    const term = productSearch(search);
    if (term) query = query.or(`name.ilike.*${term}*,sku.ilike.*${term}*`);
    const { data, error } = await query.overrideTypes<ProductRow[], { merge: false }>();
    if (error) throw new Error('Could not load products. Check your connection and try again.');
    return (data ?? []).map(toProduct);
  }

  async create(input: ProductInput): Promise<string | null> {
    const { error } = await this.supabase.from('products').insert(toRow(input));
    return error ? friendlyProductError(error.message) : null;
  }

  async update(id: string, input: ProductInput): Promise<string | null> {
    const { data, error } = await this.supabase.from('products').update(toRow(input)).eq('id', id).select('id');
    if (error) return friendlyProductError(error.message);
    return data?.length ? null : 'You do not have permission to change products.';
  }

  async remove(id: string): Promise<string | null> {
    const { data, error } = await this.supabase.from('products').delete().eq('id', id).select('id');
    if (error) return friendlyProductError(error.message);
    return data?.length ? null : 'Only an admin can delete products.';
  }

  async import(rows: ProductImportRow[]): Promise<{ inserted: number; updated: number } | { error: string }> {
    const { data, error } = await this.supabase.rpc('import_products', { p_rows: rows });
    if (error) return { error: friendlyProductError(error.message) };
    return data as { inserted: number; updated: number };
  }
}

function toProduct(r: ProductRow): Product {
  return {
    id: r.id,
    sku: r.sku,
    name: r.name,
    category: r.category,
    unit: r.unit,
    price: Number(r.price),
    mrp: r.mrp === null ? null : Number(r.mrp),
    taxRate: Number(r.tax_rate),
    hsn: r.hsn,
    active: r.active,
  };
}

function toRow(p: ProductInput) {
  return {
    sku: p.sku,
    name: p.name,
    category: p.category,
    unit: p.unit,
    price: p.price,
    mrp: p.mrp,
    tax_rate: p.taxRate,
    hsn: p.hsn,
    active: p.active,
  };
}

export function friendlyProductError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return "Can't reach the server. Check your internet connection.";
  if (/duplicate key|products_company_sku/i.test(message)) return 'Another product already uses this SKU.';
  if (/row-level security/i.test(message)) return 'You do not have permission to do that.';
  if (/only admins and managers/i.test(message)) return 'Only admins and managers can import products.';
  return message;
}
