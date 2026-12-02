import { inject, Injectable } from '@angular/core';

import type { CustomValues } from '../core/settings';
import { SUPABASE } from '../core/supabase';

import type { ImportRow } from './csv';

export interface Contact {
  id: string;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
}

export interface CustomerSummary {
  id: string;
  name: string;
  category: string | null;
  phone: string | null;
  city: string | null;
  assignedTo: string | null;
  active: boolean;
}

export interface Customer extends CustomerSummary {
  email: string | null;
  address: string | null;
  pincode: string | null;
  gstin: string | null;
  lat: number | null;
  lng: number | null;
  /** Values of the company's custom fields for customers. */
  custom: CustomValues;
  contacts: Contact[];
}

export type CustomerInput = Omit<Customer, 'id' | 'contacts'>;
export type ContactInput = Omit<Contact, 'id'>;

export interface ImportResult {
  inserted: number;
  skipped: number;
}

interface CustomerRow {
  id: string;
  name: string;
  category: string | null;
  phone: string | null;
  city: string | null;
  assigned_to: string | null;
  active: boolean;
  email?: string | null;
  address?: string | null;
  pincode?: string | null;
  gstin?: string | null;
  lat?: number | null;
  lng?: number | null;
  custom?: CustomValues | null;
  contacts?: Contact[];
}

/** How many customers the list shows at once; search narrows it down. */
export const PAGE_SIZE = 100;

const SUMMARY = 'id, name, category, phone, city, assigned_to, active';
const OFFLINE = "Can't reach the server. Check your internet connection.";

/** Keeps PostgREST filter syntax characters out of the search text. */
export function searchTerm(text: string): string {
  return text.replace(/[,()*%\\]/g, ' ').trim();
}

/** wa.me needs the number with country code and no symbols; Indian 10-digit numbers get 91. */
export function whatsappNumber(phone: string | null): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  if (digits.length === 11 && digits.startsWith('0')) return `91${digits.slice(1)}`;
  return digits.length >= 11 ? digits : null;
}

/** Google Maps directions to the customer: exact pin if we have one, otherwise the address. */
export function directionsUrl(c: Pick<Customer, 'lat' | 'lng' | 'address' | 'city' | 'name'>): string | null {
  if (c.lat !== null && c.lng !== null) return `https://www.google.com/maps/dir/?api=1&destination=${c.lat},${c.lng}`;
  const place = [c.address, c.city].filter(Boolean).join(', ');
  if (!place) return null;
  return `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(`${c.name}, ${place}`)}`;
}

@Injectable({ providedIn: 'root' })
export class CustomersService {
  private readonly supabase = inject(SUPABASE);

  /** Customers this user may see (RLS decides), optionally filtered by name, city or phone. */
  async list(search = ''): Promise<CustomerSummary[]> {
    let query = this.supabase.from('customers').select(SUMMARY).order('name').limit(PAGE_SIZE);
    const term = searchTerm(search);
    if (term) query = query.or(`name.ilike.*${term}*,city.ilike.*${term}*,phone.ilike.*${term}*`);
    const { data, error } = await query.overrideTypes<CustomerRow[], { merge: false }>();
    if (error) throw new Error('Could not load customers. Check your connection and try again.');
    return (data ?? []).map(toSummary);
  }

  async get(id: string): Promise<Customer | null> {
    const { data, error } = await this.supabase
      .from('customers')
      .select(
        `${SUMMARY}, email, address, pincode, gstin, lat, lng, custom, contacts(id, name, designation, phone, email)`,
      )
      .eq('id', id)
      .maybeSingle<CustomerRow>();
    if (error) throw new Error('Could not load this customer. Check your connection and try again.');
    if (!data) return null;
    return {
      ...toSummary(data),
      email: data.email ?? null,
      address: data.address ?? null,
      pincode: data.pincode ?? null,
      gstin: data.gstin ?? null,
      lat: data.lat ?? null,
      lng: data.lng ?? null,
      custom: data.custom ?? {},
      contacts: [...(data.contacts ?? [])].sort((a, b) => a.name.localeCompare(b.name)),
    };
  }

  /** Creates a customer and returns its id, or an error message. */
  async create(input: CustomerInput): Promise<{ id: string } | { error: string }> {
    const { data, error } = await this.supabase
      .from('customers')
      .insert(toRow(input))
      .select('id')
      .single<{ id: string }>();
    if (error) return { error: friendly(error.message) };
    return { id: data.id };
  }

  async update(id: string, input: CustomerInput): Promise<string | null> {
    const { data, error } = await this.supabase.from('customers').update(toRow(input)).eq('id', id).select('id');
    if (error) return friendly(error.message);
    return data?.length ? null : 'You do not have permission to change this customer.';
  }

  async remove(id: string): Promise<string | null> {
    const { data, error } = await this.supabase.from('customers').delete().eq('id', id).select('id');
    if (error) return friendly(error.message);
    return data?.length ? null : 'Only an admin can delete customers.';
  }

  async saveContact(customerId: string, input: ContactInput, contactId?: string): Promise<string | null> {
    const row = { ...input, customer_id: customerId };
    const { data, error } = contactId
      ? await this.supabase.from('contacts').update(row).eq('id', contactId).select('id')
      : await this.supabase.from('contacts').insert(row).select('id');
    if (error) return friendly(error.message);
    return data?.length ? null : 'You do not have permission to change this contact.';
  }

  async removeContact(contactId: string): Promise<string | null> {
    const { data, error } = await this.supabase.from('contacts').delete().eq('id', contactId).select('id');
    if (error) return friendly(error.message);
    return data?.length ? null : 'You do not have permission to remove this contact.';
  }

  /** Imports all rows in one go; nothing is saved if any row fails. */
  async import(rows: ImportRow[]): Promise<ImportResult | { error: string }> {
    const { data, error } = await this.supabase.rpc('import_customers', { p_rows: rows });
    if (error) return { error: friendly(error.message) };
    return data as ImportResult;
  }
}

function toSummary(r: CustomerRow): CustomerSummary {
  return {
    id: r.id,
    name: r.name,
    category: r.category,
    phone: r.phone,
    city: r.city,
    assignedTo: r.assigned_to,
    active: r.active,
  };
}

function toRow(c: CustomerInput) {
  return {
    name: c.name,
    category: c.category,
    phone: c.phone,
    email: c.email,
    address: c.address,
    city: c.city,
    pincode: c.pincode,
    gstin: c.gstin,
    lat: c.lat,
    lng: c.lng,
    assigned_to: c.assignedTo,
    active: c.active,
    custom: c.custom,
  };
}

/** Database messages are written for developers; translate the ones people can hit. */
export function friendly(message: string): string {
  if (/failed to fetch|network/i.test(message)) return OFFLINE;
  if (/row-level security/i.test(message)) return 'You do not have permission to do that.';
  if (/assigned person/i.test(message)) return 'The assigned rep is not an active member of your team.';
  if (/violates foreign key constraint "(visits|orders|bills|collections)/i.test(message)) {
    return 'This customer has visits, orders or bills, so it cannot be deleted. Mark it inactive instead.';
  }
  if (/only admins and managers/i.test(message)) return 'Only admins and managers can import customers.';
  return message;
}
