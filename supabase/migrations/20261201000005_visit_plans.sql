-- Step 6: visit plans. A manager (or admin) builds a rep's ordered list of customers for a day;
-- the rep sees it as "Today".
-- Who sees what:
--   admin   - every plan in the company, can plan for any active rep
--   manager - plans of reps they manage (profiles.manager_id), can plan only for them
--   rep     - their own plans, read-only; they can also read the customers on those plans

-- ---------------------------------------------------------------- tables
create table public.visit_plans (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default private.my_company_id() references public.companies (id) on delete cascade,
  rep_id      uuid not null references public.profiles (user_id) on delete cascade,
  plan_date   date not null,
  note        text check (char_length(note) <= 500),
  created_by  uuid references public.profiles (user_id) on delete set null,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (company_id, rep_id, plan_date),
  unique (id, company_id)
);
create index visit_plans_rep_date_idx on public.visit_plans (rep_id, plan_date);
create index visit_plans_company_date_idx on public.visit_plans (company_id, plan_date);

create table public.visit_plan_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null default private.my_company_id() references public.companies (id) on delete cascade,
  plan_id      uuid not null,
  customer_id  uuid not null,
  sequence     int not null check (sequence between 1 and 200),
  created_at   timestamptz not null default now(),
  unique (plan_id, customer_id),
  -- Composite keys: a plan item can only point at a plan and a customer of its own company.
  foreign key (plan_id, company_id) references public.visit_plans (id, company_id) on delete cascade,
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete cascade
);
create index visit_plan_items_plan_idx on public.visit_plan_items (plan_id, sequence);
create index visit_plan_items_customer_idx on public.visit_plan_items (customer_id);

-- ---------------------------------------------------------------- helpers
-- True when the caller may plan visits for this person.
create function private.can_plan_for(p_rep uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1 from public.profiles r
    where r.user_id = p_rep
      and r.company_id = private.my_company_id()
      and (private.my_role() = 'admin' or (private.my_role() = 'manager' and r.manager_id = auth.uid()))
  )
$$;

-- True when the customer is on one of the caller's plans from the last 30 days or later.
-- security definer so the customers policy can use it without recursing through plan RLS.
create function private.on_my_plan(p_customer uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select exists (
    select 1
    from public.visit_plan_items i
    join public.visit_plans p on p.id = i.plan_id
    where i.customer_id = p_customer
      and p.rep_id = auth.uid()
      and p.company_id = private.my_company_id()
      and p.plan_date >= current_date - 30
  )
$$;

grant execute on function private.can_plan_for(uuid) to authenticated;
grant execute on function private.on_my_plan(uuid) to authenticated;

-- ---------------------------------------------------------------- guards
create function private.guard_visit_plan() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    new.created_by := auth.uid();
    if not exists (
      select 1 from public.profiles r
      where r.user_id = new.rep_id and r.company_id = new.company_id and r.active and r.role = 'rep'
    ) then
      raise exception 'visits can only be planned for an active field rep in your company';
    end if;
  else
    if new.company_id <> old.company_id or new.rep_id <> old.rep_id then
      raise exception 'company and rep of a plan cannot change';
    end if;
    new.created_by := old.created_by;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger visit_plans_guard before insert or update on public.visit_plans
  for each row execute function private.guard_visit_plan();

-- ---------------------------------------------------------------- grants
revoke all on public.visit_plans      from anon, authenticated;
revoke all on public.visit_plan_items from anon, authenticated;
grant select, insert, update, delete on public.visit_plans      to authenticated;
grant select, insert, update, delete on public.visit_plan_items to authenticated;

-- ---------------------------------------------------------------- RLS
alter table public.visit_plans      enable row level security;
alter table public.visit_plan_items enable row level security;

create policy visit_plans_select on public.visit_plans for select to authenticated
  using (
    company_id = private.my_company_id()
    and (rep_id = auth.uid() or private.can_plan_for(rep_id))
  );

create policy visit_plans_insert on public.visit_plans for insert to authenticated
  with check (company_id = private.my_company_id() and private.can_plan_for(rep_id));

create policy visit_plans_update on public.visit_plans for update to authenticated
  using (company_id = private.my_company_id() and private.can_plan_for(rep_id))
  with check (company_id = private.my_company_id() and private.can_plan_for(rep_id));

create policy visit_plans_delete on public.visit_plans for delete to authenticated
  using (company_id = private.my_company_id() and private.can_plan_for(rep_id));

-- Items follow their plan: readable with the plan, writable by whoever may plan for that rep.
create policy visit_plan_items_select on public.visit_plan_items for select to authenticated
  using (
    company_id = private.my_company_id()
    and exists (select 1 from public.visit_plans p where p.id = plan_id)
  );

create policy visit_plan_items_write on public.visit_plan_items for all to authenticated
  using (
    company_id = private.my_company_id()
    and exists (select 1 from public.visit_plans p where p.id = plan_id and private.can_plan_for(p.rep_id))
  )
  with check (
    company_id = private.my_company_id()
    and exists (select 1 from public.visit_plans p where p.id = plan_id and private.can_plan_for(p.rep_id))
  );

-- A rep must be able to open the shops on their route, even ones not assigned to them.
-- Read-only: the update policy is unchanged, so they still edit only their own customers.
drop policy customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated
  using (
    company_id = private.my_company_id()
    and (
      private.my_role() in ('admin', 'manager')
      or assigned_to = auth.uid()
      or private.on_my_plan(id)
    )
  );

-- ---------------------------------------------------------------- save
-- Replaces a rep's plan for one day with the given customers, in that order, in one transaction.
-- An empty list removes the plan. Runs as the caller, so RLS decides who may do it.
create function public.save_visit_plan(p_rep uuid, p_date date, p_customers uuid[], p_note text default null)
returns uuid
language plpgsql security invoker set search_path = ''
as $$
declare
  v_plan uuid;
  v_count int := coalesce(array_length(p_customers, 1), 0);
begin
  if not private.can_plan_for(p_rep) then
    raise exception 'you cannot plan visits for this person';
  end if;
  if v_count > 200 then
    raise exception 'a day can have at most 200 visits';
  end if;
  if v_count <> (select count(distinct c) from unnest(p_customers) c) then
    raise exception 'a customer appears twice in the plan';
  end if;

  if v_count = 0 then
    delete from public.visit_plans where rep_id = p_rep and plan_date = p_date;
    return null;
  end if;

  insert into public.visit_plans (rep_id, plan_date, note)
  values (p_rep, p_date, nullif(trim(p_note), ''))
  on conflict (company_id, rep_id, plan_date) do update set note = excluded.note
  returning id into v_plan;

  delete from public.visit_plan_items where plan_id = v_plan;
  insert into public.visit_plan_items (plan_id, customer_id, sequence)
  select v_plan, c.id, c.n
  from unnest(p_customers) with ordinality as c (id, n);

  return v_plan;
end $$;

revoke execute on function public.save_visit_plan(uuid, date, uuid[], text) from public, anon;
grant execute on function public.save_visit_plan(uuid, date, uuid[], text) to authenticated;
