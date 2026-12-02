-- Step 13: fixes from the security audit.
--
-- 1. Profiles: a non-admin could edit their own email, invited_at and joined_at through the table
--    (only name, phone and photo are meant to be theirs). The email is what managers see and what
--    invites match on, so it is now read-only for everyone but admins; joined_at only ever moves from
--    empty to set (mark_joined), never back.
create or replace function private.guard_profile_update() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if new.user_id <> old.user_id or new.company_id <> old.company_id then
    raise exception 'user_id and company_id cannot change';
  end if;

  if (new.role, new.manager_id, new.active) is distinct from (old.role, old.manager_id, old.active) then
    if private.my_role() is distinct from 'admin' then
      raise exception 'only an admin can change role, manager or active';
    end if;
    if new.user_id = auth.uid() then
      raise exception 'admins cannot change their own role or status';
    end if;
  end if;

  if private.my_role() is distinct from 'admin'
     and (new.email, new.invited_at) is distinct from (old.email, old.invited_at) then
    raise exception 'only an admin can change email or invite details';
  end if;
  if new.joined_at is distinct from old.joined_at and not (old.joined_at is null and new.joined_at is not null) then
    raise exception 'joined date cannot be changed';
  end if;

  if new.manager_id is not null and not exists (
    select 1 from public.profiles m
    where m.user_id = new.manager_id and m.company_id = new.company_id and m.role in ('admin', 'manager')
  ) then
    raise exception 'manager must be an admin or manager in the same company';
  end if;

  return new;
end $$;

-- 2. Managers cannot be their own manager, and a manager chain may not loop (A manages B manages A),
--    which would let two managers see each other's teams through can_plan_for.
create or replace function private.guard_manager_loop() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  cur   uuid := new.manager_id;
  steps int := 0;
begin
  while cur is not null and steps < 50 loop
    if cur = new.user_id then
      raise exception 'that would make a manager report to themselves';
    end if;
    select manager_id into cur from public.profiles where user_id = cur;
    steps := steps + 1;
  end loop;
  return new;
end $$;

create trigger profiles_manager_loop before insert or update of manager_id on public.profiles
  for each row when (new.manager_id is not null) execute function private.guard_manager_loop();

-- 3. Functions in the private schema were executable by PUBLIC (Postgres' default). The API never
--    exposes this schema, but as defence in depth only the helpers that RLS policies and
--    caller-run functions need stay executable, and only by signed-in users.
revoke execute on all functions in schema private from public, anon, authenticated;
-- Note: per-schema default privileges cannot take PUBLIC's execute right away, so every later migration
-- that adds private functions ends with the same revoke (audit.test.mjs fails if one forgets).
grant execute on function
  private.my_company_id(),
  private.my_role(),
  private.my_manager_id(),
  private.my_timezone(),
  private.can_plan_for(uuid),
  private.on_my_plan(uuid),
  private.can_see_customer(uuid),
  private.can_see_visit_photo(text),
  private.can_see_lead_owner(uuid)
to authenticated;
