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

/** Each company's settings and tax name, as stored in companies.settings / companies.tax_label. */
export interface FakeCompany {
  settings: Record<string, unknown>;
  tax_label: string;
}
let companies = new Map<string, FakeCompany>();
const companyOf = (name: string): FakeCompany => {
  let c = companies.get(name);
  if (!c) {
    c = { settings: {}, tax_label: 'GST' };
    companies.set(name, c);
  }
  return c;
};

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
    companies: {
      name: u.companyName,
      tax_label: companyOf(u.companyName).tax_label,
      settings: companyOf(u.companyName).settings,
    },
  };
}

interface FakeContact {
  id: string;
  customer_id: string;
  name: string;
  designation: string | null;
  phone: string | null;
  email: string | null;
}

export interface FakeCustomer {
  id: string;
  companyName: string;
  name: string;
  category: string | null;
  phone: string | null;
  email: string | null;
  address: string | null;
  city: string | null;
  pincode: string | null;
  gstin: string | null;
  lat: number | null;
  lng: number | null;
  assigned_to: string | null;
  active: boolean;
  custom?: Record<string, unknown>;
}

const CUSTOMER_FIELDS = [
  'name',
  'category',
  'phone',
  'email',
  'address',
  'city',
  'pincode',
  'gstin',
  'lat',
  'lng',
  'assigned_to',
  'active',
  'custom',
] as const;

function seedCustomer(id: string, name: string, extra: Partial<FakeCustomer> = {}): FakeCustomer {
  return {
    id,
    companyName: 'Acme Traders',
    name,
    category: null,
    phone: null,
    email: null,
    address: null,
    city: null,
    pincode: null,
    gstin: null,
    lat: null,
    lng: null,
    assigned_to: null,
    active: true,
    ...extra,
  };
}

export const CUSTOMERS = {
  sharma: seedCustomer('c0000000-0000-4000-8000-000000000001', 'Sharma Stores', {
    category: 'Retailer',
    phone: '98450 11111',
    address: '12 MG Road',
    city: 'Kochi',
    lat: 9.9312,
    lng: 76.2673,
    assigned_to: USERS.rep.id,
  }),
  gupta: seedCustomer('c0000000-0000-4000-8000-000000000002', 'Gupta Medicals', {
    category: 'Pharmacy',
    phone: '98450 22222',
    city: 'Ernakulam',
  }),
};

export interface FakeProduct {
  id: string;
  companyName: string;
  sku: string | null;
  name: string;
  category: string | null;
  unit: string;
  price: number;
  mrp: number | null;
  tax_rate: number;
  hsn: string | null;
  active: boolean;
}

function seedProduct(id: string, name: string, extra: Partial<FakeProduct> = {}): FakeProduct {
  return {
    id,
    companyName: 'Acme Traders',
    sku: null,
    name,
    category: null,
    unit: 'pcs',
    price: 0,
    mrp: null,
    tax_rate: 0,
    hsn: null,
    active: true,
    ...extra,
  };
}

export const PRODUCTS = {
  soap: seedProduct('e0000000-0000-4000-8000-000000000001', 'Neem Soap 100g', {
    sku: 'SOAP-100',
    category: 'Personal care',
    price: 32.5,
    mrp: 40,
    tax_rate: 18,
  }),
  oldOil: seedProduct('e0000000-0000-4000-8000-000000000002', 'Old Oil Pack', {
    sku: 'OIL-OLD',
    price: 150,
    tax_rate: 5,
    active: false,
  }),
};

export interface FakePlan {
  id: string;
  companyName: string;
  rep_id: string;
  plan_date: string;
  note: string | null;
  customerIds: string[];
}

export interface FakeVisit {
  id: string;
  companyName: string;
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
  custom?: Record<string, unknown>;
}

const localDate = (d = new Date()) =>
  `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

export interface FakeOrderLine {
  product_id: string;
  sku: string | null;
  name: string;
  unit: string;
  qty: number;
  price: number;
  tax_rate: number;
  line_total: number;
  tax_amount: number;
  position: number;
}

export interface FakeOrder {
  id: string;
  companyName: string;
  order_no: number;
  customer_id: string;
  rep_id: string;
  visit_id: string | null;
  status: 'placed' | 'confirmed' | 'dispatched' | 'delivered' | 'cancelled';
  subtotal: number;
  tax_total: number;
  total: number;
  notes: string | null;
  created_at: string;
  lines: FakeOrderLine[];
  events: { status: string; note: string | null; by_user: string; at: string }[];
}

export interface FakeBill {
  id: string;
  companyName: string;
  customer_id: string;
  bill_no: string;
  bill_date: string;
  due_date: string | null;
  amount: number;
  outstanding: number;
}

export interface FakeCollection {
  id: string;
  companyName: string;
  bill_id: string;
  customer_id: string;
  rep_id: string;
  amount: number;
  method: string;
  reference: string | null;
  notes: string | null;
  attachment_path: string | null;
  status: 'pending' | 'approved' | 'rejected';
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  visit_id: string | null;
  created_at: string;
}

export interface FakeLead {
  id: string;
  companyName: string;
  name: string;
  business: string | null;
  phone: string | null;
  email: string | null;
  city: string | null;
  source: string | null;
  notes: string | null;
  status: string;
  owner_id: string | null;
  deal_value: number | null;
  expected_close: string | null;
  next_follow_up: string | null;
  lost_reason: string | null;
  converted_customer_id: string | null;
  custom?: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

export interface FakeLeadActivity {
  id: string;
  lead_id: string;
  actor_id: string | null;
  kind: string;
  body: string | null;
  from_status: string | null;
  to_status: string | null;
  created_at: string;
}

export interface FakeSuggestion {
  id: string;
  companyName: string;
  kind: 'visit_followup' | 'beat_plan';
  rep_id: string;
  visit_id: string | null;
  customer_id: string | null;
  for_date: string | null;
  payload: Record<string, unknown>;
  ai_written: boolean;
  status: 'pending' | 'approved' | 'sent' | 'rejected' | 'expired';
  note: string | null;
  created_at: string;
  decided_at: string | null;
}

const NEXT: Record<string, string[]> = {
  placed: ['confirmed', 'cancelled'],
  confirmed: ['dispatched', 'cancelled'],
  dispatched: ['delivered'],
};

export interface SupabaseMock {
  /** The link an invited person would get in their email. */
  inviteLink(email: string): string;
  /** Emails that were sent a fresh invite with Resend invite. */
  resends(): string[];
  user(email: string): FakeUser | undefined;
  customers(): FakeCustomer[];
  contacts(): FakeContact[];
  products(): FakeProduct[];
  plans(): FakePlan[];
  visits(): FakeVisit[];
  /** Uploaded files by storage path. */
  files(): Map<string, Buffer>;
  orders(): FakeOrder[];
  bills(): FakeBill[];
  collections(): FakeCollection[];
  leads(): FakeLead[];
  leadActivities(): FakeLeadActivity[];
  suggestions(): FakeSuggestion[];
  /** A company's stored settings (Acme Traders by default). */
  company(name?: string): FakeCompany;
}

const RLS_ERROR = { code: '42501', message: 'new row violates row-level security policy' };

export async function mockSupabase(page: Page): Promise<SupabaseMock> {
  companies = new Map();
  const users = new Map<string, FakeUser>(Object.values(USERS).map((u) => [u.email, { ...u }]));
  const byId = (id: string | undefined) => [...users.values()].find((u) => u.id === id);
  let nextId = 5;
  const resends: string[] = [];
  const customers: FakeCustomer[] = Object.values(CUSTOMERS).map((c) => ({ ...c }));
  const contacts: FakeContact[] = [
    {
      id: 'd0000000-0000-4000-8000-000000000001',
      customer_id: CUSTOMERS.sharma.id,
      name: 'Rakesh Sharma',
      designation: 'Owner',
      phone: '98450 33333',
      email: null,
    },
  ];
  const products: FakeProduct[] = Object.values(PRODUCTS).map((p) => ({ ...p }));
  const plans: FakePlan[] = [];
  const visits: FakeVisit[] = [];
  const files = new Map<string, Buffer>();
  const orders: FakeOrder[] = [];
  const bills: FakeBill[] = [];
  const collections: FakeCollection[] = [];
  const leads: FakeLead[] = [];
  const leadActivities: FakeLeadActivity[] = [];
  const suggestions: FakeSuggestion[] = [];
  const agentSettings: Record<string, { enabled: boolean; options: Record<string, number> }> = {
    visit_followup: { enabled: true, options: {} },
    beat_planner: { enabled: true, options: { max_stops: 8, revisit_days: 14 } },
    ai_wording: { enabled: false, options: { monthly_cap_inr: 500 } },
  };
  let seq = 100;
  const newId = (prefix: string) => `${prefix}0000000-0000-4000-8000-${String(seq++).padStart(12, '0')}`;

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
      const body = req.postDataJSON() as {
        email: string;
        fullName: string;
        role: Role;
        managerId: string | null;
        resendTo?: string;
      };
      if (!me || me.role !== 'admin') return json(route, 403, { error: 'Only an admin can invite people.' });
      if (body.resendTo !== undefined) {
        const target = [...users.values()].find((u) => u.id === body.resendTo && u.companyName === me.companyName);
        if (!target) return json(route, 404, { error: 'This person is not on your team.' });
        if (target.joinedAt) return json(route, 409, { error: 'They have already joined. They can sign in.' });
        resends.push(target.email);
        return json(route, 200, { sent: 'invite' });
      }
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

    // ---- Customers (visibility mirrors the RLS policies)
    // Who may plan for a rep (admin: anyone; manager: their own reps), as private.can_plan_for does.
    const canPlanFor = (repId: string) => {
      const rep = byId(repId);
      if (!me || !rep || rep.companyName !== me.companyName) return false;
      return me.role === 'admin' || (me.role === 'manager' && rep.managerId === me.id);
    };
    const onMyPlan = (customerId: string) =>
      plans.some((p) => p.rep_id === me?.id && p.customerIds.includes(customerId));
    const visible = (c: FakeCustomer) =>
      !!me && c.companyName === me.companyName && (me.role !== 'rep' || c.assigned_to === me.id || onMyPlan(c.id));
    const wantsObject = (req.headers()['accept'] ?? '').includes('vnd.pgrst.object');
    const reply = (rows: unknown[]) =>
      json(route, req.method() === 'POST' ? 201 : 200, wantsObject ? (rows[0] ?? null) : rows);
    const idFilter = url.searchParams.get('id')?.replace('eq.', '');
    const customerOut = (c: FakeCustomer) => {
      const { companyName, ...row } = c;
      void companyName;
      return (url.searchParams.get('select') ?? '').includes('contacts(')
        ? { ...row, contacts: contacts.filter((k) => k.customer_id === c.id) }
        : row;
    };

    if (url.pathname === '/rest/v1/customers') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      if (req.method() === 'GET') {
        let rows = customers.filter(visible);
        if (idFilter) rows = rows.filter((c) => c.id === idFilter);
        const term = /\*([^*]+)\*/.exec(url.searchParams.get('or') ?? '')?.[1]?.toLowerCase();
        if (term) rows = rows.filter((c) => [c.name, c.city, c.phone].some((v) => v?.toLowerCase().includes(term)));
        rows.sort((a, b) => a.name.localeCompare(b.name));
        return reply(rows.map(customerOut));
      }
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Partial<FakeCustomer>;
        const c = seedCustomer(newId('c'), body.name ?? '', { ...body, companyName: me.companyName });
        if (me.role === 'rep' && c.assigned_to !== me.id) return json(route, 403, RLS_ERROR);
        customers.push(c);
        return reply([{ id: c.id }]);
      }
      const target = customers.find(
        (c) => c.id === idFilter && visible(c) && (me.role !== 'rep' || c.assigned_to === me.id),
      );
      if (req.method() === 'PATCH') {
        if (!target) return reply([]);
        const patch = req.postDataJSON() as Record<string, unknown>;
        for (const f of CUSTOMER_FIELDS) if (f in patch) (target as unknown as Record<string, unknown>)[f] = patch[f];
        return reply([{ id: target.id }]);
      }
      if (req.method() === 'DELETE') {
        if (!target || me.role !== 'admin') return reply([]);
        customers.splice(customers.indexOf(target), 1);
        return reply([{ id: target.id }]);
      }
    }

    if (url.pathname === '/rest/v1/contacts') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const canSee = (customerId: string) => customers.some((c) => c.id === customerId && visible(c));
      if (req.method() === 'POST') {
        const body = req.postDataJSON() as Omit<FakeContact, 'id'>;
        if (!canSee(body.customer_id)) return json(route, 403, RLS_ERROR);
        const k = { ...body, id: newId('d') };
        contacts.push(k);
        return reply([{ id: k.id }]);
      }
      const target = contacts.find((k) => k.id === idFilter && canSee(k.customer_id));
      if (!target) return reply([]);
      if (req.method() === 'PATCH') Object.assign(target, req.postDataJSON() as Partial<FakeContact>);
      if (req.method() === 'DELETE') contacts.splice(contacts.indexOf(target), 1);
      return reply([{ id: target.id }]);
    }

    if (url.pathname === '/rest/v1/rpc/import_customers') {
      if (!me || me.role === 'rep') {
        return json(route, 400, { message: 'only admins and managers can import customers' });
      }
      const { p_rows } = req.postDataJSON() as { p_rows: Record<string, unknown>[] };
      const digits = (p: unknown) =>
        String(p ?? '')
          .replace(/\D/g, '')
          .slice(-10);
      let inserted = 0;
      let skipped = 0;
      for (const r of p_rows) {
        const d = digits(r['phone']);
        if (d && customers.some((c) => c.companyName === me.companyName && digits(c.phone) === d)) {
          skipped++;
          continue;
        }
        const c = seedCustomer(newId('c'), String(r['name']), { companyName: me.companyName });
        for (const f of CUSTOMER_FIELDS) {
          if (f in r && f !== 'active') (c as unknown as Record<string, unknown>)[f] = r[f];
        }
        customers.push(c);
        if (r['contact_name']) {
          contacts.push({
            id: newId('d'),
            customer_id: c.id,
            name: String(r['contact_name']),
            designation: (r['contact_designation'] as string | null) ?? null,
            phone: (r['contact_phone'] as string | null) ?? null,
            email: (r['contact_email'] as string | null) ?? null,
          });
        }
        inserted++;
      }
      return json(route, 200, { inserted, skipped });
    }

    // ---- Products (everyone in the company reads; admins/managers write; admins delete)
    if (url.pathname === '/rest/v1/products') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const manages = me.role !== 'rep';
      if (req.method() === 'GET') {
        let rows = products.filter((p) => p.companyName === me.companyName);
        if (url.searchParams.get('active') === 'eq.true') rows = rows.filter((p) => p.active);
        const term = /\*([^*]+)\*/.exec(url.searchParams.get('or') ?? '')?.[1]?.toLowerCase();
        if (term) rows = rows.filter((p) => [p.name, p.sku].some((v) => v?.toLowerCase().includes(term)));
        rows.sort((a, b) => a.name.localeCompare(b.name));
        return reply(rows.map(({ companyName, ...row }) => (void companyName, row)));
      }
      if (req.method() === 'POST') {
        if (!manages) return json(route, 403, RLS_ERROR);
        const body = req.postDataJSON() as Partial<FakeProduct>;
        if (body.sku && products.some((p) => p.sku?.toLowerCase() === body.sku?.toLowerCase())) {
          return json(route, 409, {
            code: '23505',
            message: 'duplicate key value violates unique constraint "products_company_sku_idx"',
          });
        }
        const p = seedProduct(newId('e'), body.name ?? '', { ...body, companyName: me.companyName });
        products.push(p);
        return reply([{ id: p.id }]);
      }
      const target = products.find((p) => p.id === idFilter && p.companyName === me.companyName);
      if (req.method() === 'PATCH') {
        if (!target || !manages) return reply([]);
        Object.assign(target, req.postDataJSON() as Partial<FakeProduct>);
        return reply([{ id: target.id }]);
      }
      if (req.method() === 'DELETE') {
        if (!target || me.role !== 'admin') return reply([]);
        products.splice(products.indexOf(target), 1);
        return reply([{ id: target.id }]);
      }
    }

    if (url.pathname === '/rest/v1/rpc/import_products') {
      if (!me || me.role === 'rep')
        return json(route, 400, { message: 'only admins and managers can import products' });
      const { p_rows } = req.postDataJSON() as { p_rows: Partial<FakeProduct>[] };
      let inserted = 0;
      let updated = 0;
      for (const r of p_rows) {
        const found = products.find(
          (p) =>
            p.companyName === me.companyName &&
            (r.sku
              ? p.sku?.toLowerCase() === r.sku.toLowerCase()
              : !p.sku && p.name.toLowerCase() === r.name?.toLowerCase()),
        );
        const values = Object.fromEntries(Object.entries(r).filter(([, v]) => v !== null));
        if (found) {
          Object.assign(found, values, { sku: found.sku, active: true }); // the database keeps the stored SKU
          updated++;
        } else {
          products.push(seedProduct(newId('e'), r.name ?? '', { ...values, companyName: me.companyName }));
          inserted++;
        }
      }
      return json(route, 200, { inserted, updated });
    }

    // ---- Visit plans (visibility mirrors the RLS policies)
    if (url.pathname === '/rest/v1/visit_plans') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = plans.filter((p) => p.companyName === me.companyName && (p.rep_id === me.id || canPlanFor(p.rep_id)));
      const repFilter = url.searchParams.get('rep_id')?.replace('eq.', '');
      if (repFilter) rows = rows.filter((p) => p.rep_id === repFilter);
      const [op, value] = (url.searchParams.get('plan_date') ?? '').split('.');
      if (op === 'eq') rows = rows.filter((p) => p.plan_date === value);
      if (op === 'lt') rows = rows.filter((p) => value !== undefined && p.plan_date < value);
      if (op === 'gt') rows = rows.filter((p) => value !== undefined && p.plan_date > value);
      rows.sort((a, b) => a.plan_date.localeCompare(b.plan_date));
      if (url.searchParams.get('order') === 'plan_date.desc') rows.reverse();
      const limit = Number(url.searchParams.get('limit') ?? 0);
      if (limit) rows = rows.slice(0, limit);
      return reply(
        rows.map((p) => ({
          id: p.id,
          rep_id: p.rep_id,
          plan_date: p.plan_date,
          note: p.note,
          visit_plan_items: p.customerIds.map((id, i) => {
            const c = customers.find((x) => x.id === id);
            return { sequence: i + 1, customer_id: id, customers: c ? customerOut(c) : null };
          }),
        })),
      );
    }

    if (url.pathname === '/rest/v1/rpc/save_visit_plan') {
      const body = req.postDataJSON() as {
        p_rep: string;
        p_date: string;
        p_customers: string[];
        p_note: string | null;
      };
      if (!me || !canPlanFor(body.p_rep))
        return json(route, 400, { message: 'you cannot plan visits for this person' });
      const existing = plans.find((p) => p.rep_id === body.p_rep && p.plan_date === body.p_date);
      if (!body.p_customers.length) {
        if (existing) plans.splice(plans.indexOf(existing), 1);
        return json(route, 200, null);
      }
      const plan = existing ?? {
        id: newId('f'),
        companyName: me.companyName,
        rep_id: body.p_rep,
        plan_date: body.p_date,
        note: null,
        customerIds: [],
      };
      plan.customerIds = [...body.p_customers];
      plan.note = body.p_note;
      if (!existing) plans.push(plan);
      return json(route, 200, plan.id);
    }

    // ---- Visits (visibility mirrors the RLS policy; writes only through check_in / check_out)
    if (url.pathname === '/rest/v1/visits') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = visits.filter((v) => v.companyName === me.companyName && (v.rep_id === me.id || canPlanFor(v.rep_id)));
      const eq = (key: string) => url.searchParams.get(key)?.replace('eq.', '');
      if (eq('rep_id')) rows = rows.filter((v) => v.rep_id === eq('rep_id'));
      if (eq('customer_id')) rows = rows.filter((v) => v.customer_id === eq('customer_id'));
      if (url.searchParams.get('check_out_at') === 'is.null') rows = rows.filter((v) => !v.check_out_at);
      for (const f of url.searchParams.getAll('check_in_at')) {
        const [op, ...rest] = f.split('.');
        const at = rest.join('.');
        rows = rows.filter((v) => (op === 'gte' ? v.check_in_at >= at : op === 'lt' ? v.check_in_at < at : true));
      }
      rows.sort((a, b) => a.check_in_at.localeCompare(b.check_in_at));
      if (url.searchParams.get('order') === 'check_in_at.desc') rows.reverse();
      const limit = Number(url.searchParams.get('limit') ?? 0);
      if (limit) rows = rows.slice(0, limit);
      return reply(
        rows.map(({ companyName, ...v }) => {
          void companyName;
          const c = customers.find((x) => x.id === v.customer_id);
          return {
            ...v,
            customers: c ? { name: c.name, lat: c.lat, lng: c.lng } : null,
            profiles: { full_name: byId(v.rep_id)?.fullName ?? '' },
          };
        }),
      );
    }

    if (url.pathname === '/rest/v1/rpc/check_in') {
      const body = req.postDataJSON() as {
        p_customer: string;
        p_lat: number | null;
        p_lng: number | null;
        p_accuracy: number | null;
      };
      const customer = customers.find((c) => c.id === body.p_customer && visible(c));
      if (!me || !customer) return json(route, 400, { message: 'customer not found' });
      const open = visits.find((v) => v.rep_id === me.id && !v.check_out_at);
      if (open) {
        const name = customers.find((c) => c.id === open.customer_id)?.name;
        return json(route, 400, { message: `already checked in at ${name}` });
      }
      const plan = plans.find((p) => p.rep_id === me.id && p.plan_date === localDate());
      const v: FakeVisit = {
        id: newId('a'),
        companyName: me.companyName,
        rep_id: me.id,
        customer_id: customer.id,
        plan_item_id: plan?.customerIds.includes(customer.id) ? `${plan.id}-${customer.id}` : null,
        check_in_at: new Date().toISOString(),
        check_in_lat: body.p_lat,
        check_in_lng: body.p_lng,
        check_in_accuracy: body.p_accuracy,
        check_out_at: null,
        outcome: null,
        notes: null,
        photo_path: null,
      };
      visits.push(v);
      return json(route, 200, v.id);
    }

    if (url.pathname === '/rest/v1/rpc/check_out') {
      const body = req.postDataJSON() as {
        p_visit: string;
        p_outcome: string;
        p_notes: string | null;
        p_photo_path: string | null;
        p_custom: Record<string, unknown> | null;
      };
      const v = visits.find((x) => x.id === body.p_visit && x.rep_id === me?.id && !x.check_out_at);
      const cs = (me && companyOf(me.companyName).settings) ?? {};
      const outcomes = (cs['lists'] as { visit_outcomes?: string[] } | undefined)?.visit_outcomes;
      if (v && outcomes && !outcomes.includes(body.p_outcome)) {
        return json(route, 400, { message: 'choose one of the visit outcomes' });
      }
      const photoRule = (cs['rules'] as { visit_photo_required?: boolean } | undefined)?.visit_photo_required;
      if (v && photoRule && !body.p_photo_path)
        return json(route, 400, { message: 'a photo is required to check out' });
      if (!v) return json(route, 400, { message: 'no open visit to check out of' });
      if (!body.p_outcome?.trim()) return json(route, 400, { message: 'choose an outcome' });
      Object.assign(v, {
        check_out_at: new Date().toISOString(),
        outcome: body.p_outcome,
        notes: body.p_notes,
        photo_path: body.p_photo_path,
        custom: body.p_custom ?? v.custom ?? {},
      });
      if (agentSettings['visit_followup']?.enabled) {
        const c = customers.find((x) => x.id === v.customer_id);
        const contact = contacts.find((k) => k.customer_id === v.customer_id);
        const o = orders.find((x) => x.visit_id === v.id && x.status !== 'cancelled');
        const rupee = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
        let message = `Hello ${contact ? `${contact.name} ji` : (c?.name ?? '')}, thank you for your time today.`;
        if (o) message += ` We have noted your order #${o.order_no} for ${rupee(o.total)} and will arrange delivery.`;
        message += `\n– ${me?.fullName.split(' ')[0] ?? ''}, ${me?.companyName ?? ''}`;
        suggestions.push({
          id: newId('9'),
          companyName: v.companyName,
          kind: 'visit_followup',
          rep_id: v.rep_id,
          visit_id: v.id,
          customer_id: v.customer_id,
          for_date: null,
          payload: {
            summary: `Visited ${c?.name ?? ''}. Outcome: ${body.p_outcome}.${o ? ` Order #${o.order_no} for ${rupee(o.total)}.` : ''}`,
            message,
            customer_name: c?.name ?? '',
            phone: c?.phone ?? null,
          },
          ai_written: false,
          status: 'pending',
          note: null,
          created_at: new Date().toISOString(),
          decided_at: null,
        });
      }
      return route.fulfill({ status: 204, headers: CORS });
    }

    // ---- Orders (visibility mirrors the RLS policy; writes only through the two functions)
    if (url.pathname === '/rest/v1/orders') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = orders.filter((o) => o.companyName === me.companyName && (o.rep_id === me.id || canPlanFor(o.rep_id)));
      const id = url.searchParams.get('id')?.replace('eq.', '');
      if (id) rows = rows.filter((o) => o.id === id);
      const cust = url.searchParams.get('customer_id')?.replace('eq.', '');
      if (cust) rows = rows.filter((o) => o.customer_id === cust);
      const st = url.searchParams.get('status') ?? '';
      if (st.startsWith('eq.')) rows = rows.filter((o) => o.status === st.slice(3));
      if (st.startsWith('in.')) {
        const allowed = st.slice(4, -1).split(',');
        rows = rows.filter((o) => allowed.includes(o.status));
      }
      rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
      return reply(
        rows.map((o) => ({
          id: o.id,
          order_no: o.order_no,
          customer_id: o.customer_id,
          rep_id: o.rep_id,
          visit_id: o.visit_id,
          status: o.status,
          subtotal: o.subtotal,
          tax_total: o.tax_total,
          total: o.total,
          notes: o.notes,
          created_at: o.created_at,
          customers: { name: customers.find((c) => c.id === o.customer_id)?.name ?? '' },
          profiles: { full_name: byId(o.rep_id)?.fullName ?? '' },
          order_items: o.lines,
          order_events: o.events.map((e) => ({ ...e, profiles: { full_name: byId(e.by_user)?.fullName ?? '' } })),
        })),
      );
    }

    if (url.pathname === '/rest/v1/rpc/place_order') {
      const body = req.postDataJSON() as {
        p_customer: string;
        p_items: { product_id: string; qty: number }[];
        p_visit: string | null;
        p_notes: string | null;
      };
      const customer = customers.find((c) => c.id === body.p_customer && visible(c));
      if (!me || !customer) return json(route, 400, { message: 'customer not found' });
      if (!body.p_items.length) return json(route, 400, { message: 'add at least one product' });
      const r2 = (n: number) => Math.round(n * 100) / 100;
      const lines: FakeOrderLine[] = [];
      for (const [i, item] of body.p_items.entries()) {
        const p = products.find((x) => x.id === item.product_id && x.companyName === me.companyName && x.active);
        if (!p) return json(route, 400, { message: `line ${i + 1}: product not found or no longer sold` });
        const line = r2(item.qty * p.price);
        lines.push({
          product_id: p.id,
          sku: p.sku,
          name: p.name,
          unit: p.unit,
          qty: item.qty,
          price: p.price,
          tax_rate: p.tax_rate,
          line_total: line,
          tax_amount: r2((line * p.tax_rate) / 100),
          position: i + 1,
        });
      }
      const subtotal = r2(lines.reduce((a, l) => a + l.line_total, 0));
      const tax = r2(lines.reduce((a, l) => a + l.tax_amount, 0));
      const now = new Date().toISOString();
      const o: FakeOrder = {
        id: newId('b'),
        companyName: me.companyName,
        order_no: orders.filter((x) => x.companyName === me.companyName).length + 1,
        customer_id: customer.id,
        rep_id: me.id,
        visit_id: body.p_visit,
        status: 'placed',
        subtotal,
        tax_total: tax,
        total: r2(subtotal + tax),
        notes: body.p_notes,
        created_at: now,
        lines,
        events: [{ status: 'placed', note: null, by_user: me.id, at: now }],
      };
      orders.push(o);
      return json(route, 200, o.id);
    }

    if (url.pathname === '/rest/v1/rpc/set_order_status') {
      const body = req.postDataJSON() as { p_order: string; p_status: FakeOrder['status']; p_note: string | null };
      const o = orders.find(
        (x) =>
          x.id === body.p_order && x.companyName === me?.companyName && (x.rep_id === me?.id || canPlanFor(x.rep_id)),
      );
      if (!me || !o) return json(route, 400, { message: 'order not found' });
      if (!(NEXT[o.status] ?? []).includes(body.p_status)) {
        return json(route, 400, { message: `cannot change an order from ${o.status} to ${body.p_status}` });
      }
      if (!canPlanFor(o.rep_id) && !(body.p_status === 'cancelled' && o.status === 'placed')) {
        return json(route, 400, { message: 'only a manager or admin can change this order' });
      }
      if (body.p_status === 'cancelled' && !body.p_note?.trim()) {
        return json(route, 400, { message: 'give a reason for cancelling' });
      }
      o.status = body.p_status;
      o.events.push({ status: body.p_status, note: body.p_note, by_user: me.id, at: new Date().toISOString() });
      return route.fulfill({ status: 204, headers: CORS });
    }

    // ---- Bills and collections (visibility mirrors the RLS policies; writes only through the functions)
    const r2 = (n: number) => Math.round(n * 100) / 100;
    const pendingOn = (billId: string) =>
      r2(collections.filter((c) => c.bill_id === billId && c.status === 'pending').reduce((a, c) => a + c.amount, 0));
    const seesCollection = (c: FakeCollection) =>
      !!me && c.companyName === me.companyName && (c.rep_id === me.id || canPlanFor(c.rep_id));

    if (url.pathname === '/rest/v1/bills') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = bills.filter((b) => {
        const c = customers.find((x) => x.id === b.customer_id);
        return b.companyName === me.companyName && !!c && visible(c);
      });
      if ((url.searchParams.get('outstanding') ?? '') === 'gt.0') rows = rows.filter((b) => b.outstanding > 0);
      const cust = url.searchParams.get('customer_id')?.replace('eq.', '');
      if (cust) rows = rows.filter((b) => b.customer_id === cust);
      rows = [...rows].sort((a, b) => a.bill_date.localeCompare(b.bill_date));
      return reply(
        rows.map(({ companyName, ...b }) => {
          void companyName;
          return {
            ...b,
            customers: { name: customers.find((c) => c.id === b.customer_id)?.name ?? '' },
            collections: collections
              .filter((c) => c.bill_id === b.id && seesCollection(c))
              .map((c) => ({ amount: c.amount, status: c.status })),
          };
        }),
      );
    }

    if (url.pathname === '/rest/v1/collections') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = collections.filter(seesCollection);
      const st = url.searchParams.get('status')?.replace('eq.', '');
      if (st) rows = rows.filter((c) => c.status === st);
      const cust = url.searchParams.get('customer_id')?.replace('eq.', '');
      if (cust) rows = rows.filter((c) => c.customer_id === cust);
      rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
      return reply(
        rows.map(({ companyName, ...c }) => {
          void companyName;
          return {
            ...c,
            bills: { bill_no: bills.find((b) => b.id === c.bill_id)?.bill_no ?? '' },
            customers: { name: customers.find((x) => x.id === c.customer_id)?.name ?? '' },
            rep: { full_name: byId(c.rep_id)?.fullName ?? '' },
            reviewer: c.reviewed_by ? { full_name: byId(c.reviewed_by)?.fullName ?? '' } : null,
          };
        }),
      );
    }

    if (url.pathname === '/rest/v1/rpc/import_bills') {
      if (!me || me.role !== 'admin') return json(route, 400, { message: 'only admins can import bills' });
      const { p_rows } = req.postDataJSON() as {
        p_rows: {
          customer: string;
          gstin: string | null;
          bill_no: string;
          bill_date: string;
          due_date: string | null;
          amount: number;
          outstanding: number | null;
        }[];
      };
      let added = 0;
      let updated = 0;
      const errors: { row: number; error: string }[] = [];
      const norm = (t: string) => t.trim().replace(/\s+/g, ' ').toLowerCase();
      for (const [i, r] of p_rows.entries()) {
        const matches = customers.filter((c) => c.companyName === me.companyName && norm(c.name) === norm(r.customer));
        const match = matches[0];
        if (matches.length !== 1 || !match) {
          errors.push({
            row: i + 1,
            error: matches.length
              ? `more than one customer is called "${r.customer}"; add their GSTIN`
              : `no customer called "${r.customer}"`,
          });
          continue;
        }
        const out = r.outstanding ?? r.amount;
        const existing = bills.find((b) => b.companyName === me.companyName && b.bill_no === r.bill_no);
        if (existing) {
          Object.assign(existing, { bill_date: r.bill_date, due_date: r.due_date, amount: r.amount, outstanding: out });
          updated++;
        } else if (out > 0) {
          bills.push({
            id: newId('f'),
            companyName: me.companyName,
            customer_id: match.id,
            bill_no: r.bill_no,
            bill_date: r.bill_date,
            due_date: r.due_date,
            amount: r.amount,
            outstanding: out,
          });
          added++;
        }
      }
      return json(route, 200, { added, updated, errors });
    }

    if (url.pathname === '/rest/v1/rpc/record_collection') {
      const body = req.postDataJSON() as {
        p_bill: string;
        p_amount: number;
        p_method: string;
        p_reference: string | null;
        p_notes: string | null;
        p_attachment_path: string | null;
        p_visit: string | null;
      };
      const b = bills.find((x) => x.id === body.p_bill && x.companyName === me?.companyName);
      const c = b && customers.find((x) => x.id === b.customer_id);
      if (!me || !b || !c || !visible(c)) return json(route, 400, { message: 'bill not found' });
      const left = r2(b.outstanding - pendingOn(b.id));
      if (r2(body.p_amount) > left) {
        return json(route, 400, { message: `only ${Math.max(left, 0).toFixed(2)} is still due on this bill` });
      }
      if (body.p_method !== 'Cash' && !body.p_reference?.trim()) {
        return json(route, 400, { message: 'add the cheque number or payment reference' });
      }
      const lists = (companyOf(me.companyName).settings['lists'] ?? {}) as { payment_methods?: string[] };
      if (lists.payment_methods && !lists.payment_methods.includes(body.p_method)) {
        return json(route, 400, { message: `${body.p_method} is not accepted by this company` });
      }
      const rules = (companyOf(me.companyName).settings['rules'] ?? {}) as { collections_need_approval?: boolean };
      const auto = rules.collections_need_approval === false;
      if (auto) b.outstanding = r2(b.outstanding - r2(body.p_amount));
      const id = newId('a');
      collections.push({
        id,
        companyName: me.companyName,
        bill_id: b.id,
        customer_id: b.customer_id,
        rep_id: me.id,
        amount: r2(body.p_amount),
        method: body.p_method,
        reference: body.p_reference,
        notes: body.p_notes,
        attachment_path: body.p_attachment_path,
        status: auto ? 'approved' : 'pending',
        reviewed_by: null,
        reviewed_at: auto ? new Date().toISOString() : null,
        review_note: auto ? 'Approved automatically' : null,
        visit_id: body.p_visit,
        created_at: new Date().toISOString(),
      });
      return json(route, 200, id);
    }

    if (url.pathname === '/rest/v1/rpc/review_collection') {
      const body = req.postDataJSON() as { p_collection: string; p_approve: boolean; p_note: string | null };
      const c = collections.find((x) => x.id === body.p_collection);
      if (!me || !c || !seesCollection(c)) return json(route, 400, { message: 'collection not found' });
      if (!(me.role === 'admin' || (c.rep_id !== me.id && canPlanFor(c.rep_id)))) {
        return json(route, 400, { message: "only an admin or the rep's manager can approve this" });
      }
      if (c.status !== 'pending') return json(route, 400, { message: `this collection was already ${c.status}` });
      if (!body.p_approve && !body.p_note?.trim()) return json(route, 400, { message: 'give a reason for rejecting' });
      const b = bills.find((x) => x.id === c.bill_id);
      if (body.p_approve && b) b.outstanding = r2(b.outstanding - c.amount);
      Object.assign(c, {
        status: body.p_approve ? 'approved' : 'rejected',
        reviewed_by: me.id,
        reviewed_at: new Date().toISOString(),
        review_note: body.p_note?.trim() || null,
      });
      return route.fulfill({ status: 204, headers: CORS });
    }

    // ---- Leads (visibility mirrors the RLS policy; writes only through the functions)
    const seesLead = (l: FakeLead) =>
      !!me &&
      l.companyName === me.companyName &&
      (me.role === 'admin' ||
        (l.owner_id === null ? me.role === 'manager' : l.owner_id === me.id || canPlanFor(l.owner_id)));
    const phoneKey = (p: string | null) => (p ?? '').replace(/\D/g, '').slice(-10) || null;
    const stamp = () => new Date(Date.now() + seq++).toISOString();
    const logLead = (
      leadId: string,
      kind: string,
      body: string | null = null,
      from: string | null = null,
      to: string | null = null,
    ) =>
      leadActivities.push({
        id: newId('e'),
        lead_id: leadId,
        actor_id: me?.id ?? null,
        kind,
        body,
        from_status: from,
        to_status: to,
        created_at: stamp(),
      });
    const leadErr = (message: string) => json(route, 400, { message });
    const findLead = (id: string) => leads.find((l) => l.id === id && seesLead(l));

    if (url.pathname === '/rest/v1/leads') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = leads.filter(seesLead);
      if (idFilter) rows = rows.filter((l) => l.id === idFilter);
      const st = url.searchParams.get('status') ?? '';
      if (st === 'not.in.(won,lost)') rows = rows.filter((l) => l.status !== 'won' && l.status !== 'lost');
      else if (st.startsWith('eq.')) rows = rows.filter((l) => l.status === st.slice(3));
      return reply(
        rows.map(({ companyName, ...l }) => {
          void companyName;
          return { ...l, owner: l.owner_id ? { full_name: byId(l.owner_id)?.fullName ?? '' } : null };
        }),
      );
    }

    if (url.pathname === '/rest/v1/lead_activities') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const leadId = url.searchParams.get('lead_id')?.replace('eq.', '');
      const rows = leadActivities
        .filter((a) => a.lead_id === leadId && !!findLead(a.lead_id))
        .sort((a, b) => b.created_at.localeCompare(a.created_at));
      return reply(
        rows.map((a) => ({ ...a, actor: a.actor_id ? { full_name: byId(a.actor_id)?.fullName ?? '' } : null })),
      );
    }

    if (url.pathname === '/rest/v1/rpc/save_lead') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const b = req.postDataJSON() as Record<string, string | null>;
      if (!b['p_name']?.trim()) return leadErr("add the person's name");
      const existing = b['p_id'] ? findLead(b['p_id']) : undefined;
      if (b['p_id'] && !existing) return leadErr('lead not found');
      if (existing?.status === 'won') return leadErr('this lead is already a customer; edit the customer instead');
      let owner = b['p_owner'] ?? null;
      if (me.role === 'rep') owner = existing ? (owner ?? existing.owner_id) : me.id;
      if (owner && owner !== me.id && !canPlanFor(owner))
        return leadErr('you can only give leads to yourself or your own team');
      const key = phoneKey(b['p_phone'] ?? null);
      if (key) {
        const dup = leads.find(
          (l) =>
            l.companyName === me.companyName &&
            !['won', 'lost'].includes(l.status) &&
            l.id !== existing?.id &&
            phoneKey(l.phone) === key,
        );
        if (dup) {
          return leadErr(
            seesLead(dup)
              ? `the lead "${dup.name}" already has this phone number`
              : 'another rep already has a lead with this phone number',
          );
        }
        const cust = customers.find((c) => c.companyName === me.companyName && phoneKey(c.phone) === key);
        if (cust) {
          return leadErr(
            visible(cust)
              ? `"${cust.name}" is already a customer with this phone number`
              : 'a customer already has this phone number',
          );
        }
      }
      const fields = {
        name: b['p_name'].trim(),
        business: b['p_business'] ?? null,
        phone: b['p_phone'] ?? null,
        email: b['p_email'] ?? null,
        city: b['p_city'] ?? null,
        source: b['p_source'] ?? null,
        notes: b['p_notes'] ?? null,
        owner_id: owner,
        updated_at: stamp(),
        ...(b['p_custom'] ? { custom: b['p_custom'] as unknown as Record<string, unknown> } : {}),
      };
      if (existing) {
        const oldOwner = existing.owner_id;
        Object.assign(existing, fields);
        if (oldOwner !== owner) logLead(existing.id, 'assigned', owner ? (byId(owner)?.fullName ?? '') : 'Nobody');
        return json(route, 200, existing.id);
      }
      const l: FakeLead = {
        id: newId('b'),
        companyName: me.companyName,
        ...fields,
        status: 'new',
        deal_value: null,
        expected_close: null,
        next_follow_up: null,
        lost_reason: null,
        converted_customer_id: null,
        created_at: stamp(),
      };
      leads.push(l);
      logLead(l.id, 'created', null, null, 'new');
      return json(route, 200, l.id);
    }

    if (url.pathname === '/rest/v1/rpc/set_lead_status') {
      const b = req.postDataJSON() as { p_lead: string; p_status: string; p_note: string | null };
      const l = findLead(b.p_lead);
      if (!me || !l) return leadErr('lead not found');
      if (l.status === 'won') return leadErr('this lead is already a customer');
      if (b.p_status === 'won') return leadErr('convert the lead to a customer to mark it won');
      if (b.p_status === l.status) return route.fulfill({ status: 204, headers: CORS });
      if (['proposal', 'negotiation'].includes(b.p_status) && l.deal_value === null)
        return leadErr('add the deal value first');
      if (b.p_status === 'lost' && !b.p_note?.trim()) return leadErr('say why the lead was lost');
      const from = l.status;
      Object.assign(l, {
        status: b.p_status,
        lost_reason: b.p_status === 'lost' ? b.p_note?.trim() : null,
        next_follow_up: b.p_status === 'lost' ? null : l.next_follow_up,
        updated_at: stamp(),
      });
      logLead(l.id, 'status', b.p_note?.trim() || null, from, b.p_status);
      return route.fulfill({ status: 204, headers: CORS });
    }

    if (url.pathname === '/rest/v1/rpc/set_lead_deal') {
      const b = req.postDataJSON() as { p_lead: string; p_value: number; p_expected_close: string | null };
      const l = findLead(b.p_lead);
      if (!me || !l) return leadErr('lead not found');
      if (['won', 'lost'].includes(l.status)) return leadErr('this lead is closed');
      if (!(b.p_value > 0)) return leadErr('deal value must be more than 0');
      Object.assign(l, { deal_value: r2(b.p_value), expected_close: b.p_expected_close, updated_at: stamp() });
      logLead(l.id, 'deal', `Deal value ₹${r2(b.p_value).toLocaleString('en-IN')}`);
      return route.fulfill({ status: 204, headers: CORS });
    }

    if (url.pathname === '/rest/v1/rpc/add_lead_activity') {
      const b = req.postDataJSON() as {
        p_lead: string;
        p_kind: string;
        p_body: string | null;
        p_next_follow_up: string | null;
      };
      const l = findLead(b.p_lead);
      if (!me || !l) return leadErr('lead not found');
      if (b.p_kind === 'note' && !b.p_body?.trim()) return leadErr('write the note');
      logLead(l.id, b.p_kind, b.p_body?.trim() || null);
      const todayIso = localDate();
      l.next_follow_up =
        b.p_next_follow_up ?? (l.next_follow_up && l.next_follow_up <= todayIso ? null : l.next_follow_up);
      l.updated_at = stamp();
      if (l.status === 'new' && b.p_kind !== 'note') {
        l.status = 'contacted';
        logLead(l.id, 'status', null, 'new', 'contacted');
      }
      return route.fulfill({ status: 204, headers: CORS });
    }

    if (url.pathname === '/rest/v1/rpc/convert_lead') {
      const b = req.postDataJSON() as { p_lead: string };
      const l = findLead(b.p_lead);
      if (!me || !l) return leadErr('lead not found');
      if (l.status === 'won') return leadErr('this lead is already a customer');
      if (l.status === 'lost') return leadErr('reopen the lead before converting it');
      const key = phoneKey(l.phone);
      if (key && customers.some((c) => c.companyName === l.companyName && phoneKey(c.phone) === key)) {
        return leadErr('a customer already has this phone number');
      }
      const name = l.business ?? l.name;
      const c = seedCustomer(newId('c'), name, {
        companyName: l.companyName,
        phone: l.phone,
        email: l.email,
        city: l.city,
        assigned_to: l.owner_id,
      });
      customers.push(c);
      if (l.business) {
        contacts.push({
          id: newId('d'),
          customer_id: c.id,
          name: l.name,
          designation: null,
          phone: l.phone,
          email: l.email,
        });
      }
      const from = l.status;
      Object.assign(l, { status: 'won', converted_customer_id: c.id, next_follow_up: null, updated_at: stamp() });
      logLead(l.id, 'converted', name, from, 'won');
      return json(route, 200, c.id);
    }

    // ---- Reports and dashboard numbers (same visibility as the screens; days in the browser's time zone)
    const seesRep = (repId: string) => !!me && (repId === me.id || canPlanFor(repId));
    const dayOf = (ts: string) => localDate(new Date(ts));
    const myVisits = () => visits.filter((v) => v.companyName === me?.companyName && seesRep(v.rep_id));
    const myOrders = () =>
      orders.filter((o) => o.companyName === me?.companyName && seesRep(o.rep_id) && o.status !== 'cancelled');
    const myCollections = () => collections.filter(seesCollection);

    if (url.pathname === '/rest/v1/rpc/report') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const b = req.postDataJSON() as { p_from: string; p_to: string; p_rep: string | null };
      if (b.p_to < b.p_from) return json(route, 400, { message: 'pick a start date on or before the end date' });
      const inRange = (d: string) => d >= b.p_from && d <= b.p_to && true;
      const forRep = (r: string) => !b.p_rep || r === b.p_rep;
      const v = myVisits().filter((x) => inRange(dayOf(x.check_in_at)) && forRep(x.rep_id));
      const o = myOrders().filter((x) => inRange(dayOf(x.created_at)) && forRep(x.rep_id));
      const c = myCollections().filter(
        (x) => x.status !== 'rejected' && inRange(dayOf(x.created_at)) && forRep(x.rep_id),
      );
      const people = [...users.values()].filter(
        (u) =>
          u.companyName === me.companyName &&
          seesRep(u.id) &&
          forRep(u.id) &&
          ((u.role === 'rep' && u.active) || v.some((x) => x.rep_id === u.id) || o.some((x) => x.rep_id === u.id)),
      );
      const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
      const byRep = people
        .map((u) => {
          const mv = v.filter((x) => x.rep_id === u.id);
          const planned = plans.filter((p) => p.rep_id === u.id && inRange(p.plan_date));
          return {
            rep_id: u.id,
            rep_name: u.fullName || u.email,
            planned: sum(planned.map((p) => p.customerIds.length)),
            planned_done: mv.filter((x) => x.plan_item_id).length,
            visits: mv.length,
            shops: new Set(mv.map((x) => x.customer_id)).size,
            minutes: Math.round(
              sum(
                mv
                  .filter((x) => x.check_out_at)
                  .map((x) => (Date.parse(x.check_out_at!) - Date.parse(x.check_in_at)) / 60000),
              ),
            ),
            orders: o.filter((x) => x.rep_id === u.id).length,
            order_value: sum(o.filter((x) => x.rep_id === u.id).map((x) => x.total)),
            collected: sum(c.filter((x) => x.rep_id === u.id && x.status === 'approved').map((x) => x.amount)),
            pending: sum(c.filter((x) => x.rep_id === u.id && x.status === 'pending').map((x) => x.amount)),
          };
        })
        .sort((a, z) => a.rep_name.localeCompare(z.rep_name));
      const byDay: Record<string, unknown>[] = [];
      for (let d = b.p_from; d <= b.p_to;) {
        byDay.push({
          day: d,
          visits: v.filter((x) => dayOf(x.check_in_at) === d).length,
          orders: o.filter((x) => dayOf(x.created_at) === d).length,
          order_value: sum(o.filter((x) => dayOf(x.created_at) === d).map((x) => x.total)),
          collected: sum(c.filter((x) => dayOf(x.created_at) === d && x.status === 'approved').map((x) => x.amount)),
        });
        const next = new Date(`${d}T12:00:00`);
        next.setDate(next.getDate() + 1);
        d = localDate(next);
      }
      return json(route, 200, { from: b.p_from, to: b.p_to, by_rep: byRep, by_day: byDay });
    }

    if (url.pathname === '/rest/v1/rpc/dashboard_stats') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      const today = localDate();
      const month = today.slice(0, 8);
      const o = myOrders();
      const sum = (xs: number[]) => xs.reduce((a, x) => a + x, 0);
      const myBills = bills.filter((b) => {
        const cu = customers.find((x) => x.id === b.customer_id);
        return b.companyName === me.companyName && !!cu && visible(cu) && b.outstanding > 0;
      });
      const myLeads = leads.filter((l) => seesLead(l) && !['won', 'lost'].includes(l.status));
      return json(route, 200, {
        today,
        team_members: [...users.values()].filter(
          (u) =>
            u.companyName === me.companyName &&
            u.active &&
            u.id !== me.id &&
            (me.role !== 'rep' || u.id === me.managerId),
        ).length,
        customers: customers.filter((x) => visible(x) && x.active).length,
        products: products.filter((p) => p.active).length,
        reps_in_field: new Set(
          myVisits()
            .filter((x) => !x.check_out_at && dayOf(x.check_in_at) === today)
            .map((x) => x.rep_id),
        ).size,
        visits_today: myVisits().filter((x) => dayOf(x.check_in_at) === today).length,
        planned_today: sum(
          plans.filter((p) => p.plan_date === today && seesRep(p.rep_id)).map((p) => p.customerIds.length),
        ),
        orders_today: o.filter((x) => dayOf(x.created_at) === today).length,
        order_value_today: sum(o.filter((x) => dayOf(x.created_at) === today).map((x) => x.total)),
        orders_month: o.filter((x) => dayOf(x.created_at).startsWith(month)).length,
        order_value_month: sum(o.filter((x) => dayOf(x.created_at).startsWith(month)).map((x) => x.total)),
        orders_to_confirm: o.filter((x) => x.status === 'placed').length,
        collected_today: sum(
          myCollections()
            .filter((x) => x.status !== 'rejected' && dayOf(x.created_at) === today)
            .map((x) => x.amount),
        ),
        collections_to_review: myCollections().filter(
          (x) => x.status === 'pending' && (me.role === 'admin' || x.rep_id !== me.id),
        ).length,
        outstanding: sum(myBills.map((b) => b.outstanding)),
        overdue_bills: myBills.filter((b) => b.due_date && b.due_date < today).length,
        open_leads: myLeads.length,
        follow_ups_due: myLeads.filter((l) => l.next_follow_up && l.next_follow_up <= today).length,
      });
    }

    // ---- Assistants (suggestions visible to the rep, their manager and admins)
    const seesSuggestion = (x: FakeSuggestion) => !!me && x.companyName === me.companyName && seesRep(x.rep_id);
    if (url.pathname === '/rest/v1/agent_suggestions') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      let rows = suggestions.filter(seesSuggestion);
      const kind = url.searchParams.get('kind')?.replace('eq.', '');
      if (kind) rows = rows.filter((x) => x.kind === kind);
      const st = url.searchParams.get('status')?.replace('eq.', '');
      if (st) rows = rows.filter((x) => x.status === st);
      const visitIn = /^in\.\((.*)\)$/.exec(url.searchParams.get('visit_id') ?? '');
      if (visitIn) {
        const wanted = (visitIn[1] ?? '').split(',').map((x) => x.replace(/"/g, ''));
        rows = rows.filter((x) => x.visit_id && wanted.includes(x.visit_id));
      }
      rows = [...rows].sort((a, b) => b.created_at.localeCompare(a.created_at));
      return reply(
        rows.map(({ companyName, ...x }) => {
          void companyName;
          return { ...x, rep: { full_name: byId(x.rep_id)?.fullName ?? '' } };
        }),
      );
    }

    if (url.pathname === '/rest/v1/rpc/decide_followup') {
      const b = req.postDataJSON() as { p_suggestion: string; p_decision: string; p_message: string | null };
      const x = suggestions.find((y) => y.id === b.p_suggestion && y.kind === 'visit_followup');
      if (!me || !x || x.rep_id !== me.id) return json(route, 400, { message: 'follow-up not found' });
      if (x.status !== 'pending') return json(route, 400, { message: `this follow-up was already ${x.status}` });
      if (b.p_decision === 'sent' && !b.p_message?.trim())
        return json(route, 400, { message: 'the message must be 1 to 1500 characters' });
      Object.assign(x, {
        status: b.p_decision,
        decided_at: new Date().toISOString(),
        payload: b.p_decision === 'sent' ? { ...x.payload, sent_message: b.p_message?.trim() } : x.payload,
      });
      return route.fulfill({ status: 204, headers: CORS });
    }

    if (url.pathname === '/functions/v1/ai-wording') {
      return json(route, 200, { done: false, reason: 'AI wording is off' });
    }

    if (url.pathname === '/rest/v1/rpc/run_beat_planner') {
      if (!me || !['admin', 'manager'].includes(me.role))
        return json(route, 400, { message: 'only admins and managers can plan visits' });
      const b = req.postDataJSON() as { p_date: string };
      let created = 0;
      const reps = [...users.values()].filter(
        (u) => u.companyName === me.companyName && u.role === 'rep' && u.active && canPlanFor(u.id),
      );
      for (const r of reps) {
        const stops = customers
          .filter((c) => c.companyName === me.companyName && c.active && c.assigned_to === r.id)
          .map((c) => {
            const due = bills
              .filter((x) => x.customer_id === c.id && x.outstanding > 0)
              .reduce((a, x) => a + x.outstanding, 0);
            return {
              customer_id: c.id,
              name: c.name,
              lat: c.lat,
              lng: c.lng,
              score: due ? 50 : 30,
              reasons: due ? [`₹${due.toLocaleString('en-IN')} due`] : ['Never visited'],
            };
          })
          .sort((a, z) => z.score - a.score);
        const existing = suggestions.findIndex(
          (x) => x.kind === 'beat_plan' && x.status === 'pending' && x.rep_id === r.id && x.for_date === b.p_date,
        );
        if (existing >= 0) suggestions.splice(existing, 1);
        if (!stops.length) continue;
        suggestions.push({
          id: newId('9'),
          companyName: me.companyName,
          kind: 'beat_plan',
          rep_id: r.id,
          visit_id: null,
          customer_id: null,
          for_date: b.p_date,
          payload: { stops, replaces_plan: plans.some((p) => p.rep_id === r.id && p.plan_date === b.p_date) },
          ai_written: false,
          status: 'pending',
          note: null,
          created_at: new Date().toISOString(),
          decided_at: null,
        });
        created++;
      }
      return json(route, 200, { created, reps: reps.length });
    }

    if (url.pathname === '/rest/v1/rpc/decide_plan') {
      const b = req.postDataJSON() as {
        p_suggestion: string;
        p_approve: boolean;
        p_customers: string[] | null;
        p_note: string | null;
      };
      const x = suggestions.find((y) => y.id === b.p_suggestion && y.kind === 'beat_plan');
      if (!me || !x || !canPlanFor(x.rep_id) || x.rep_id === me.id)
        return json(route, 400, { message: 'plan not found' });
      if (x.status !== 'pending') return json(route, 400, { message: `this plan was already ${x.status}` });
      let idsOut: string[] = [];
      if (b.p_approve) {
        idsOut = b.p_customers ?? (x.payload['stops'] as { customer_id: string }[]).map((st) => st.customer_id);
        if (!idsOut.length) return json(route, 400, { message: 'keep at least one shop in the plan' });
        const old = plans.findIndex((p) => p.rep_id === x.rep_id && p.plan_date === x.for_date);
        if (old >= 0) plans.splice(old, 1);
        plans.push({
          id: newId('p'),
          companyName: x.companyName,
          rep_id: x.rep_id,
          plan_date: x.for_date ?? '',
          note: b.p_note ?? 'Planned by the visit planner',
          customerIds: idsOut,
        });
      }
      Object.assign(x, {
        status: b.p_approve ? 'approved' : 'rejected',
        decided_at: new Date().toISOString(),
        note: b.p_note,
        payload: b.p_approve ? { ...x.payload, approved_customers: idsOut } : x.payload,
      });
      return route.fulfill({ status: 204, headers: CORS });
    }

    if (url.pathname === '/rest/v1/rpc/agent_overview') {
      if (!me) return json(route, 401, { message: 'JWT required' });
      return json(route, 200, {
        visit_followup: agentSettings['visit_followup'],
        beat_planner: agentSettings['beat_planner'],
        ai_wording: { ...agentSettings['ai_wording'], spent_this_month: 0 },
      });
    }

    if (url.pathname === '/rest/v1/rpc/save_agent_setting') {
      if (!me || me.role !== 'admin') return json(route, 400, { message: 'only admins can change assistant settings' });
      const b = req.postDataJSON() as { p_agent: string; p_enabled: boolean; p_options: Record<string, number> };
      agentSettings[b.p_agent] = {
        enabled: b.p_enabled,
        options: { ...agentSettings[b.p_agent]?.options, ...b.p_options },
      };
      return json(route, 200, agentSettings[b.p_agent]);
    }

    if (url.pathname === '/rest/v1/agent_runs' || url.pathname === '/rest/v1/audit_log') {
      return reply([]);
    }

    // ---- Company settings (admin only; the real function also checks every list and field)
    if (url.pathname === '/rest/v1/rpc/save_company_settings') {
      if (!me || me.role !== 'admin') return json(route, 400, { message: 'only admins can change settings' });
      const body = req.postDataJSON() as { p_settings: Record<string, unknown>; p_tax_label: string | null };
      const lists = (body.p_settings['lists'] ?? {}) as Record<string, unknown>;
      if (!(lists['visit_outcomes'] as unknown[] | undefined)?.length) {
        return json(route, 400, { message: 'visit outcomes needs at least 1 item(s)' });
      }
      const c = companyOf(me.companyName);
      c.settings = body.p_settings;
      if (body.p_tax_label) c.tax_label = body.p_tax_label;
      return json(route, 200, c.settings);
    }

    // ---- Storage: upload, signed link, and download of visit photos
    const upload = /^\/storage\/v1\/object\/(visit-photos|collection-proofs)\/(.+)$/.exec(url.pathname);
    if (upload && req.method() === 'POST') {
      const path = decodeURIComponent(upload[2] ?? '');
      if (!me || !path.startsWith(`company-${me.companyName}/${me.id}/`)) {
        return json(route, 403, { statusCode: '403', error: 'Unauthorized', message: RLS_ERROR.message });
      }
      // supabase-js wraps the file in multipart form data; keep just the JPEG bytes.
      const raw = req.postDataBuffer() ?? Buffer.alloc(0);
      const start = raw.indexOf(Buffer.from([0xff, 0xd8, 0xff]));
      const end = raw.lastIndexOf(Buffer.from([0xff, 0xd9]));
      files.set(path, start >= 0 && end > start ? raw.subarray(start, end + 2) : raw);
      return json(route, 200, { Id: path, Key: `${upload[1]}/${path}` });
    }
    const sign = /^\/storage\/v1\/object\/sign\/(visit-photos|collection-proofs)\/(.+)$/.exec(url.pathname);
    if (sign && req.method() === 'POST') {
      const path = decodeURIComponent(sign[2] ?? '');
      return json(route, 200, { signedURL: `/object/sign/${sign[1]}/${path}?token=fake` });
    }
    if (sign && req.method() === 'GET') {
      const body = files.get(decodeURIComponent(sign[2] ?? ''));
      if (!body) return json(route, 404, { message: 'not found' });
      return route.fulfill({ status: 200, headers: { ...CORS, 'content-type': 'image/jpeg' }, body });
    }

    return json(route, 404, { message: `not mocked: ${req.method()} ${url.pathname}` });
  });

  return {
    resends: () => resends,
    inviteLink(email: string) {
      const user = users.get(email);
      if (!user) throw new Error(`no invited user ${email}`);
      const s = sessionFor(user);
      return `/set-password#access_token=${s.access_token}&expires_at=${s.expires_at}&expires_in=3600&refresh_token=${s.refresh_token}&token_type=bearer&type=invite`;
    },
    user: (email: string) => users.get(email),
    customers: () => customers,
    contacts: () => contacts,
    products: () => products,
    plans: () => plans,
    visits: () => visits,
    files: () => files,
    orders: () => orders,
    bills: () => bills,
    collections: () => collections,
    leads: () => leads,
    leadActivities: () => leadActivities,
    company: (name = 'Acme Traders') => companyOf(name),
    suggestions: () => suggestions,
  };
}
