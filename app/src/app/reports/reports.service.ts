import { inject, Injectable } from '@angular/core';

import { SUPABASE } from '../core/supabase';
import { addDays, isoDate } from '../plans/dates';
import { dayRange } from '../visits/visits.service';

export interface RepLine {
  repId: string;
  repName: string;
  planned: number;
  plannedDone: number;
  visits: number;
  shops: number;
  minutes: number;
  orders: number;
  orderValue: number;
  collected: number;
  pending: number;
}

export interface DayLine {
  day: string;
  visits: number;
  orders: number;
  orderValue: number;
  collected: number;
}

export interface Report {
  from: string;
  to: string;
  byRep: RepLine[];
  byDay: DayLine[];
}

export type Totals = Omit<RepLine, 'repId' | 'repName'>;

export interface DashboardStats {
  today: string;
  teamMembers: number;
  customers: number;
  products: number;
  repsInField: number;
  visitsToday: number;
  plannedToday: number;
  ordersToday: number;
  orderValueToday: number;
  ordersMonth: number;
  orderValueMonth: number;
  ordersToConfirm: number;
  collectedToday: number;
  collectionsToReview: number;
  outstanding: number;
  overdueBills: number;
  openLeads: number;
  followUpsDue: number;
}

export type RangeKey = 'today' | 'yesterday' | 'week' | 'month' | 'last30' | 'custom';

const OFFLINE = "Can't reach the server. Check your internet connection.";
const n = (v: unknown): number => Number(v ?? 0) || 0;
const camel = (k: string) => k.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase());

/** The from/to days (YYYY-MM-DD) of a preset range; weeks start on Monday. */
export function rangeFor(key: Exclude<RangeKey, 'custom'>, today: string): { from: string; to: string } {
  switch (key) {
    case 'today':
      return { from: today, to: today };
    case 'yesterday':
      return { from: addDays(today, -1), to: addDays(today, -1) };
    case 'week': {
      const [y, m, d] = today.split('-').map(Number);
      const dow = (new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).getDay() + 6) % 7;
      return { from: addDays(today, -dow), to: today };
    }
    case 'month':
      return { from: `${today.slice(0, 8)}01`, to: today };
    default:
      return { from: addDays(today, -29), to: today };
  }
}

export function totals(lines: RepLine[]): Totals {
  const t: Totals = {
    planned: 0,
    plannedDone: 0,
    visits: 0,
    shops: 0,
    minutes: 0,
    orders: 0,
    orderValue: 0,
    collected: 0,
    pending: 0,
  };
  for (const l of lines) for (const k of Object.keys(t) as (keyof Totals)[]) t[k] += l[k];
  return t;
}

/** "2 h 05 min" / "45 min". */
export function hoursMinutes(minutes: number): string {
  const h = Math.floor(minutes / 60);
  const m = Math.round(minutes % 60);
  return h ? `${h} h ${String(m).padStart(2, '0')} min` : `${m} min`;
}

/** One CSV cell: quoted when needed; formulas defused so Excel doesn't run them. */
export function csvCell(value: unknown): string {
  let s = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(s) && !/^-?\d+(\.\d+)?$/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

export function toCsv(header: string[], rows: unknown[][]): string {
  return [header, ...rows].map((r) => r.map(csvCell).join(',')).join('\r\n') + '\r\n';
}

export function repCsv(r: Report): string {
  return toCsv(
    [
      'Rep',
      'Planned',
      'Planned visited',
      'Visits',
      'Shops',
      'Minutes in shops',
      'Orders',
      'Order value',
      'Collected (approved)',
      'Waiting for approval',
    ],
    r.byRep.map((l) => [
      l.repName,
      l.planned,
      l.plannedDone,
      l.visits,
      l.shops,
      l.minutes,
      l.orders,
      l.orderValue,
      l.collected,
      l.pending,
    ]),
  );
}

export function dayCsv(r: Report): string {
  return toCsv(
    ['Date', 'Visits', 'Orders', 'Order value', 'Collected (approved)'],
    r.byDay.map((d) => [d.day, d.visits, d.orders, d.orderValue, d.collected]),
  );
}

/** Hands a CSV to the person: Excel opens UTF-8 with the byte-order mark (₹ and Indian names survive). */
export function downloadCsv(fileName: string, csv: string): void {
  const url = URL.createObjectURL(new Blob(['﻿', csv], { type: 'text/csv;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

@Injectable({ providedIn: 'root' })
export class ReportsService {
  private readonly supabase = inject(SUPABASE);

  async report(from: string, to: string, repId: string | null): Promise<Report> {
    const { data, error } = await this.supabase.rpc('report', { p_from: from, p_to: to, p_rep: repId });
    if (error) {
      if (/failed to fetch|network/i.test(error.message)) throw new Error(OFFLINE);
      if (/one year/i.test(error.message)) throw new Error('A report can cover one year at most.');
      if (/start date/i.test(error.message)) throw new Error('Pick a start date on or before the end date.');
      throw new Error('Could not load the report. Try again.');
    }
    const r = data as {
      from: string;
      to: string;
      by_rep: Record<string, unknown>[];
      by_day: Record<string, unknown>[];
    };
    return {
      from: r.from,
      to: r.to,
      byRep: r.by_rep.map((l) => ({
        repId: String(l['rep_id']),
        repName: String(l['rep_name']),
        planned: n(l['planned']),
        plannedDone: n(l['planned_done']),
        visits: n(l['visits']),
        shops: n(l['shops']),
        minutes: n(l['minutes']),
        orders: n(l['orders']),
        orderValue: n(l['order_value']),
        collected: n(l['collected']),
        pending: n(l['pending']),
      })),
      byDay: r.by_day.map((d) => ({
        day: String(d['day']),
        visits: n(d['visits']),
        orders: n(d['orders']),
        orderValue: n(d['order_value']),
        collected: n(d['collected']),
      })),
    };
  }

  async stats(): Promise<DashboardStats> {
    const { data, error } = await this.supabase.rpc('dashboard_stats');
    if (error)
      throw new Error(/failed to fetch|network/i.test(error.message) ? OFFLINE : 'Could not load the numbers.');
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(data as Record<string, unknown>)) out[camel(k)] = k === 'today' ? v : n(v);
    return out as unknown as DashboardStats;
  }

  /** Every visit in the range, one line each, for a CSV. */
  async visitsCsv(from: string, to: string, repId: string | null): Promise<string> {
    const start = dayRange(from).from;
    const end = dayRange(to).to;
    let q = this.supabase
      .from('visits')
      .select('check_in_at, check_out_at, outcome, notes, profiles(full_name), customers(name)')
      .gte('check_in_at', start)
      .lt('check_in_at', end)
      .order('check_in_at')
      .limit(5000);
    if (repId) q = q.eq('rep_id', repId);
    const { data, error } = await q.overrideTypes<
      {
        check_in_at: string;
        check_out_at: string | null;
        outcome: string | null;
        notes: string | null;
        profiles: { full_name: string } | null;
        customers: { name: string } | null;
      }[],
      { merge: false }
    >();
    if (error) throw new Error('Could not export visits. Try again.');
    return toCsv(
      ['Date', 'Check in', 'Check out', 'Minutes', 'Rep', 'Customer', 'Outcome', 'Notes'],
      (data ?? []).map((v) => [
        isoDate(new Date(v.check_in_at)),
        timeOf(v.check_in_at),
        v.check_out_at ? timeOf(v.check_out_at) : '',
        v.check_out_at ? Math.round((Date.parse(v.check_out_at) - Date.parse(v.check_in_at)) / 60000) : '',
        v.profiles?.full_name ?? '',
        v.customers?.name ?? '',
        v.outcome ?? '',
        v.notes ?? '',
      ]),
    );
  }

  async ordersCsv(from: string, to: string, repId: string | null): Promise<string> {
    let q = this.supabase
      .from('orders')
      .select(
        'order_no, created_at, status, subtotal, tax_total, total, rep:profiles!orders_rep_id_fkey(full_name), customers(name)',
      )
      .gte('created_at', dayRange(from).from)
      .lt('created_at', dayRange(to).to)
      .order('created_at')
      .limit(5000);
    if (repId) q = q.eq('rep_id', repId);
    const { data, error } = await q.overrideTypes<
      {
        order_no: number;
        created_at: string;
        status: string;
        subtotal: number;
        tax_total: number;
        total: number;
        rep: { full_name: string } | null;
        customers: { name: string } | null;
      }[],
      { merge: false }
    >();
    if (error) throw new Error('Could not export orders. Try again.');
    return toCsv(
      ['Order no', 'Date', 'Rep', 'Customer', 'Status', 'Before tax', 'Tax', 'Total'],
      (data ?? []).map((o) => [
        o.order_no,
        isoDate(new Date(o.created_at)),
        o.rep?.full_name ?? '',
        o.customers?.name ?? '',
        o.status,
        Number(o.subtotal),
        Number(o.tax_total),
        Number(o.total),
      ]),
    );
  }

  async collectionsCsv(from: string, to: string, repId: string | null): Promise<string> {
    let q = this.supabase
      .from('collections')
      .select(
        'created_at, amount, method, reference, status, review_note, bills(bill_no), customers(name), rep:profiles!collections_rep_id_fkey(full_name)',
      )
      .gte('created_at', dayRange(from).from)
      .lt('created_at', dayRange(to).to)
      .order('created_at')
      .limit(5000);
    if (repId) q = q.eq('rep_id', repId);
    const { data, error } = await q.overrideTypes<
      {
        created_at: string;
        amount: number;
        method: string;
        reference: string | null;
        status: string;
        review_note: string | null;
        bills: { bill_no: string } | null;
        customers: { name: string } | null;
        rep: { full_name: string } | null;
      }[],
      { merge: false }
    >();
    if (error) throw new Error('Could not export collections. Try again.');
    return toCsv(
      ['Date', 'Rep', 'Customer', 'Bill', 'Amount', 'Method', 'Reference', 'Status', 'Review note'],
      (data ?? []).map((c) => [
        isoDate(new Date(c.created_at)),
        c.rep?.full_name ?? '',
        c.customers?.name ?? '',
        c.bills?.bill_no ?? '',
        Number(c.amount),
        c.method,
        c.reference ?? '',
        c.status,
        c.review_note ?? '',
      ]),
    );
  }
}

function timeOf(at: string): string {
  const d = new Date(at);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
}
