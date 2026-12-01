-- Step 4: customers + contact persons, RLS, and a bulk CSV import.
-- Who sees what: admins and managers see every customer in the company;
-- a field rep sees only the customers assigned to them.

-- ---------------------------------------------------------------- tables
create table public.customers (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default private.my_company_id() references public.companies (id) on delete cascade,
  name         text not null check (char_length(trim(name)) between 1 and 160),
  category     text check (char_length(category) <= 60),
  phone        text check (char_length(phone) <= 30),
  email        text check (char_length(email) <= 160),
  address      text check (char_length(address) <= 500),
  city         text check (char_length(city) <= 80),
  pincode      text check (char_length(pincode) <= 12),
  gstin        text check (char_length(gstin) <= 15),
  lat          double precision check (lat between -90 and 90),
  lng          double precision check (lng between -180 and 180),
  assigned_to  uuid references public.profiles (user_id) on delete set null,
  custom       jsonb not null default '{}'::jsonb,
  active       boolean not null default true,
  created_by   uuid default auth.uid() references public.profiles (user_id) on delete set null,
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check ((lat is null) = (lng is null)),
  unique (id, company_id)
);
create index customers_company_name_idx on public.customers (company_id, name);
create index customers_assigned_idx on public.customers (assigned_to);

create table public.contacts (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default private.my_company_id(),
  customer_id  uuid not null,
  name         text not null check (char_length(trim(name)) between 1 and 120),
  designation  text check (char_length(designation) <= 80),
  phone        text check (char_length(phone) <= 30),
  email        text check (char_length(email) <= 160),
  created_at   timestamptz not null default now(),
  -- A contact always belongs to a customer of the same company.
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete cascade
);
create index contacts_customer_idx on public.contacts (customer_id);

-- ---------------------------------------------------------------- guard
-- company_id never changes; the assigned person must be an active member of the same company.
create function private.guard_customer() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' and auth.uid() is not null then
    new.created_by := auth.uid();
  end if;
  if tg_op = 'UPDATE' then
    if new.company_id <> old.company_id then
      raise exception 'company cannot be changed';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;

  if new.assigned_to is not null
     and (tg_op = 'INSERT' or new.assigned_to is distinct from old.assigned_to)
     and not exists (
       select 1 from public.profiles p
       where p.user_id = new.assigned_to and p.company_id = new.company_id and p.active
     ) then
    raise exception 'assigned person must be an active member of this company';
  end if;
  return new;
end $$;

create trigger customers_guard before insert or update on public.customers
  for each row execute function private.guard_customer();

-- ---------------------------------------------------------------- grants
revoke all on public.customers from anon, authenticated;
revoke all on public.contacts  from anon, authenticated;
grant select, insert, update, delete on public.customers to authenticated;
grant select, insert, update, delete on public.contacts  to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.customers enable row level security;
alter table public.contacts  enable row level security;

create policy customers_select on public.customers for select to authenticated
  using (
    company_id = private.my_company_id()
    and (private.my_role() in ('admin', 'manager') or assigned_to = auth.uid())
  );

-- A rep can add customers, but only assigned to themselves.
create policy customers_insert on public.customers for insert to authenticated
  with check (
    company_id = private.my_company_id()
    and (private.my_role() in ('admin', 'manager') or assigned_to = auth.uid())
  );

-- A rep can edit their own customers but cannot hand them to someone else.
create policy customers_update on public.customers for update to authenticated
  using (
    company_id = private.my_company_id()
    and (private.my_role() in ('admin', 'manager') or assigned_to = auth.uid())
  )
  with check (
    company_id = private.my_company_id()
    and (private.my_role() in ('admin', 'manager') or assigned_to = auth.uid())
  );

create policy customers_delete_admin on public.customers for delete to authenticated
  using (company_id = private.my_company_id() and private.my_role() = 'admin');

-- Contacts follow their customer: if you can see the customer, you can manage its contacts.
create policy contacts_all on public.contacts for all to authenticated
  using (
    company_id = private.my_company_id()
    and exists (select 1 from public.customers c where c.id = customer_id)
  )
  with check (
    company_id = private.my_company_id()
    and exists (select 1 from public.customers c where c.id = customer_id)
  );

-- ---------------------------------------------------------------- import
-- Inserts many customers (and an optional contact each) in one transaction, as the caller,
-- so RLS still applies. Rows whose phone matches an existing customer are skipped.
-- Any bad row aborts the whole import, with its row number in the message.
create function public.import_customers(p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  r          jsonb;
  i          int := 0;
  inserted   int := 0;
  skipped    int := 0;
  new_id     uuid;
  digits     text;
begin
  if private.my_role() is null or private.my_role() not in ('admin', 'manager') then
    raise exception 'only admins and managers can import customers';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a list';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'import at most 5000 rows at a time';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    i := i + 1;
    digits := right(regexp_replace(coalesce(r ->> 'phone', ''), '\D', '', 'g'), 10);
    if digits <> '' and exists (
      select 1 from public.customers c
      where c.company_id = private.my_company_id()
        and right(regexp_replace(coalesce(c.phone, ''), '\D', '', 'g'), 10) = digits
    ) then
      skipped := skipped + 1;
      continue;
    end if;

    begin
      insert into public.customers (name, category, phone, email, address, city, pincode, gstin, lat, lng, assigned_to)
      values (
        trim(r ->> 'name'),
        nullif(trim(r ->> 'category'), ''),
        nullif(trim(r ->> 'phone'), ''),
        nullif(lower(trim(r ->> 'email')), ''),
        nullif(trim(r ->> 'address'), ''),
        nullif(trim(r ->> 'city'), ''),
        nullif(trim(r ->> 'pincode'), ''),
        nullif(upper(trim(r ->> 'gstin')), ''),
        (r ->> 'lat')::double precision,
        (r ->> 'lng')::double precision,
        (r ->> 'assigned_to')::uuid
      )
      returning id into new_id;

      if nullif(trim(r ->> 'contact_name'), '') is not null then
        insert into public.contacts (customer_id, name, designation, phone, email)
        values (
          new_id,
          trim(r ->> 'contact_name'),
          nullif(trim(r ->> 'contact_designation'), ''),
          nullif(trim(r ->> 'contact_phone'), ''),
          nullif(lower(trim(r ->> 'contact_email')), '')
        );
      end if;
    exception when others then
      raise exception 'Row %: %', i, sqlerrm;
    end;
    inserted := inserted + 1;
  end loop;

  return jsonb_build_object('inserted', inserted, 'skipped', skipped);
end $$;

revoke execute on function public.import_customers(jsonb) from public, anon;
grant execute on function public.import_customers(jsonb) to authenticated;
