// invite-user: an admin invites a manager or field rep by email.
// Runs on Supabase Edge Functions (Deno). It holds the service_role key, which must never reach the app.
// Flow: check the caller's login -> Supabase Auth sends the invite email (SMTP = Resend)
//       -> public.invite_profile() re-checks admin + company and creates the profile.
import { createClient } from 'npm:@supabase/supabase-js@2.120.0';
import type { SupabaseClient } from 'npm:@supabase/supabase-js@2.120.0';

const SUPABASE_URL = Deno.env.get('SUPABASE_URL') ?? '';
const ANON_KEY = Deno.env.get('SUPABASE_ANON_KEY') ?? '';
const SERVICE_KEY = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
const SITE_URL = Deno.env.get('SITE_URL') ?? '';

const cors = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
};

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;
const ROLES = ['manager', 'rep'] as const;
type InviteRole = (typeof ROLES)[number];

interface InviteBody {
  email: string;
  fullName: string;
  role: InviteRole;
  managerId: string | null;
}

function reply(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...cors, 'Content-Type': 'application/json' },
  });
}

function parseBody(raw: unknown): InviteBody | string {
  if (typeof raw !== 'object' || raw === null) return 'Invalid request.';
  const r = raw as Record<string, unknown>;
  const email = typeof r['email'] === 'string' ? r['email'].trim().toLowerCase() : '';
  const fullName = typeof r['fullName'] === 'string' ? r['fullName'].trim() : '';
  const role = r['role'];
  const managerId = typeof r['managerId'] === 'string' && r['managerId'] ? r['managerId'] : null;
  if (!EMAIL_RE.test(email) || email.length > 254) return 'Enter a valid email.';
  if (!fullName || fullName.length > 120) return 'Enter a name (max 120 characters).';
  if (!ROLES.includes(role as InviteRole)) return 'Role must be manager or field rep.';
  return { email, fullName, role: role as InviteRole, managerId };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// A fresh link for someone invited earlier who has not joined yet (invite links work once, for 24 hours).
async function resend(admin: SupabaseClient, companyId: string, target: unknown): Promise<Response> {
  if (typeof target !== 'string' || !UUID_RE.test(target)) return reply(400, { error: 'Invalid request.' });
  const { data: person } = await admin
    .from('profiles')
    .select('company_id, email, active, joined_at')
    .eq('user_id', target)
    .maybeSingle<{
      company_id: string;
      email: string | null;
      active: boolean;
      joined_at: string | null;
    }>();
  if (!person || person.company_id !== companyId || !person.email) {
    return reply(404, { error: 'This person is not on your team.' });
  }
  if (person.joined_at) return reply(409, { error: 'They have already joined. They can sign in.' });
  if (!person.active)
    return reply(409, {
      error: 'Turn this person back on before sending a new invite.',
    });

  const redirectTo = `${SITE_URL}/set-password`;
  const { error } = await admin.auth.admin.inviteUserByEmail(person.email, {
    redirectTo,
  });
  if (!error) return reply(200, { sent: 'invite' });
  // Supabase only re-sends invites to unconfirmed emails. Opening the old link confirms it, so then send a
  // password-setup link instead; the set-password page accepts both.
  const confirmed = error.code === 'email_exists' || /already/i.test(error.message);
  if (!confirmed) return reply(400, { error: 'Could not send the invite. Try again.' });
  const { error: resetError } = await admin.auth.resetPasswordForEmail(person.email, { redirectTo });
  if (resetError) return reply(400, { error: 'Could not send the invite. Try again.' });
  return reply(200, { sent: 'recovery' });
}

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (req.method !== 'POST') return reply(405, { error: 'Method not allowed.' });
  if (!SUPABASE_URL || !ANON_KEY || !SERVICE_KEY || !SITE_URL)
    return reply(500, { error: 'Server is not configured.' });

  // 1. Who is calling? Use their own token, so a forged body cannot pretend to be someone else.
  const authHeader = req.headers.get('Authorization') ?? '';
  const asCaller = createClient(SUPABASE_URL, ANON_KEY, {
    global: { headers: { Authorization: authHeader } },
    auth: { persistSession: false },
  });
  const { data: userData, error: userError } = await asCaller.auth.getUser();
  if (userError || !userData.user) return reply(401, { error: 'Please sign in again.' });
  const callerId = userData.user.id;

  const raw: unknown = await req.json().catch(() => null);
  const admin = createClient(SUPABASE_URL, SERVICE_KEY, {
    auth: { persistSession: false },
  });

  // 2. Quick check before sending any email (invite_profile checks again inside the database).
  const { data: me } = await admin
    .from('profiles')
    .select('role, active, company_id')
    .eq('user_id', callerId)
    .maybeSingle<{ role: string; active: boolean; company_id: string }>();
  if (!me || me.role !== 'admin' || !me.active) return reply(403, { error: 'Only an admin can invite people.' });

  const resendTo = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>)['resendTo'] : undefined;
  if (resendTo !== undefined) return resend(admin, me.company_id, resendTo);

  const body = parseBody(raw);
  if (typeof body === 'string') return reply(400, { error: body });

  // 3. Create the login and send the invite email.
  const { data: invited, error: inviteError } = await admin.auth.admin.inviteUserByEmail(body.email, {
    data: { full_name: body.fullName },
    redirectTo: `${SITE_URL}/set-password`,
  });
  if (inviteError || !invited.user) {
    const exists = inviteError?.code === 'email_exists' || /already/i.test(inviteError?.message ?? '');
    return reply(exists ? 409 : 400, {
      error: exists ? 'This email already has a FieldPulse account.' : 'Could not send the invite. Try again.',
    });
  }

  // 4. Create the profile in the admin's company. Undo the login if this fails.
  const { error: profileError } = await admin.rpc('invite_profile', {
    p_caller: callerId,
    p_user_id: invited.user.id,
    p_email: body.email,
    p_full_name: body.fullName,
    p_role: body.role,
    p_manager_id: body.managerId,
  });
  if (profileError) {
    await admin.auth.admin.deleteUser(invited.user.id);
    return reply(400, { error: profileError.message });
  }

  return reply(200, { userId: invited.user.id });
});
