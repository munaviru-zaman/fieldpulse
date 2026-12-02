import { inject, Injectable } from '@angular/core';

import { SUPABASE } from '../core/supabase';

export type SuggestionStatus = 'pending' | 'approved' | 'sent' | 'rejected' | 'expired';
export type AgentKey = 'visit_followup' | 'beat_planner' | 'ai_wording';

export interface Followup {
  id: string;
  visitId: string;
  repId: string;
  repName: string | null;
  customerId: string;
  customerName: string;
  summary: string;
  message: string;
  sentMessage: string | null;
  phone: string | null;
  aiWritten: boolean;
  status: SuggestionStatus;
  createdAt: string;
  decidedAt: string | null;
}

export interface PlanStop {
  customerId: string;
  name: string;
  reasons: string[];
  score: number;
  lat: number | null;
  lng: number | null;
}

export interface BeatPlan {
  id: string;
  repId: string;
  repName: string;
  forDate: string;
  stops: PlanStop[];
  replacesPlan: boolean;
  status: SuggestionStatus;
  note: string | null;
  createdAt: string;
}

export interface AgentConfig {
  enabled: boolean;
  options: Record<string, number>;
}

export interface AgentOverview {
  visit_followup: AgentConfig;
  beat_planner: AgentConfig & { options: { max_stops: number; revisit_days: number } };
  ai_wording: AgentConfig & { options: { monthly_cap_inr: number }; spent_this_month: number };
}

export interface AgentRun {
  id: string;
  agent: string;
  trigger: string;
  status: 'ok' | 'skipped' | 'error';
  items: number;
  costInr: number;
  summary: string | null;
  startedAt: string;
}

export interface AuditEntry {
  id: number;
  actorName: string | null;
  actorKind: 'user' | 'agent';
  action: string;
  at: string;
}

interface SuggestionRow {
  id: string;
  kind: 'visit_followup' | 'beat_plan';
  rep_id: string;
  visit_id: string | null;
  customer_id: string | null;
  for_date: string | null;
  payload: Record<string, unknown>;
  ai_written: boolean;
  status: SuggestionStatus;
  note: string | null;
  created_at: string;
  decided_at: string | null;
  rep: { full_name: string } | null;
}

const OFFLINE = "Can't reach the server. Check your internet connection.";
const SELECT =
  'id, kind, rep_id, visit_id, customer_id, for_date, payload, ai_written, status, note, created_at, decided_at, rep:profiles!agent_suggestions_rep_id_fkey(full_name)';
const str = (v: unknown): string | null => (typeof v === 'string' && v ? v : null);

function toFollowup(r: SuggestionRow): Followup {
  const p = r.payload;
  return {
    id: r.id,
    visitId: r.visit_id ?? '',
    repId: r.rep_id,
    repName: r.rep?.full_name || null,
    customerId: r.customer_id ?? '',
    customerName: str(p['customer_name']) ?? '',
    summary: str(p['summary']) ?? '',
    message: str(p['message']) ?? '',
    sentMessage: str(p['sent_message']),
    phone: str(p['phone']),
    aiWritten: r.ai_written,
    status: r.status,
    createdAt: r.created_at,
    decidedAt: r.decided_at,
  };
}

function toPlan(r: SuggestionRow): BeatPlan {
  const p = r.payload;
  const stops = Array.isArray(p['stops']) ? (p['stops'] as Record<string, unknown>[]) : [];
  return {
    id: r.id,
    repId: r.rep_id,
    repName: r.rep?.full_name || 'Rep',
    forDate: r.for_date ?? '',
    replacesPlan: p['replaces_plan'] === true,
    stops: stops.map((s) => ({
      customerId: String(s['customer_id']),
      name: String(s['name'] ?? ''),
      reasons: Array.isArray(s['reasons']) ? (s['reasons'] as string[]) : [],
      score: Number(s['score'] ?? 0),
      lat: typeof s['lat'] === 'number' ? s['lat'] : null,
      lng: typeof s['lng'] === 'number' ? s['lng'] : null,
    })),
    status: r.status,
    note: r.note,
    createdAt: r.created_at,
  };
}

/** wa.me link that opens the rep's own WhatsApp with the message filled in; null without a usable number. */
export function whatsappLink(phone: string | null, message: string): string | null {
  if (!phone) return null;
  const digits = phone.replace(/\D/g, '');
  const n =
    digits.length === 10
      ? `91${digits}`
      : digits.length === 11 && digits.startsWith('0')
        ? `91${digits.slice(1)}`
        : digits.length >= 11
          ? digits
          : null;
  return n ? `https://wa.me/${n}?text=${encodeURIComponent(message)}` : null;
}

export function friendlyAgentError(message: string): string {
  if (/failed to fetch|network/i.test(message)) return OFFLINE;
  if (/already (sent|rejected|approved|expired)/i.test(message)) return 'Someone already dealt with this. Refresh.';
  if (/1 to 1500/i.test(message)) return 'The message must be 1 to 1500 characters.';
  if (/not found/i.test(message)) return 'This is not yours to decide, or it was removed.';
  if (/only admins/i.test(message)) return 'Only an admin can change assistant settings.';
  if (/at least one shop/i.test(message)) return 'Keep at least one shop in the plan.';
  return message.charAt(0).toUpperCase() + message.slice(1);
}

@Injectable({ providedIn: 'root' })
export class AgentsService {
  private readonly supabase = inject(SUPABASE);

  /** Follow-ups for some visits (by visit id), e.g. a customer's recent visits. */
  async followupsForVisits(visitIds: string[]): Promise<Record<string, Followup>> {
    if (!visitIds.length) return {};
    const { data, error } = await this.supabase
      .from('agent_suggestions')
      .select(SELECT)
      .eq('kind', 'visit_followup')
      .in('visit_id', visitIds)
      .overrideTypes<SuggestionRow[], { merge: false }>();
    if (error) return {};
    return Object.fromEntries((data ?? []).map((r) => [r.visit_id ?? '', toFollowup(r)]));
  }

  /** The newest follow-ups the person may see (inbox). */
  async recentFollowups(limit = 50): Promise<Followup[]> {
    const { data, error } = await this.supabase
      .from('agent_suggestions')
      .select(SELECT)
      .eq('kind', 'visit_followup')
      .order('created_at', { ascending: false })
      .limit(limit)
      .overrideTypes<SuggestionRow[], { merge: false }>();
    if (error) throw new Error('Could not load follow-ups.');
    return (data ?? []).map(toFollowup);
  }

  async decideFollowup(id: string, decision: 'sent' | 'rejected', message: string | null): Promise<string | null> {
    const { error } = await this.supabase.rpc('decide_followup', {
      p_suggestion: id,
      p_decision: decision,
      p_message: message,
    });
    return error ? friendlyAgentError(error.message) : null;
  }

  /** Asks the server to reword a follow-up with AI. Quietly does nothing when AI is off or over its limit. */
  async polish(id: string): Promise<boolean> {
    const { data, error } = await this.supabase.functions.invoke<{ done: boolean }>('ai-wording', {
      body: { suggestionId: id },
    });
    return !error && data?.done === true;
  }

  async plans(status: SuggestionStatus | 'all' = 'pending'): Promise<BeatPlan[]> {
    let q = this.supabase.from('agent_suggestions').select(SELECT).eq('kind', 'beat_plan');
    if (status !== 'all') q = q.eq('status', status);
    const { data, error } = await q
      .order('for_date', { ascending: false })
      .limit(100)
      .overrideTypes<SuggestionRow[], { merge: false }>();
    if (error) throw new Error('Could not load plans.');
    return (data ?? []).map(toPlan);
  }

  /** Builds tomorrow's (or a given day's) plan suggestions for the reps this person plans for. */
  async runPlanner(forDate: string): Promise<{ created: number } | { error: string }> {
    const { data, error } = await this.supabase.rpc('run_beat_planner', { p_date: forDate });
    return error
      ? { error: friendlyAgentError(error.message) }
      : { created: Number((data as { created: number }).created) };
  }

  async decidePlan(
    id: string,
    approve: boolean,
    customerIds: string[] | null,
    note: string | null,
  ): Promise<string | null> {
    const { error } = await this.supabase.rpc('decide_plan', {
      p_suggestion: id,
      p_approve: approve,
      p_customers: customerIds,
      p_note: note,
    });
    return error ? friendlyAgentError(error.message) : null;
  }

  async overview(): Promise<AgentOverview> {
    const { data, error } = await this.supabase.rpc('agent_overview');
    if (error) throw new Error('Could not load assistant settings.');
    return data as AgentOverview;
  }

  async saveSetting(agent: AgentKey, enabled: boolean, options: Record<string, number>): Promise<string | null> {
    const { error } = await this.supabase.rpc('save_agent_setting', {
      p_agent: agent,
      p_enabled: enabled,
      p_options: options,
    });
    return error ? friendlyAgentError(error.message) : null;
  }

  async runs(limit = 50): Promise<AgentRun[]> {
    const { data, error } = await this.supabase
      .from('agent_runs')
      .select('id, agent, trigger, status, items, cost_inr, summary, started_at')
      .order('started_at', { ascending: false })
      .limit(limit)
      .overrideTypes<
        {
          id: string;
          agent: string;
          trigger: string;
          status: 'ok' | 'skipped' | 'error';
          items: number;
          cost_inr: number | string;
          summary: string | null;
          started_at: string;
        }[],
        { merge: false }
      >();
    if (error) throw new Error('Could not load assistant activity.');
    return (data ?? []).map((r) => ({
      id: r.id,
      agent: r.agent,
      trigger: r.trigger,
      status: r.status,
      items: r.items,
      costInr: Number(r.cost_inr),
      summary: r.summary,
      startedAt: r.started_at,
    }));
  }

  async audit(limit = 100): Promise<AuditEntry[]> {
    const { data, error } = await this.supabase
      .from('audit_log')
      .select('id, actor_kind, action, at, actor:profiles!audit_log_actor_id_fkey(full_name)')
      .order('at', { ascending: false })
      .limit(limit)
      .overrideTypes<
        { id: number; actor_kind: 'user' | 'agent'; action: string; at: string; actor: { full_name: string } | null }[],
        { merge: false }
      >();
    if (error) return [];
    return (data ?? []).map((r) => ({
      id: r.id,
      actorName: r.actor?.full_name || null,
      actorKind: r.actor_kind,
      action: r.action,
      at: r.at,
    }));
  }
}
