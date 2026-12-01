-- Step 3: invite managers and reps. No new tables; profiles gains invite/joined timestamps.
-- RLS on profiles is unchanged from step 1 (still per company + per role).

alter table public.profiles
  add column invited_at timestamptz,
  add column joined_at  timestamptz;

-- Company founders have joined the moment they sign up.
create or replace function private.handle_new_user() returns trigger
language plpgsql security definer set search_path = ''
as $$
declare
  v_company_name text := trim(coalesce(new.raw_user_meta_data ->> 'company_name', ''));
  v_company_id   uuid;
begin
  if v_company_name = '' then
    return new;
  end if;

  insert into public.companies (name) values (v_company_name) returning id into v_company_id;

  insert into public.profiles (user_id, company_id, role, full_name, email, joined_at)
  values (
    new.id, v_company_id, 'admin',
    left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120),
    new.email, now()
  );
  return new;
end $$;

-- Called only by the invite-user Edge Function (service_role), right after it creates the auth user.
-- It re-checks everything itself, so a bug in the function cannot put someone in the wrong company.
create function public.invite_profile(
  p_caller     uuid,
  p_user_id    uuid,
  p_email      text,
  p_full_name  text,
  p_role       public.app_role,
  p_manager_id uuid
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_company_id uuid;
begin
  select company_id into v_company_id
  from public.profiles
  where user_id = p_caller and role = 'admin' and active;

  if v_company_id is null then
    raise exception 'only an active admin can invite people';
  end if;

  if p_role not in ('manager', 'rep') then
    raise exception 'you can invite managers and field reps only';
  end if;

  if char_length(trim(coalesce(p_full_name, ''))) not between 1 and 120 then
    raise exception 'name is required (max 120 characters)';
  end if;

  if p_manager_id is not null and not exists (
    select 1 from public.profiles m
    where m.user_id = p_manager_id and m.company_id = v_company_id
      and m.role in ('admin', 'manager') and m.active
  ) then
    raise exception 'manager must be an active admin or manager in your company';
  end if;

  if exists (select 1 from public.profiles where user_id = p_user_id) then
    raise exception 'this person already belongs to a company';
  end if;

  insert into public.profiles (user_id, company_id, role, full_name, email, manager_id, invited_at)
  values (p_user_id, v_company_id, p_role, trim(p_full_name), lower(trim(p_email)), p_manager_id, now());
end $$;

revoke all on function public.invite_profile(uuid, uuid, text, text, public.app_role, uuid) from public, anon, authenticated;
grant execute on function public.invite_profile(uuid, uuid, text, text, public.app_role, uuid) to service_role;

-- The invited person calls this after setting their password.
create function public.mark_joined() returns void
language sql security definer set search_path = ''
as $$
  update public.profiles set joined_at = now()
  where user_id = auth.uid() and joined_at is null;
$$;

revoke all on function public.mark_joined() from public, anon;
grant execute on function public.mark_joined() to authenticated;
