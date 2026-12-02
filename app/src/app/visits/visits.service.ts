import { inject, Injectable } from '@angular/core';

import { AuthService } from '../core/auth.service';
import type { CustomValues } from '../core/settings';
import { SUPABASE } from '../core/supabase';
import { addDays } from '../plans/dates';

import type { GeoPoint } from './geo';

export interface Visit {
  id: string;
  repId: string;
  repName: string | null;
  customerId: string;
  customerName: string;
  customerLat: number | null;
  customerLng: number | null;
  planned: boolean;
  checkInAt: string;
  checkIn: { lat: number; lng: number } | null;
  checkInAccuracy: number | null;
  checkOutAt: string | null;
  outcome: string | null;
  notes: string | null;
  photoPath: string | null;
  custom: CustomValues;
}

interface VisitRow {
  id: string;
  rep_id: string;
  customer_id: string;
  plan_item_id: string | null;
  check_in_at: string;
  check_in_lat: number | null;
  check_in_lng: number | null;
  check_in_accuracy: number | null;
  check_out_at: string | null;
  outcome: string | null;
  notes: string | null;
  photo_path: string | null;
  custom: CustomValues | null;
  customers: { name: string; lat: number | null; lng: number | null } | null;
  profiles: { full_name: string } | null;
}

const VISIT =
  'id, rep_id, customer_id, plan_item_id, check_in_at, check_in_lat, check_in_lng, check_in_accuracy, check_out_at, outcome, notes, photo_path, custom, customers(name, lat, lng), profiles(full_name)';
const OFFLINE = "Can't reach the server. Check your internet connection.";
const BUCKET = 'visit-photos';

/** Start and end of a calendar day on this phone, as UTC timestamps for the database. */
export function dayRange(date: string): { from: string; to: string } {
  const start = (iso: string): string => {
    const [y, m, d] = iso.split('-').map(Number);
    return new Date(y ?? 1970, (m ?? 1) - 1, d ?? 1).toISOString();
  };
  return { from: start(date), to: start(addDays(date, 1)) };
}

/** "10:42" style local time. */
export function clockTime(at: string): string {
  return new Intl.DateTimeFormat('en-IN', { hour: 'numeric', minute: '2-digit' }).format(new Date(at));
}

/** "1 h 5 min" between two timestamps (or until now). */
export function duration(from: string, to: string | null, now: Date = new Date()): string {
  const mins = Math.max(0, Math.round(((to ? new Date(to) : now).getTime() - new Date(from).getTime()) / 60000));
  if (mins < 60) return `${mins} min`;
  return `${Math.floor(mins / 60)} h ${mins % 60} min`;
}

export function friendlyVisitError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return OFFLINE;
  const open = /already checked in at (.+)$/i.exec(message);
  if (open) return `You are still checked in at ${open[1]}. Check out there first.`;
  if (/customer not found/i.test(message)) return 'You can only check in at your own customers or shops on your plan.';
  if (/no open visit/i.test(message)) return 'This visit is already checked out.';
  if (/choose an outcome/i.test(message)) return 'Choose how the visit went.';
  if (/photo is required/i.test(message)) return 'Your company needs a photo for every visit. Add one.';
  if (/one of the visit outcomes/i.test(message)) return 'That outcome is no longer in the list. Choose another.';
  if (/photo must be/i.test(message)) return 'The photo could not be saved. Take it again.';
  return message;
}

/** Shrinks a camera photo to at most 1280 px on the long side as JPEG, to save the rep's mobile data. */
export async function shrinkPhoto(file: Blob, maxSide = 1280): Promise<Blob> {
  const bitmap = await createImageBitmap(file);
  const scale = Math.min(1, maxSide / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(bitmap.width * scale);
  canvas.height = Math.round(bitmap.height * scale);
  canvas.getContext('2d')?.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  bitmap.close();
  return new Promise((resolve, reject) =>
    canvas.toBlob((b) => (b ? resolve(b) : reject(new Error('Could not read the photo.'))), 'image/jpeg', 0.8),
  );
}

@Injectable({ providedIn: 'root' })
export class VisitsService {
  private readonly supabase = inject(SUPABASE);
  private readonly auth = inject(AuthService);

  /** The signed-in person's open visit, if they are checked in somewhere. */
  async current(): Promise<Visit | null> {
    const me = this.auth.profile()?.userId;
    if (!me) return null;
    const { data, error } = await this.supabase
      .from('visits')
      .select(VISIT)
      .eq('rep_id', me)
      .is('check_out_at', null)
      .maybeSingle<VisitRow>();
    if (error) throw new Error('Could not load your visit. Check your connection and try again.');
    return data ? toVisit(data) : null;
  }

  /** Latest visits to one customer (only the ones this user may see). */
  async forCustomer(customerId: string, limit = 10): Promise<Visit[]> {
    const { data, error } = await this.supabase
      .from('visits')
      .select(VISIT)
      .eq('customer_id', customerId)
      .order('check_in_at', { ascending: false })
      .limit(limit)
      .overrideTypes<VisitRow[], { merge: false }>();
    if (error) throw new Error('Could not load visits. Check your connection and try again.');
    return (data ?? []).map(toVisit);
  }

  /** Everything a person did on one day, in order. */
  async forRepDay(repId: string, date: string): Promise<Visit[]> {
    const { from, to } = dayRange(date);
    const { data, error } = await this.supabase
      .from('visits')
      .select(VISIT)
      .eq('rep_id', repId)
      .gte('check_in_at', from)
      .lt('check_in_at', to)
      .order('check_in_at')
      .overrideTypes<VisitRow[], { merge: false }>();
    if (error) throw new Error('Could not load visits. Check your connection and try again.');
    return (data ?? []).map(toVisit);
  }

  /** Visits per person on a day, for the people this user may see. */
  async byRep(date: string): Promise<Record<string, Visit[]>> {
    const { from, to } = dayRange(date);
    const { data, error } = await this.supabase
      .from('visits')
      .select(VISIT)
      .gte('check_in_at', from)
      .lt('check_in_at', to)
      .order('check_in_at')
      .overrideTypes<VisitRow[], { merge: false }>();
    if (error) throw new Error('Could not load visits. Check your connection and try again.');
    const out: Record<string, Visit[]> = {};
    for (const v of (data ?? []).map(toVisit)) (out[v.repId] ??= []).push(v);
    return out;
  }

  async checkIn(customerId: string, at: GeoPoint | null): Promise<{ id: string } | { error: string }> {
    const { data, error } = await this.supabase.rpc('check_in', {
      p_customer: customerId,
      p_lat: at?.lat ?? null,
      p_lng: at?.lng ?? null,
      p_accuracy: at?.accuracy ?? null,
    });
    if (error) return { error: friendlyVisitError(error.message) };
    return { id: data as string };
  }

  /** Uploads the photo (if any) into the person's own folder, then closes the visit. */
  async checkOut(
    visitId: string,
    input: { outcome: string; notes: string | null; photo: Blob | null; custom?: CustomValues | null },
    at: GeoPoint | null,
  ): Promise<string | null> {
    const profile = this.auth.profile();
    if (!profile) return 'You are signed out. Sign in again.';
    let photoPath: string | null = null;
    if (input.photo) {
      photoPath = `${profile.companyId}/${profile.userId}/${visitId}.jpg`;
      const { error } = await this.supabase.storage
        .from(BUCKET)
        .upload(photoPath, input.photo, { contentType: 'image/jpeg', upsert: false });
      if (error && !/exists/i.test(error.message)) {
        return /fetch|network/i.test(error.message) ? OFFLINE : 'The photo could not be uploaded. Try again.';
      }
    }
    const { error } = await this.supabase.rpc('check_out', {
      p_visit: visitId,
      p_outcome: input.outcome,
      p_notes: input.notes,
      p_photo_path: photoPath,
      p_lat: at?.lat ?? null,
      p_lng: at?.lng ?? null,
      p_accuracy: at?.accuracy ?? null,
      p_custom: input.custom ?? null,
    });
    return error ? friendlyVisitError(error.message) : null;
  }

  /** A short-lived link to view a visit photo. */
  async photoUrl(path: string): Promise<string | null> {
    const { data, error } = await this.supabase.storage.from(BUCKET).createSignedUrl(path, 3600);
    return error ? null : data.signedUrl;
  }
}

function toVisit(r: VisitRow): Visit {
  return {
    id: r.id,
    repId: r.rep_id,
    repName: r.profiles?.full_name || null,
    customerId: r.customer_id,
    customerName: r.customers?.name ?? 'Customer',
    customerLat: r.customers?.lat ?? null,
    customerLng: r.customers?.lng ?? null,
    planned: r.plan_item_id !== null,
    checkInAt: r.check_in_at,
    checkIn: r.check_in_lat !== null && r.check_in_lng !== null ? { lat: r.check_in_lat, lng: r.check_in_lng } : null,
    checkInAccuracy: r.check_in_accuracy,
    checkOutAt: r.check_out_at,
    outcome: r.outcome,
    notes: r.notes,
    photoPath: r.photo_path,
    custom: r.custom ?? {},
  };
}
