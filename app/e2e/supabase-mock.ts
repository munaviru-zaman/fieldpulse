import type { Page, Route } from '@playwright/test';

// A small in-memory fake of the Supabase Auth, REST and Functions endpoints the app calls,
// so e2e tests run without a real project. Real security (RLS) is tested in supabase/tests.

type Role = 'admin' | 'manager' | 'rep';

interface FakeUser {
  id: string;
  email: string;
  password: string | null;
  role: Role;
  fullName: string;
  companyName: string;
  managerId: string | null;
  active: boolean;
  invitedAt: string | null;
  joinedAt: string | null;
}

const NOW = '2026-12-01T09:00:00Z';

function seedUser(
  id: string,
  email: string,
  password: string,
  role: Role,
  fullName: string,
  managerId: string | null = null,
): FakeUser & { password: string } {
  return {
    id,
    email,
    password,
    role,
    fullName,
    companyName: 'Acme Traders',
    managerId,
    active: true,
    invitedAt: null,
    joinedAt: NOW,
  };
}

export const USERS = {
  admin: seedUser('11111111-1111-4111-8111-111111111111', 'asha@acme.test', 'secret-admin', 'admin', 'Asha Rao'),
  manager: seedUser('22222222-2222-4222-8222-222222222222', 'manu@acme.test', 'secret-manager', 'manager', 'Manu Nair'),
  rep: seedUser(
    '33333333-3333-4333-8333-333333333333',
    'ravi@acme.test',
    'secret-rep',
    'rep',
    'Ravi Kumar',
    '22222222-2222-4222-8222-222222222222',
  ),
} satisfies Record<Role, FakeUser>;

const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': '*',
  'access-control-allow-methods': '*',
  'x-supabase-api-version': '2024-01-01',
};

const b64url = (value: object) => Buffer.from(JSON.stringify(value)).toString('base64url');

function fakeJwt(user: FakeUser): string {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  return `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ sub: user.id, email: user.email, role: 'authenticated', exp })}.sig`;
}

function authUser(user: FakeUser) {
  return {
    id: user.id,
    aud: 'authenticated',
    role: 'authenticated',
    email: user.email,
    app_metadata: {},
    user_metadata: { full_name: user.fullName },
    created_at: NOW,
  };
}

function sessionFor(user: FakeUser) {
  return {
    access_token: fakeJwt(user),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `refresh-${user.id}`,
    user: authUser(user),
  };
}

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({
    status,
    headers: { ...CORS, 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
}

function profileRow(u: FakeUser) {
  return {
    user_id: u.id,
    company_id: `company-${u.companyName}`,
    role: u.role,
    full_name: u.fullName,
    email: u.email,
    phone: null,
    manager_id: u.managerId,
    active: u.active,
    invited_at: u.invitedAt,
    joined_at: u.joinedAt,
    companies: { name: u.companyName },
  };
}

export interface SupabaseMock {
  /** The link an invited person would get in their email. */
  inviteLink(email: string): string;
  user(email: string): FakeUser | undefined;
}

export async function mockSupabase(page: Page): Promise<SupabaseMock> {
  const users = new Map<string, FakeUser>(Object.values(USERS).map((u) => [u.email, { ...u }]));
  const byId = (id: string | undefined) => [...users.values()].find((u) => u.id === id);
  let nextId = 5;

  await page.route('https://your-project.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    const token = (req.headers()['authorization'] ?? '').replace('Bearer ', '');
    const claims = token.includes('.')
      ? (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { sub?: string })
      : {};
    const me = byId(claims.sub);

    // ---- Auth
    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const { email, password } = req.postDataJSON() as { email: string; password: string };
      const user = users.get(email);
      if (!user || !user.password || user.password !== password) {
        return json(route, 400, {
          code: 'invalid_credentials',
          error_code: 'invalid_credentials',
          msg: 'Invalid login credentials',
        });
      }
      return json(route, 200, sessionFor(user));
    }

    if (url.pathname === '/auth/v1/signup') {
      const body = req.postDataJSON() as {
        email: string;
        password: string;
        data: { company_name: string; full_name: string };
      };
      const user: FakeUser = {
        ...seedUser(
          `44444444-4444-4444-8444-44444444444${nextId++}`,
          body.email,
          body.password,
          'admin',
          body.data.full_name,
        ),
        companyName: body.data.company_name,
      };
      users.set(user.email, user);
      return json(route, 200, sessionFor(user));
    }

    if (url.pathname === '/auth/v1/user') {
      if (!me) return json(route, 401, { code: 'bad_jwt', msg: 'invalid JWT' });
      if (req.method() === 'PUT') {
        const { password } = req.postDataJSON() as { password?: string };
        if (password) me.password = password;
      }
      return json(route, 200, authUser(me));
    }

    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });

    // ---- Functions
    if (url.pathname === '/functions/v1/invite-user') {
      const body = req.postDataJSON() as { email: string; fullName: string; role: Role; managerId: string | null };
      if (!me || me.role !== 'admin') return json(route, 403, { error: 'Only an admin can invite people.' });
      if (users.has(body.email)) return json(route, 409, { error: 'This email already has a FieldPulse account.' });
      const invited: FakeUser = {
        id: `55555555-5555-4555-8555-55555555555${nextId++}`,
        email: body.email,
        password: null,
        role: body.role,
        fullName: body.fullName,
        companyName: me.companyName,
        managerId: body.managerId,
        active: true,
        invitedAt: NOW,
        joinedAt: null,
      };
      users.set(invited.email, invited);
      return json(route, 200, { userId: invited.id });
    }

    // ---- REST
    if (url.pathname === '/rest/v1/rpc/mark_joined') {
      if (me && !me.joinedAt) me.joinedAt = NOW;
      return route.fulfill({ status: 204, headers: CORS });
    }

    if (url.pathname === '/rest/v1/profiles') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const userFilter = url.searchParams.get('user_id')?.replace('eq.', '');
      const onlyActive = url.searchParams.get('active') === 'eq.true';
      const sameCompany = [...users.values()].filter((u) => u.companyName === me.companyName);

      if (req.method() === 'PATCH') {
        const target = sameCompany.find((u) => u.id === userFilter);
        if (!target || me.role !== 'admin') return json(route, 200, []);
        const patch = req.postDataJSON() as { role?: Role; manager_id?: string | null; active?: boolean };
        if (patch.role) target.role = patch.role;
        if (patch.manager_id !== undefined) target.managerId = patch.manager_id;
        if (patch.active !== undefined) target.active = patch.active;
        return json(route, 200, [{ user_id: target.id }]);
      }

      let rows = sameCompany;
      if (userFilter) rows = rows.filter((u) => u.id === userFilter);
      if (onlyActive) rows = rows.filter((u) => u.active);
      rows.sort((a, b) => a.fullName.localeCompare(b.fullName));
      const out = rows.map(profileRow);
      const wantsObject = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
      return json(route, 200, wantsObject ? (out[0] ?? null) : out);
    }

    return json(route, 404, { message: `not mocked: ${req.method()} ${url.pathname}` });
  });

  return {
    inviteLink(email: string) {
      const user = users.get(email);
      if (!user) throw new Error(`no invited user ${email}`);
      const s = sessionFor(user);
      return `/set-password#access_token=${s.access_token}&expires_at=${s.expires_at}&expires_in=3600&refresh_token=${s.refresh_token}&token_type=bearer&type=invite`;
    },
    user: (email: string) => users.get(email),
  };
}
