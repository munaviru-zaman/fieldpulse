import { InjectionToken } from '@angular/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import { createClient } from '@supabase/supabase-js';

import { environment } from '../../environments/environment';

/** The one Supabase client for the app. Tests replace it with a fake. */
export const SUPABASE = new InjectionToken<SupabaseClient>('SUPABASE', {
  providedIn: 'root',
  factory: () => createClient(environment.supabaseUrl, environment.supabaseKey),
});

export type AuthLink = { kind: 'invite' } | { kind: 'error'; message: string } | { kind: 'none' };

/**
 * The email link the app was opened with (invite or password reset), read once at startup: Supabase removes
 * it from the address bar after signing the user in. Tells a real link apart from someone already signed in.
 */
const landingHash = typeof window === 'undefined' ? '' : window.location.hash;

export const AUTH_LINK = new InjectionToken<AuthLink>('AUTH_LINK', {
  providedIn: 'root',
  factory: () => readAuthLink(landingHash),
});

export function readAuthLink(hash: string): AuthLink {
  const params = new URLSearchParams(hash.replace(/^#/, ''));
  if (params.has('error') || params.has('error_code')) {
    return { kind: 'error', message: params.get('error_description') ?? 'This link is not valid.' };
  }
  const type = params.get('type');
  if (params.has('access_token') && (type === 'invite' || type === 'recovery')) return { kind: 'invite' };
  return { kind: 'none' };
}
