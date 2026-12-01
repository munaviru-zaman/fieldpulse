-- Step 1: companies + profiles, RLS, and sign-up that creates a company with its admin.
-- Rules: every table has company_id (companies is the tenant itself); RLS enabled in this same file.

-- Helpers live in a schema that the Supabase API does not expose.
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to authenticated;

create type public.app_role as enum ('admin', 'manager', 'rep');

-- ---------------------------------------------------------------- tables
create table public.companies (
  id          uuid primary key default gen_random_uuid(),
  name        text not null check (char_length(trim(name)) between 2 and 120),
  currency    text not null default 'INR',
  tax_label   text not null default 'GST',
  timezone    text not null default 'Asia/Kolkata',
  settings    jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now()
);

create table public.profiles (
  user_id     uuid primary key references auth.users (id) on delete cascade,
  company_id  uuid not null references public.companies (id) on delete cascade,
  role        public.app_role not null,
  full_name   text not null default '' check (char_length(full_name) <= 120),
  email       text,
  phone       text check (char_length(phone) <= 30),
  photo_url   text,
  manager_id  uuid references public.profiles (user_id) on delete set null,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (company_id, user_id)
);
create index profiles_company_idx on public.profiles (company_id);
create index profiles_manager_idx on public.profiles (manager_id);

-- ---------------------------------------------------------------- helpers
-- security definer so policies can read profiles without recursing into profiles' own RLS.
create function private.my_company_id() returns uuid
language sql stable security definer set search_path = ''
as $$ select company_id from public.profiles where user_id = auth.uid() and active $$;

create function private.my_role() returns public.app_role
language sql stable security definer set search_path = ''
as $$ select role from public.profiles where user_id = auth.uid() and active $$;

create function private.my_manager_id() returns uuid
language sql stable security definer set search_path = ''
as $$ select manager_id from public.profiles where user_id = auth.uid() and active $$;

grant execute on function private.my_company_id() to authenticated;
grant execute on function private.my_role() to authenticated;
grant execute on function private.my_manager_id() to authenticated;

-- ---------------------------------------------------------------- grants
revoke all on public.companies from anon, authenticated;
revoke all on public.profiles  from anon, authenticated;
grant select, update on public.companies to authenticated;
grant select, update on public.profiles  to authenticated;
-- No insert/delete for clients: companies and admins are created by the sign-up trigger;
-- staff are added by the invite function (step 3).

-- ---------------------------------------------------------------- RLS
alter table public.companies enable row level security;
alter table public.profiles  enable row level security;

create policy companies_select on public.companies for select to authenticated
  using (id = private.my_company_id());

create policy companies_update_admin on public.companies for update to authenticated
  using (id = private.my_company_id() and private.my_role() = 'admin')
  with check (id = private.my_company_id());

-- Admins and managers see everyone in their company; reps see themselves and their manager.
create policy profiles_select on public.profiles for select to authenticated
  using (
    company_id = private.my_company_id()
    and (
      private.my_role() in ('admin', 'manager')
      or user_id = auth.uid()
      or user_id = private.my_manager_id()
    )
  );

-- Admins update anyone in their company; others update only their own row.
-- Which columns non-admins may change is enforced by the trigger below.
create policy profiles_update on public.profiles for update to authenticated
  using (
    company_id = private.my_company_id()
    and (private.my_role() = 'admin' or user_id = auth.uid())
  )
  with check (company_id = private.my_company_id());

-- ---------------------------------------------------------------- guards
create function private.guard_profile_update() returns trigger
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

  if new.manager_id is not null and not exists (
    select 1 from public.profiles m
    where m.user_id = new.manager_id and m.company_id = new.company_id and m.role in ('admin', 'manager')
  ) then
    raise exception 'manager must be an admin or manager in the same company';
  end if;

  return new;
end $$;

create trigger profiles_guard before update on public.profiles
  for each row execute function private.guard_profile_update();

create function private.guard_company_update() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if new.id <> old.id or new.created_at <> old.created_at then
    raise exception 'id and created_at cannot change';
  end if;
  return new;
end $$;

create trigger companies_guard before update on public.companies
  for each row execute function private.guard_company_update();

-- ---------------------------------------------------------------- sign-up
-- A self sign-up with company_name in its metadata creates a new company and makes the user its admin.
-- Users without company_name (invited staff, step 3) get their profile from the invite flow instead.
-- Any company_id or role sent in metadata is ignored, so nobody can join another company by signing up.
create function private.handle_new_user() returns trigger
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

  insert into public.profiles (user_id, company_id, role, full_name, email)
  values (
    new.id, v_company_id, 'admin',
    left(trim(coalesce(new.raw_user_meta_data ->> 'full_name', '')), 120),
    new.email
  );
  return new;
end $$;

create trigger on_auth_user_created after insert on auth.users
  for each row execute function private.handle_new_user();
