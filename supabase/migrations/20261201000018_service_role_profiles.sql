-- invite-user (Edge Function, service_role) reads the caller's profile to check they are an active admin.
-- Newer Supabase projects no longer give service_role table rights by default, so that read failed and every
-- invite answered "Only an admin can invite people." Grant only the read it needs; it still bypasses RLS as before.
grant select on public.profiles to service_role;
