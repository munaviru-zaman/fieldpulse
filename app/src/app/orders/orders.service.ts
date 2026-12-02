import { inject, Injectable } from '@angular/core';

import type { AppRole } from '../core/auth.service';
import { SUPABASE } from '../core/supabase';

export type OrderStatus = 'placed' | 'confirmed' | 'dispatched' | 'delivered' | 'cancelled';

export const STATUS_LABEL: Record<OrderStatus, string> = {
  placed: 'Placed',
  confirmed: 'Confirmed',
  dispatched: 'Dispatched',
  delivered: 'Delivered',
  cancelled: 'Cancelled',
};

export interface OrderSummary {
  id: string;
  orderNo: number;
  customerId: string;
  customerName: string;
  repId: string;
  repName: string | null;
  status: OrderStatus;
  total: number;
  createdAt: string;
}

export interface OrderLine {
  name: string;
  sku: string | null;
  unit: string;
  qty: number;
  price: number;
  taxRate: number;
  lineTotal: number;
}

export interface OrderEvent {
  status: OrderStatus;
  note: string | null;
  byName: string | null;
  at: string;
}

export interface Order extends OrderSummary {
  visitId: string | null;
  subtotal: number;
  taxTotal: number;
  notes: string | null;
  lines: OrderLine[];
  events: OrderEvent[];
}

/** What the phone sends: products and quantities only. The database prices them. */
export interface CartLine {
  productId: string;
  qty: number;
}

interface OrderRow {
  id: string;
  order_no: number;
  customer_id: string;
  rep_id: string;
  status: OrderStatus;
  total: number | string;
  created_at: string;
  customers: { name: string } | null;
  profiles: { full_name: string } | null;
  visit_id?: string | null;
  subtotal?: number | string;
  tax_total?: number | string;
  notes?: string | null;
  order_items?: {
    name: string;
    sku: string | null;
    unit: string;
    qty: number | string;
    price: number | string;
    tax_rate: number | string;
    line_total: number | string;
    position: number;
  }[];
  order_events?: { status: OrderStatus; note: string | null; at: string; profiles: { full_name: string } | null }[];
}

const SUMMARY = 'id, order_no, customer_id, rep_id, status, total, created_at, customers(name), profiles(full_name)';
const DETAIL = `${SUMMARY}, visit_id, subtotal, tax_total, notes, order_items(name, sku, unit, qty, price, tax_rate, line_total, position), order_events(status, note, at, profiles(full_name))`;
const OFFLINE = "Can't reach the server. Check your internet connection.";
export const ORDER_PAGE_SIZE = 100;

/** Line and order totals, rounded the same way the database does (per line, to the paisa). */
export function cartTotals(lines: { qty: number; price: number; taxRate: number }[]): {
  subtotal: number;
  tax: number;
  total: number;
} {
  const r2 = (n: number): number => Math.round(n * 100) / 100;
  let subtotal = 0;
  let tax = 0;
  for (const l of lines) {
    const line = r2(l.qty * l.price);
    subtotal += line;
    tax += r2((line * l.taxRate) / 100);
  }
  return { subtotal: r2(subtotal), tax: r2(tax), total: r2(subtotal + tax) };
}

/** The status changes this person may make next. The database enforces the same rules. */
export function nextStatuses(status: OrderStatus, role: AppRole | null, isOwnOrder: boolean): OrderStatus[] {
  const manages = role === 'admin' || (role === 'manager' && !isOwnOrder);
  if (manages) {
    if (status === 'placed') return ['confirmed', 'cancelled'];
    if (status === 'confirmed') return ['dispatched', 'cancelled'];
    if (status === 'dispatched') return ['delivered'];
    return [];
  }
  return status === 'placed' && isOwnOrder ? ['cancelled'] : [];
}

export function friendlyOrderError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return OFFLINE;
  if (/customer not found/i.test(message)) return 'You can only order for your own customers or shops on your plan.';
  if (/at least one product/i.test(message)) return 'Add at least one product.';
  const line = /line (\d+): product not found/i.exec(message);
  if (line) return `Line ${line[1]}: that product is no longer sold. Remove it and try again.`;
  if (/give a reason/i.test(message)) return 'Give a reason for cancelling.';
  if (/cannot change an order/i.test(message)) return 'This order has already moved on. Refresh to see its status.';
  if (/only a manager or admin/i.test(message)) return 'Only your manager or admin can change this order.';
  return message;
}

@Injectable({ providedIn: 'root' })
export class OrdersService {
  private readonly supabase = inject(SUPABASE);

  /** Orders this user may see (RLS decides), newest first. */
  async list(status: OrderStatus | 'open' | 'all' = 'all', customerId?: string): Promise<OrderSummary[]> {
    let q = this.supabase
      .from('orders')
      .select(SUMMARY)
      .order('created_at', { ascending: false })
      .limit(ORDER_PAGE_SIZE);
    if (status === 'open') q = q.in('status', ['placed', 'confirmed', 'dispatched']);
    else if (status !== 'all') q = q.eq('status', status);
    if (customerId) q = q.eq('customer_id', customerId);
    const { data, error } = await q.overrideTypes<OrderRow[], { merge: false }>();
    if (error) throw new Error('Could not load orders. Check your connection and try again.');
    return (data ?? []).map(toSummary);
  }

  async get(id: string): Promise<Order | null> {
    const { data, error } = await this.supabase.from('orders').select(DETAIL).eq('id', id).maybeSingle<OrderRow>();
    if (error) throw new Error('Could not load this order. Check your connection and try again.');
    if (!data) return null;
    return {
      ...toSummary(data),
      visitId: data.visit_id ?? null,
      subtotal: Number(data.subtotal ?? 0),
      taxTotal: Number(data.tax_total ?? 0),
      notes: data.notes ?? null,
      lines: [...(data.order_items ?? [])]
        .sort((a, b) => a.position - b.position)
        .map((l) => ({
          name: l.name,
          sku: l.sku,
          unit: l.unit,
          qty: Number(l.qty),
          price: Number(l.price),
          taxRate: Number(l.tax_rate),
          lineTotal: Number(l.line_total),
        })),
      events: [...(data.order_events ?? [])]
        .sort((a, b) => a.at.localeCompare(b.at))
        .map((e) => ({ status: e.status, note: e.note, at: e.at, byName: e.profiles?.full_name || null })),
    };
  }

  async place(
    customerId: string,
    lines: CartLine[],
    visitId: string | null,
    notes: string | null,
  ): Promise<{ id: string } | { error: string }> {
    const { data, error } = await this.supabase.rpc('place_order', {
      p_customer: customerId,
      p_items: lines.map((l) => ({ product_id: l.productId, qty: l.qty })),
      p_visit: visitId,
      p_notes: notes,
    });
    if (error) return { error: friendlyOrderError(error.message) };
    return { id: data as string };
  }

  async setStatus(id: string, status: OrderStatus, note: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('set_order_status', { p_order: id, p_status: status, p_note: note });
    return error ? friendlyOrderError(error.message) : null;
  }
}

function toSummary(r: OrderRow): OrderSummary {
  return {
    id: r.id,
    orderNo: r.order_no,
    customerId: r.customer_id,
    customerName: r.customers?.name ?? 'Customer',
    repId: r.rep_id,
    repName: r.profiles?.full_name || null,
    status: r.status,
    total: Number(r.total),
    createdAt: r.created_at,
  };
}
