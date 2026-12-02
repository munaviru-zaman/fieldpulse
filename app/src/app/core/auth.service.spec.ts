import { TestBed } from '@angular/core/testing';

import type { Profile } from './auth.service';
import { AuthService } from './auth.service';
import { DEFAULT_SETTINGS } from './settings';
import { SUPABASE } from './supabase';

interface FakeOptions {
  storedSession?: boolean;
  signInError?: { code: string; message: string; name?: string; status?: number } | null;
  profileRow?: Record<string, unknown> | null;
  signUpSession?: boolean;
}

function fakeSupabase(opts: FakeOptions) {
  const session = { user: { id: 'u1' } };
  const calls = { signOut: 0, signUpData: null as unknown, eqs: [] as [string, unknown][] };
  const query = {
    select: () => query,
    eq: (col: string, val: unknown) => {
      calls.eqs.push([col, val]);
      return query;
    },
    maybeSingle: async () => ({ data: opts.profileRow ?? null, error: null }),
  };
  const client = {
    auth: {
      getSession: async () => ({ data: { session: opts.storedSession ? session : null } }),
      onAuthStateChange: () => ({ data: { subscription: { unsubscribe: () => undefined } } }),
      signInWithPassword: async () =>
        opts.signInError ? { data: { session: null }, error: opts.signInError } : { data: { session }, error: null },
      signUp: async (args: { options: { data: unknown } }) => {
        calls.signUpData = args.options.data;
        return { data: { session: opts.signUpSession ? session : null }, error: null };
      },
      signOut: async () => {
        calls.signOut++;
        return { error: null };
      },
    },
    from: () => query,
  };
  return { client, calls };
}

const adminRow = {
  user_id: 'u1',
  company_id: 'c1',
  role: 'admin',
  full_name: 'Asha Rao',
  email: 'asha@acme.test',
  companies: { name: 'Acme Traders' },
};

function setup(opts: FakeOptions) {
  const fake = fakeSupabase(opts);
  TestBed.configureTestingModule({ providers: [{ provide: SUPABASE, useValue: fake.client }] });
  return { auth: TestBed.inject(AuthService), calls: fake.calls };
}

describe('AuthService', () => {
  it('loads the stored session and its active profile on start', async () => {
    const { auth, calls } = setup({ storedSession: true, profileRow: adminRow });
    await auth.ready();
    expect(auth.profile()).toEqual<Profile>({
      userId: 'u1',
      companyId: 'c1',
      companyName: 'Acme Traders',
      role: 'admin',
      fullName: 'Asha Rao',
      email: 'asha@acme.test',
      settings: DEFAULT_SETTINGS,
    });
    expect(calls.eqs).toContainEqual(['active', true]);
    expect(auth.homePath()).toBe('/app/admin');
  });

  it('is signed out when there is no stored session', async () => {
    const { auth } = setup({});
    await auth.ready();
    expect(auth.profile()).toBeNull();
    expect(auth.homePath()).toBe('/login');
  });

  it('maps wrong credentials to a friendly message', async () => {
    const { auth } = setup({ signInError: { code: 'invalid_credentials', message: 'Invalid login credentials' } });
    expect(await auth.signIn('a@b.test', 'nope')).toBe('Wrong email or password.');
  });

  it('signs out a login that has no active profile', async () => {
    const { auth, calls } = setup({ profileRow: null });
    const error = await auth.signIn('a@b.test', 'secret123');
    expect(error).toContain('no active FieldPulse account');
    expect(calls.signOut).toBe(1);
    expect(auth.profile()).toBeNull();
  });

  it('routes each role to its own home', async () => {
    for (const [role, path] of [
      ['admin', '/app/admin'],
      ['manager', '/app/manager'],
      ['rep', '/app/rep'],
    ] as const) {
      TestBed.resetTestingModule();
      const { auth } = setup({ profileRow: { ...adminRow, role } });
      expect(await auth.signIn('a@b.test', 'secret123')).toBeNull();
      expect(auth.homePath()).toBe(path);
    }
  });

  it('sends company and name as sign-up metadata and reports email confirmation', async () => {
    const { auth, calls } = setup({ signUpSession: false });
    const result = await auth.signUp({
      companyName: 'Acme Traders',
      fullName: 'Asha Rao',
      email: 'asha@acme.test',
      password: 'secret123',
    });
    expect(result).toEqual({ ok: true, needsEmailConfirmation: true });
    expect(calls.signUpData).toEqual({ company_name: 'Acme Traders', full_name: 'Asha Rao' });
  });
});
