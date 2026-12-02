-- Step 7: visits. A person checks in at a shop (GPS point and server time), then checks out
-- with an outcome, notes and an optional photo.
-- Who sees what:
--   admin   - every visit in the company
--   manager - their own visits and their reps' visits
--   rep     - their own visits only
-- Visits are written only through check_in() / check_out(), so times come from the server
-- and nobody can edit someone else's visit or back-date one.

create table public.visits (
  id                  uuid primary key default gen_random_uuid(),
  company_id          uuid not null references public.companies (id) on delete cascade,
  rep_id              uuid not null references public.profiles (user_id) on delete cascade,
  customer_id         uuid not null,
  plan_item_id        uuid references public.visit_plan_items (id) on delete set null,
  check_in_at         timestamptz not null default now(),
  check_in_lat        double precision check (check_in_lat between -90 and 90),
  check_in_lng        double precision check (check_in_lng between -180 and 180),
  check_in_accuracy   real check (check_in_accuracy >= 0),
  check_out_at        timestamptz,
  check_out_lat       double precision check (check_out_lat between -90 and 90),
  check_out_lng       double precision check (check_out_lng between -180 and 180),
  check_out_accuracy  real check (check_out_accuracy >= 0),
  outcome             text check (char_length(outcome) <= 60),
  notes               text check (char_length(notes) <= 2000),
  photo_path          text check (char_length(photo_path) <= 300),
  custom              jsonb not null default '{}'::jsonb,
  created_at          timestamptz not null default now(),
  check ((check_in_lat is null) = (check_in_lng is null)),
  check ((check_out_lat is null) = (check_out_lng is null)),
  check (check_out_at is null or check_out_at >= check_in_at),
  -- Visit history is kept: a customer with visits cannot be deleted (mark it inactive instead).
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete restrict
);
-- One open visit per person at a time.
create unique index visits_one_open_idx on public.visits (rep_id) where check_out_at is null;
create index visits_rep_time_idx on public.visits (rep_id, check_in_at);
create index visits_customer_time_idx on public.visits (customer_id, check_in_at desc);
create index visits_company_time_idx on public.visits (company_id, check_in_at);

-- ---------------------------------------------------------------- helpers
-- Same rule as the customers select policy, usable from security definer functions.
create function private.can_see_customer(p_customer uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.customers c
    where c.id = p_customer
      and c.company_id = private.my_company_id()
      and (
        private.my_role() in ('admin', 'manager')
        or c.assigned_to = auth.uid()
        or private.on_my_plan(c.id)
      )
  )
$$;

-- Photo paths are <company_id>/<person_id>/<file>. True when the caller may open this one.
create function private.can_see_visit_photo(p_name text) returns boolean
language plpgsql stable security definer set search_path = ''
as $$
declare
  parts text[] := string_to_array(p_name, '/');
begin
  if array_length(parts, 1) <> 3 or parts[1] <> private.my_company_id()::text then
    return false;
  end if;
  if parts[2] = auth.uid()::text then
    return true;
  end if;
  if parts[2] !~ '^[0-9a-f-]{36}$' then
    return false;
  end if;
  return private.can_plan_for(parts[2]::uuid);
end $$;

grant execute on function private.can_see_customer(uuid) to authenticated;
grant execute on function private.can_see_visit_photo(text) to authenticated;

-- ---------------------------------------------------------------- grants + RLS
revoke all on public.visits from anon, authenticated;
grant select on public.visits to authenticated;

alter table public.visits enable row level security;

-- can_plan_for(rep) is true for admins and for the rep's own manager.
create policy visits_select on public.visits for select to authenticated
  using (
    company_id = private.my_company_id()
    and (rep_id = auth.uid() or private.can_plan_for(rep_id))
  );

-- ---------------------------------------------------------------- check in / out
create function public.check_in(
  p_customer uuid,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy real default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_company uuid := private.my_company_id();
  v_open    text;
  v_today   date;
  v_item    uuid;
  v_id      uuid;
begin
  if v_company is null then
    raise exception 'not signed in';
  end if;
  if not private.can_see_customer(p_customer) then
    raise exception 'customer not found';
  end if;

  select c.name into v_open
  from public.visits v join public.customers c on c.id = v.customer_id
  where v.rep_id = auth.uid() and v.check_out_at is null;
  if v_open is not null then
    raise exception 'already checked in at %', v_open;
  end if;

  -- Link the visit to today's plan (in the company's time zone) when the shop is on it.
  select (now() at time zone co.timezone)::date into v_today from public.companies co where co.id = v_company;
  select i.id into v_item
  from public.visit_plan_items i join public.visit_plans p on p.id = i.plan_id
  where p.rep_id = auth.uid() and p.plan_date = v_today and i.customer_id = p_customer;

  insert into public.visits (company_id, rep_id, customer_id, plan_item_id, check_in_lat, check_in_lng, check_in_accuracy)
  values (v_company, auth.uid(), p_customer, v_item, p_lat, p_lng, p_accuracy)
  returning id into v_id;
  return v_id;
end $$;

create function public.check_out(
  p_visit uuid,
  p_outcome text,
  p_notes text default null,
  p_photo_path text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy real default null
) returns void
language plpgsql security definer set search_path = ''
as $$
declare
  v_company uuid := private.my_company_id();
begin
  if v_company is null then
    raise exception 'not signed in';
  end if;
  if nullif(trim(p_outcome), '') is null then
    raise exception 'choose an outcome';
  end if;
  if p_photo_path is not null and p_photo_path not like v_company::text || '/' || auth.uid()::text || '/%' then
    raise exception 'photo must be one you uploaded';
  end if;

  update public.visits set
    check_out_at       = now(),
    check_out_lat      = p_lat,
    check_out_lng      = p_lng,
    check_out_accuracy = p_accuracy,
    outcome            = trim(p_outcome),
    notes              = nullif(trim(p_notes), ''),
    photo_path         = p_photo_path
  where id = p_visit and rep_id = auth.uid() and company_id = v_company and check_out_at is null;
  if not found then
    raise exception 'no open visit to check out of';
  end if;
end $$;

revoke execute on function public.check_in(uuid, double precision, double precision, real) from public, anon;
revoke execute on function public.check_out(uuid, text, text, text, double precision, double precision, real) from public, anon;
grant execute on function public.check_in(uuid, double precision, double precision, real) to authenticated;
grant execute on function public.check_out(uuid, text, text, text, double precision, double precision, real) to authenticated;

-- ---------------------------------------------------------------- photos (Supabase Storage)
-- Private bucket; files are <company_id>/<person_id>/<visit_id>.jpg.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('visit-photos', 'visit-photos', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

-- Upload only into your own folder of your own company.
create policy visit_photos_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'visit-photos'
    and (storage.foldername(name))[1] = private.my_company_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

-- Open your own photos, or your reps' photos as their manager or admin.
create policy visit_photos_select on storage.objects for select to authenticated
  using (bucket_id = 'visit-photos' and private.can_see_visit_photo(name));
