import type { Page, Route } from '@playwright/test';

// A tiny fake of the Supabase Auth + REST endpoints the app calls in step 2,
// so e2e tests run without a real project. Real RLS is tested in supabase/tests.

type Role = 'admin' | 'manager' | 'rep';

interface FakeUser {
  id: string;
  email: string;
  password: string;
  role: Role;
  fullName: string;
  companyName: string;
}

export const USERS: Record<Role, FakeUser> = {
  admin: {
    id: '11111111-1111-4111-8111-111111111111',
    email: 'asha@acme.test',
    password: 'secret-admin',
    role: 'admin',
    fullName: 'Asha Rao',
    companyName: 'Acme Traders',
  },
  manager: {
    id: '22222222-2222-4222-8222-222222222222',
    email: 'manu@acme.test',
    password: 'secret-manager',
    role: 'manager',
    fullName: 'Manu Nair',
    companyName: 'Acme Traders',
  },
  rep: {
    id: '33333333-3333-4333-8333-333333333333',
    email: 'ravi@acme.test',
    password: 'secret-rep',
    role: 'rep',
    fullName: 'Ravi Kumar',
    companyName: 'Acme Traders',
  },
};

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

function sessionFor(user: FakeUser) {
  return {
    access_token: fakeJwt(user),
    token_type: 'bearer',
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    refresh_token: `refresh-${user.id}`,
    user: {
      id: user.id,
      aud: 'authenticated',
      role: 'authenticated',
      email: user.email,
      app_metadata: {},
      user_metadata: {},
      created_at: new Date().toISOString(),
    },
  };
}

function json(route: Route, status: number, body: unknown) {
  return route.fulfill({ status, headers: { ...CORS, 'content-type': 'application/json' }, body: JSON.stringify(body) });
}

export async function mockSupabase(page: Page): Promise<void> {
  const users = new Map(Object.values(USERS).map((u) => [u.email, { ...u }]));
  const byId = (id: string) => [...users.values()].find((u) => u.id === id);

  await page.route('https://your-project.supabase.co/**', async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: CORS });

    if (url.pathname === '/auth/v1/token' && url.searchParams.get('grant_type') === 'password') {
      const { email, password } = req.postDataJSON() as { email: string; password: string };
      const user = users.get(email);
      if (!user || user.password !== password) {
        return json(route, 400, { code: 'invalid_credentials', error_code: 'invalid_credentials', msg: 'Invalid login credentials' });
      }
      return json(route, 200, sessionFor(user));
    }

    if (url.pathname === '/auth/v1/signup') {
      const body = req.postDataJSON() as { email: string; password: string; data: { company_name: string; full_name: string } };
      const user: FakeUser = {
        id: '44444444-4444-4444-8444-444444444444',
        email: body.email,
        password: body.password,
        role: 'admin',
        fullName: body.data.full_name,
        companyName: body.data.company_name,
      };
      users.set(user.email, user);
      return json(route, 200, sessionFor(user));
    }

    if (url.pathname === '/auth/v1/logout') return route.fulfill({ status: 204, headers: CORS });

    if (url.pathname === '/rest/v1/profiles') {
      const token = (req.headers()['authorization'] ?? '').replace('Bearer ', '');
      const sub = (JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString() || '{}') as { sub?: string }).sub;
      const user = sub ? byId(sub) : undefined;
      const row = user && {
        user_id: user.id,
        company_id: 'c0ffee00-0000-4000-8000-000000000001',
        role: user.role,
        full_name: user.fullName,
        email: user.email,
        companies: { name: user.companyName },
      };
      const wantsObject = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
      return json(route, 200, wantsObject ? (row ?? null) : row ? [row] : []);
    }

    return json(route, 404, { message: `not mocked: ${req.method()} ${url.pathname}` });
  });
}
