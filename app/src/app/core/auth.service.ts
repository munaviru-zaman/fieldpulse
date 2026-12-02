import { computed, inject, Injectable, signal } from '@angular/core';
import type { AuthError, Session } from '@supabase/supabase-js';

import type { CompanySettings } from './settings';
import { readSettings } from './settings';
import { SUPABASE } from './supabase';

export type AppRole = 'admin' | 'manager' | 'rep';

export interface Profile {
  userId: string;
  companyId: string;
  companyName: string;
  role: AppRole;
  fullName: string;
  email: string | null;
  settings: CompanySettings;
}

export interface SignUpInput {
  companyName: string;
  fullName: string;
  email: string;
  password: string;
}

export type SignUpResult = { ok: true; needsEmailConfirmation: boolean } | { ok: false; error: string };

interface ProfileRow {
  user_id: string;
  company_id: string;
  role: AppRole;
  full_name: string;
  email: string | null;
  companies: { name: string; tax_label?: string | null; settings?: unknown } | null;
}

const ROLE_HOME: Record<AppRole, string> = {
  admin: '/app/admin',
  manager: '/app/manager',
  rep: '/app/rep',
};

export const ROLE_LABEL: Record<AppRole, string> = {
  admin: 'Admin',
  manager: 'Manager',
  rep: 'Field rep',
};

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly supabase = inject(SUPABASE);
  private readonly profileState = signal<Profile | null>(null);
  private started: Promise<void> | null = null;

  /** The signed-in user's profile, or null when signed out or without an active account. */
  readonly profile = this.profileState.asReadonly();
  readonly role = computed(() => this.profileState()?.role ?? null);

  /** Resolves once the stored session (if any) and its profile have been loaded. */
  ready(): Promise<void> {
    this.started ??= this.start();
    return this.started;
  }

  homePath(): string {
    const role = this.role();
    return role ? ROLE_HOME[role] : '/login';
  }

  async signIn(email: string, password: string): Promise<string | null> {
    const { data, error } = await this.supabase.auth.signInWithPassword({ email, password });
    if (error) return friendlyError(error);
    const profile = await this.loadProfile(data.session);
    if (!profile) {
      await this.supabase.auth.signOut();
      return 'This login has no active FieldPulse account. Ask your admin to invite you.';
    }
    return null;
  }

  async signUp(input: SignUpInput): Promise<SignUpResult> {
    const { data, error } = await this.supabase.auth.signUp({
      email: input.email,
      password: input.password,
      options: {
        // The database trigger creates the company and makes this user its admin.
        data: { company_name: input.companyName, full_name: input.fullName },
        emailRedirectTo: `${window.location.origin}/login`,
      },
    });
    if (error) return { ok: false, error: friendlyError(error) };
    if (!data.session) return { ok: true, needsEmailConfirmation: true };
    const profile = await this.loadProfile(data.session);
    if (!profile) return { ok: false, error: 'Your account was created but could not be loaded. Try signing in.' };
    return { ok: true, needsEmailConfirmation: false };
  }

  /** True when a login session exists (e.g. after opening an invite link). */
  async hasSession(): Promise<boolean> {
    await this.ready();
    const { data } = await this.supabase.auth.getSession();
    return data.session !== null;
  }

  /** Invited users set their first password; this also marks them as joined. */
  async setPassword(password: string): Promise<string | null> {
    const { error } = await this.supabase.auth.updateUser({ password });
    if (error) return friendlyError(error);
    await this.supabase.rpc('mark_joined');
    const { data } = await this.supabase.auth.getSession();
    const profile = await this.loadProfile(data.session);
    return profile ? null : 'This login has no active FieldPulse account. Ask your admin.';
  }

  async signOut(): Promise<void> {
    await this.supabase.auth.signOut();
    this.profileState.set(null);
  }

  private async start(): Promise<void> {
    const { data } = await this.supabase.auth.getSession();
    await this.loadProfile(data.session);
    // Never call Supabase inside this callback (it can deadlock); only update local state.
    this.supabase.auth.onAuthStateChange((event) => {
      if (event === 'SIGNED_OUT') this.profileState.set(null);
    });
  }

  /** Puts freshly saved settings into the signed-in profile, so every page uses them at once. */
  applySettings(settings: CompanySettings): void {
    const p = this.profileState();
    if (p) this.profileState.set({ ...p, settings });
  }

  private async loadProfile(session: Session | null): Promise<Profile | null> {
    if (!session) {
      this.profileState.set(null);
      return null;
    }
    const { data, error } = await this.supabase
      .from('profiles')
      .select('user_id, company_id, role, full_name, email, companies(name, tax_label, settings)')
      .eq('user_id', session.user.id)
      .eq('active', true)
      .maybeSingle<ProfileRow>();
    const profile = !error && data ? toProfile(data) : null;
    this.profileState.set(profile);
    return profile;
  }
}

function toProfile(row: ProfileRow): Profile {
  return {
    userId: row.user_id,
    companyId: row.company_id,
    companyName: row.companies?.name ?? '',
    role: row.role,
    fullName: row.full_name,
    email: row.email,
    settings: readSettings(row.companies?.settings, row.companies?.tax_label),
  };
}

function friendlyError(error: AuthError): string {
  if (error.code === 'invalid_credentials') return 'Wrong email or password.';
  if (error.code === 'email_not_confirmed') return 'Please confirm your email first. Check your inbox.';
  if (error.code === 'user_already_exists') return 'An account with this email already exists. Sign in instead.';
  if (error.code === 'weak_password') return 'Choose a stronger password (at least 8 characters).';
  if (error.name === 'AuthRetryableFetchError' || error.status === 0) {
    return "Can't reach the server. Check your internet connection.";
  }
  return error.message;
}
