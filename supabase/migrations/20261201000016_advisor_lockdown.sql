-- Security Advisor follow-up (2026-12-05). Brings the migrations in line with the live project.
--
-- 1. private.order_counters: RLS on, no policies. Live already has this (Supabase's "auto-enable RLS"
--    option turned it on). Only place_order (security definer, owned by the table owner) touches the
--    table, and the owner is not bound by RLS, so order numbering is unaffected; anyone else sees nothing.
alter table private.order_counters enable row level security;

-- 2. public.rls_auto_enable(): created by that Supabase dashboard option, not by us. It is an event
--    trigger function and must never be callable through the API. It only exists on projects where the
--    option is on, so the revoke is skipped elsewhere (fresh setups, the test database).
do $$
begin
  if to_regprocedure('public.rls_auto_enable()') is not null then
    revoke execute on function public.rls_auto_enable() from public, anon, authenticated;
  end if;
end
$$;
