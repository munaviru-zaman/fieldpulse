import { inject, Injectable } from '@angular/core';

import type { AppRole } from '../core/auth.service';
import type { CustomValues } from '../core/settings';
import { SUPABASE } from '../core/supabase';
import type { TeamMember } from '../team/team.service';

export const LEAD_STAGES = ['new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost'] as const;
export type LeadStage = (typeof LEAD_STAGES)[number];

/** The stages a person can pick; "won" comes only from converting to a customer. */
export const OPEN_STAGES: LeadStage[] = ['new', 'contacted', 'qualified', 'proposal', 'negotiation'];

export const STAGE_LABEL: Record<LeadStage, string> = {
  new: 'New',
  contacted: 'Contacted',
  qualified: 'Qualified',
  proposal: 'Proposal sent',
  negotiation: 'Negotiation',
  won: 'Won',
  lost: 'Lost',
};

/** Stages that are part of the deal step and need a deal value. */
export const DEAL_STAGES: LeadStage[] = ['proposal', 'negotiation'];

/** The built-in stage names with the company's own names (from Settings) on top. */
export function stageLabels(own: Partial<Record<LeadStage, string>>): Record<LeadStage, string> {
  const out = { ...STAGE_LABEL };
  for (const s of LEAD_STAGES) if (own[s]?.trim()) out[s] = own[s].trim();
  return out;
}

export type ActivityKind =
  'created' | 'note' | 'call' | 'meeting' | 'whatsapp' | 'status' | 'deal' | 'assigned' | 'converted';
export type LoggableKind = 'call' | 'meeting' | 'whatsapp' | 'note';
export const LOG_KINDS: { kind: LoggableKind; label: string }[] = [
  { kind: 'call', label: 'Call' },
  { kind: 'meeting', label: 'Meeting' },
  { kind: 'whatsapp', label: 'WhatsApp' },
  { kind: 'note', label: 'Note' },
];

export type LeadFilter = 'open' | 'won' | 'lost';

export interface Lead {
  id: string;
  name: string;
  business: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  status: LeadStage;
  ownerId: string | null;
  ownerName: string | null;
  dealValue: number | null;
  expectedClose: string | null;
  nextFollowUp: string | null;
  lostReason: string | null;
  customerId: string | null;
  custom: CustomValues;
  createdAt: string;
  updatedAt: string;
}

export interface LeadInput {
  name: string;
  business: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  ownerId: string | null;
  custom: CustomValues;
}

export interface LeadActivity {
  id: string;
  kind: ActivityKind;
  body: string | null;
  fromStatus: LeadStage | null;
  toStatus: LeadStage | null;
  actorName: string | null;
  createdAt: string;
}

interface LeadRow {
  id: string;
  name: string;
  business: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  status: LeadStage;
  owner_id: string | null;
  deal_value: number | string | null;
  expected_close: string | null;
  next_follow_up: string | null;
  lost_reason: string | null;
  converted_customer_id: string | null;
  custom: CustomValues | null;
  created_at: string;
  updated_at: string;
  owner: { full_name: string } | null;
}

interface ActivityRow {
  id: string;
  kind: ActivityKind;
  body: string | null;
  from_status: LeadStage | null;
  to_status: LeadStage | null;
  created_at: string;
  actor: { full_name: string } | null;
}

const OFFLINE = "Can't reach the server. Check your internet connection.";
const LEAD_SELECT =
  'id, name, business, phone, email, city, source, notes, status, owner_id, deal_value, expected_close, next_follow_up, lost_reason, converted_customer_id, custom, created_at, updated_at, owner:profiles!leads_owner_id_fkey(full_name)';
const ACTIVITY_SELECT =
  'id, kind, body, from_status, to_status, created_at, actor:profiles!lead_activities_actor_id_fkey(full_name)';
export const LEAD_PAGE_SIZE = 200;

function toLead(r: LeadRow): Lead {
  return {
    id: r.id,
    name: r.name,
    business: r.business,
    phone: r.phone,
    email: r.email,
    city: r.city,
    source: r.source,
    notes: r.notes,
    status: r.status,
    ownerId: r.owner_id,
    ownerName: r.owner?.full_name || null,
    dealValue: r.deal_value === null ? null : Number(r.deal_value),
    expectedClose: r.expected_close,
    nextFollowUp: r.next_follow_up,
    lostReason: r.lost_reason,
    customerId: r.converted_customer_id,
    custom: r.custom ?? {},
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

/**
 * Open leads first by follow-up date (overdue and today on top, no date last), then newest.
 * Closed leads: most recently changed first.
 */
export function sortLeads(leads: Lead[]): Lead[] {
  return [...leads].sort((a, b) => {
    const fa = a.nextFollowUp ?? '9999-12-31';
    const fb = b.nextFollowUp ?? '9999-12-31';
    if (fa !== fb) return fa < fb ? -1 : 1;
    return a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0;
  });
}

/** "overdue" | "today" | null for an open lead's follow-up date. `today` is YYYY-MM-DD. */
export function followUpState(lead: Pick<Lead, 'nextFollowUp' | 'status'>, today: string): 'overdue' | 'today' | null {
  if (!lead.nextFollowUp || lead.status === 'won' || lead.status === 'lost') return null;
  if (lead.nextFollowUp < today) return 'overdue';
  return lead.nextFollowUp === today ? 'today' : null;
}

/** Sum of deal values on open leads. */
export function pipelineValue(leads: Lead[]): number {
  return leads.filter((l) => l.status !== 'won' && l.status !== 'lost').reduce((s, l) => s + (l.dealValue ?? 0), 0);
}

/** People a lead can be given to by this person; the database enforces the same rule. */
export function ownerChoices(role: AppRole | null, myId: string | null, team: TeamMember[]): TeamMember[] {
  const active = team.filter((m) => m.active);
  if (role === 'admin') return active;
  if (role === 'manager') return active.filter((m) => m.userId === myId || m.managerId === myId);
  return [];
}

/** Checks a stage change before sending; returns the problem or null. */
export function stageProblem(lead: Pick<Lead, 'status' | 'dealValue'>, to: LeadStage): string | null {
  if (lead.status === 'won') return 'This lead is already a customer.';
  if (to === 'won') return 'Convert the lead to a customer to mark it won.';
  if (DEAL_STAGES.includes(to) && lead.dealValue === null) return 'Add the deal value first.';
  return null;
}

export function friendlyLeadError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return OFFLINE;
  const lead = /the lead "(.+)" already has this phone number/i.exec(message);
  if (lead) return `${lead[1]} is already a lead with this phone number.`;
  const cust = /"(.+)" is already a customer with this phone number/i.exec(message);
  if (cust) return `${cust[1]} is already a customer with this phone number.`;
  if (/another rep already has a lead/i.test(message))
    return 'Another rep already has a lead with this phone number. Ask your manager.';
  if (/a customer already has this phone/i.test(message)) return 'A customer already has this phone number.';
  if (/add the person's name/i.test(message)) return "Add the person's name.";
  if (/add the deal value first/i.test(message)) return 'Add the deal value first.';
  if (/say why the lead was lost/i.test(message)) return 'Say why the lead was lost.';
  if (/reopen the lead/i.test(message)) return 'Reopen the lead before converting it.';
  if (/already a customer/i.test(message)) return 'This lead is already a customer.';
  if (/lead is closed/i.test(message)) return 'This lead is closed. Reopen it first.';
  if (/in the past/i.test(message)) return 'Pick today or a later date.';
  if (/your own team/i.test(message)) return 'You can only give leads to yourself or your own team.';
  if (/not an active member/i.test(message)) return 'That person is no longer active in your company.';
  if (/lead not found/i.test(message)) return 'This lead is not yours or was removed.';
  if (/deal value must be more than 0/i.test(message)) return 'Enter a deal value more than 0.';
  if (/write the note/i.test(message)) return 'Write the note.';
  return message;
}

@Injectable({ providedIn: 'root' })
export class LeadsService {
  private readonly supabase = inject(SUPABASE);

  async list(filter: LeadFilter): Promise<Lead[]> {
    let q = this.supabase.from('leads').select(LEAD_SELECT).limit(LEAD_PAGE_SIZE);
    q = filter === 'open' ? q.not('status', 'in', '(won,lost)') : q.eq('status', filter);
    const { data, error } = await q
      .order('updated_at', { ascending: false })
      .overrideTypes<LeadRow[], { merge: false }>();
    if (error) throw new Error('Could not load leads. Check your connection and try again.');
    return sortLeads((data ?? []).map(toLead));
  }

  async get(id: string): Promise<Lead | null> {
    const { data, error } = await this.supabase
      .from('leads')
      .select(LEAD_SELECT)
      .eq('id', id)
      .maybeSingle()
      .overrideTypes<LeadRow, { merge: false }>();
    if (error) throw new Error('Could not load this lead. Check your connection and try again.');
    return data ? toLead(data) : null;
  }

  /** The Lead 360 timeline, newest first. */
  async timeline(id: string): Promise<LeadActivity[]> {
    const { data, error } = await this.supabase
      .from('lead_activities')
      .select(ACTIVITY_SELECT)
      .eq('lead_id', id)
      .order('created_at', { ascending: false })
      .limit(200)
      .overrideTypes<ActivityRow[], { merge: false }>();
    if (error) throw new Error('Could not load the timeline.');
    return (data ?? []).map((a) => ({
      id: a.id,
      kind: a.kind,
      body: a.body,
      fromStatus: a.from_status,
      toStatus: a.to_status,
      actorName: a.actor?.full_name || null,
      createdAt: a.created_at,
    }));
  }

  /** Adds (id null) or edits a lead. Returns the id, or a message to show. */
  async save(id: string | null, input: LeadInput): Promise<{ id: string } | { error: string }> {
    const { data, error } = await this.supabase.rpc('save_lead', {
      p_id: id,
      p_name: input.name,
      p_business: input.business,
      p_phone: input.phone,
      p_email: input.email,
      p_city: input.city,
      p_source: input.source,
      p_notes: input.notes,
      p_owner: input.ownerId,
      p_custom: input.custom,
    });
    return error ? { error: friendlyLeadError(error.message) } : { id: data as string };
  }

  async setStage(id: string, stage: LeadStage, note: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('set_lead_status', { p_lead: id, p_status: stage, p_note: note });
    return error ? friendlyLeadError(error.message) : null;
  }

  async setDeal(id: string, value: number, expectedClose: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('set_lead_deal', {
      p_lead: id,
      p_value: value,
      p_expected_close: expectedClose,
    });
    return error ? friendlyLeadError(error.message) : null;
  }

  async log(id: string, kind: LoggableKind, body: string | null, nextFollowUp: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('add_lead_activity', {
      p_lead: id,
      p_kind: kind,
      p_body: body,
      p_next_follow_up: nextFollowUp,
    });
    return error ? friendlyLeadError(error.message) : null;
  }

  /** Makes the lead a customer; returns the new customer's id. */
  async convert(id: string): Promise<{ customerId: string } | { error: string }> {
    const { data, error } = await this.supabase.rpc('convert_lead', { p_lead: id });
    return error ? { error: friendlyLeadError(error.message) } : { customerId: data as string };
  }
}
