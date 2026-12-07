import { inject, Injectable } from '@angular/core';
import { FunctionsHttpError } from '@supabase/supabase-js';

import type { AppRole } from '../core/auth.service';
import { SUPABASE } from '../core/supabase';

export interface TeamMember {
  userId: string;
  fullName: string;
  email: string | null;
  phone: string | null;
  role: AppRole;
  managerId: string | null;
  active: boolean;
  invitedAt: string | null;
  joinedAt: string | null;
}

export type MemberStatus = 'active' | 'invited' | 'inactive';

export interface InviteInput {
  fullName: string;
  email: string;
  role: 'manager' | 'rep';
  managerId: string | null;
}

export interface MemberChanges {
  role?: AppRole;
  managerId?: string | null;
  active?: boolean;
}

interface MemberRow {
  user_id: string;
  full_name: string;
  email: string | null;
  phone: string | null;
  role: AppRole;
  manager_id: string | null;
  active: boolean;
  invited_at: string | null;
  joined_at: string | null;
}

export function memberStatus(m: TeamMember): MemberStatus {
  if (!m.active) return 'inactive';
  return m.joinedAt ? 'active' : 'invited';
}

/** People who can lead a team: active admins and managers. */
export function managerOptions(team: TeamMember[]): TeamMember[] {
  return team.filter((m) => m.active && (m.role === 'admin' || m.role === 'manager'));
}

@Injectable({ providedIn: 'root' })
export class TeamService {
  private readonly supabase = inject(SUPABASE);

  /** Everyone RLS lets this user see in their company. */
  async list(): Promise<TeamMember[]> {
    const { data, error } = await this.supabase
      .from('profiles')
      .select('user_id, full_name, email, phone, role, manager_id, active, invited_at, joined_at')
      .order('full_name')
      .overrideTypes<MemberRow[], { merge: false }>();
    if (error) throw new Error('Could not load your team. Check your connection and try again.');
    return (data ?? []).map(toMember);
  }

  /** Sends an invite email and adds the person to the team. Returns an error message, or null. */
  async invite(input: InviteInput): Promise<string | null> {
    return this.callInvite(input);
  }

  /** Emails a fresh link to someone who was invited but has not joined yet. Returns an error message, or null. */
  async resendInvite(userId: string): Promise<string | null> {
    return this.callInvite({ resendTo: userId });
  }

  private async callInvite(body: InviteInput | { resendTo: string }): Promise<string | null> {
    const { error } = await this.supabase.functions.invoke('invite-user', { body });
    if (!error) return null;
    if (error instanceof FunctionsHttpError) {
      const body = (await error.context.json().catch(() => null)) as { error?: string } | null;
      return body?.error ?? 'Could not send the invite. Try again.';
    }
    return "Can't reach the server. Check your internet connection.";
  }

  /** Admin changes to role, manager or active. The database enforces who may do this. */
  async update(userId: string, changes: MemberChanges): Promise<string | null> {
    const patch: Record<string, unknown> = {};
    if (changes.role !== undefined) patch['role'] = changes.role;
    if (changes.managerId !== undefined) patch['manager_id'] = changes.managerId;
    if (changes.active !== undefined) patch['active'] = changes.active;
    const { data, error } = await this.supabase.from('profiles').update(patch).eq('user_id', userId).select('user_id');
    if (error) return error.message;
    if (!data?.length) return 'You do not have permission to change this person.';
    return null;
  }
}

function toMember(r: MemberRow): TeamMember {
  return {
    userId: r.user_id,
    fullName: r.full_name,
    email: r.email,
    phone: r.phone,
    role: r.role,
    managerId: r.manager_id,
    active: r.active,
    invitedAt: r.invited_at,
    joinedAt: r.joined_at,
  };
}
