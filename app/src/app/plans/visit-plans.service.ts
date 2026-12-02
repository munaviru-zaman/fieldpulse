import { inject, Injectable } from '@angular/core';

import { SUPABASE } from '../core/supabase';

/** One shop on a rep's route, in visiting order. */
export interface PlanStop {
  customerId: string;
  name: string;
  category: string | null;
  address: string | null;
  city: string | null;
  phone: string | null;
  lat: number | null;
  lng: number | null;
}

export interface VisitPlan {
  id: string;
  repId: string;
  date: string;
  note: string | null;
  stops: PlanStop[];
}

/** How many stops each rep has on a day; reps without a plan are left out. */
export type DayCounts = Record<string, number>;

interface StopRow {
  sequence: number;
  customers: {
    id: string;
    name: string;
    category: string | null;
    address: string | null;
    city: string | null;
    phone: string | null;
    lat: number | null;
    lng: number | null;
  } | null;
}

interface PlanRow {
  id: string;
  rep_id: string;
  plan_date: string;
  note: string | null;
  visit_plan_items: StopRow[];
}

const PLAN =
  'id, rep_id, plan_date, note, visit_plan_items(sequence, customers(id, name, category, address, city, phone, lat, lng))';
const LOAD_ERROR = 'Could not load the visit plan. Check your connection and try again.';

/** Moves one item up (-1) or down (+1); returns a new array. */
export function move<T>(items: readonly T[], index: number, by: -1 | 1): T[] {
  const to = index + by;
  if (to < 0 || to >= items.length) return [...items];
  const out = [...items];
  [out[index], out[to]] = [out[to] as T, out[index] as T];
  return out;
}

@Injectable({ providedIn: 'root' })
export class VisitPlansService {
  private readonly supabase = inject(SUPABASE);

  /** Stop counts per rep for one day, for the reps this user may see (RLS decides). */
  async countsFor(date: string): Promise<DayCounts> {
    const { data, error } = await this.supabase
      .from('visit_plans')
      .select('rep_id, visit_plan_items(customer_id)')
      .eq('plan_date', date)
      .overrideTypes<{ rep_id: string; visit_plan_items: unknown[] }[], { merge: false }>();
    if (error) throw new Error('Could not load visit plans. Check your connection and try again.');
    return Object.fromEntries((data ?? []).map((p) => [p.rep_id, p.visit_plan_items.length]));
  }

  /** A rep's plan for a day, or null if nothing is planned. */
  async get(repId: string, date: string): Promise<VisitPlan | null> {
    const { data, error } = await this.supabase
      .from('visit_plans')
      .select(PLAN)
      .eq('rep_id', repId)
      .eq('plan_date', date)
      .maybeSingle<PlanRow>();
    if (error) throw new Error(LOAD_ERROR);
    return data ? toPlan(data) : null;
  }

  /** The rep's nearest plan before (-1) or after (+1) a day, to copy from or to look ahead to. */
  async nearest(repId: string, date: string, direction: -1 | 1): Promise<VisitPlan | null> {
    const { data, error } = await this.supabase
      .from('visit_plans')
      .select(PLAN)
      .eq('rep_id', repId)
      .filter('plan_date', direction < 0 ? 'lt' : 'gt', date)
      .order('plan_date', { ascending: direction > 0 })
      .limit(1)
      .overrideTypes<PlanRow[], { merge: false }>();
    if (error) throw new Error(LOAD_ERROR);
    const row = data?.[0];
    return row ? toPlan(row) : null;
  }

  /** Replaces the day's plan with these customers, in order. An empty list clears the day. */
  async save(repId: string, date: string, customerIds: string[], note: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('save_visit_plan', {
      p_rep: repId,
      p_date: date,
      p_customers: customerIds,
      p_note: note,
    });
    return error ? friendlyPlanError(error.message) : null;
  }
}

function toPlan(r: PlanRow): VisitPlan {
  const stops = [...r.visit_plan_items]
    .sort((a, b) => a.sequence - b.sequence)
    .flatMap((i) => (i.customers ? [i.customers] : []))
    .map((c) => ({
      customerId: c.id,
      name: c.name,
      category: c.category,
      address: c.address,
      city: c.city,
      phone: c.phone,
      lat: c.lat,
      lng: c.lng,
    }));
  return { id: r.id, repId: r.rep_id, date: r.plan_date, note: r.note, stops };
}

export function friendlyPlanError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return "Can't reach the server. Check your internet connection.";
  if (/cannot plan visits/i.test(message)) return 'You can only plan visits for reps in your team.';
  if (/active field rep/i.test(message)) return 'This person is not an active field rep.';
  if (/appears twice/i.test(message)) return 'A customer is in the plan twice.';
  if (/at most 200/i.test(message)) return 'A day can have at most 200 visits.';
  return message;
}
