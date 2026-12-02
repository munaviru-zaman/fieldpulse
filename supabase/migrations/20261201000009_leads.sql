-- Step 10: leads, a light deal step, a Lead 360 timeline, and convert-to-customer.
-- One stage list covers the whole journey:
--   new -> contacted -> qualified -> proposal -> negotiation -> won   (or lost at any open stage)
-- "proposal" and "negotiation" are the deal step: they need a deal value.
-- "won" is reached only by converting the lead into a customer. "lost" needs a reason and can be reopened.
-- Who sees what:
--   admin   - every lead in the company
--   manager - their own leads, their reps' leads, and unassigned leads
--   rep     - leads they own
-- Leads and their timeline are written only through the functions below; every change adds a timeline entry.

create table public.leads (
  id                     uuid primary key default gen_random_uuid(),
  company_id             uuid not null references public.companies (id) on delete cascade,
  name                   text not null check (char_length(trim(name)) between 1 and 120),
  business               text check (char_length(business) <= 160),
  phone                  text check (char_length(phone) <= 30),
  email                  text check (char_length(email) <= 160),
  city                   text check (char_length(city) <= 80),
  source                 text check (char_length(source) <= 40),
  notes                  text check (char_length(notes) <= 1000),
  status                 text not null default 'new'
                           check (status in ('new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost')),
  owner_id               uuid references public.profiles (user_id) on delete set null,
  deal_value             numeric(14, 2) check (deal_value > 0),
  expected_close         date,
  next_follow_up         date,
  lost_reason            text check (char_length(lost_reason) <= 300),
  converted_customer_id  uuid,
  custom                 jsonb not null default '{}'::jsonb,
  created_by             uuid references public.profiles (user_id) on delete set null,
  created_at             timestamptz not null default now(),
  updated_at             timestamptz not null default now(),
  check (status not in ('proposal', 'negotiation') or deal_value is not null),
  check ((status = 'lost') = (lost_reason is not null)),
  check ((status = 'won') = (converted_customer_id is not null)),
  unique (id, company_id),
  foreign key (converted_customer_id, company_id) references public.customers (id, company_id) on delete restrict
);
create index leads_company_status_idx on public.leads (company_id, status);
create index leads_owner_idx on public.leads (owner_id, status);
create index leads_follow_up_idx on public.leads (company_id, next_follow_up) where status not in ('won', 'lost');

create table public.lead_activities (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null,
  lead_id      uuid not null,
  actor_id     uuid references public.profiles (user_id) on delete set null,
  kind         text not null
                 check (kind in ('created', 'note', 'call', 'meeting', 'whatsapp', 'status', 'deal', 'assigned', 'converted')),
  body         text check (char_length(body) <= 1000),
  from_status  text,
  to_status    text,
  created_at   timestamptz not null default now(),
  foreign key (lead_id, company_id) references public.leads (id, company_id) on delete cascade
);
create index lead_activities_lead_idx on public.lead_activities (lead_id, created_at desc);

-- ---------------------------------------------------------------- grants + RLS
revoke all on public.leads           from anon, authenticated;
revoke all on public.lead_activities from anon, authenticated;
grant select on public.leads, public.lead_activities to authenticated;

alter table public.leads           enable row level security;
alter table public.lead_activities enable row level security;

-- security definer so the timeline policy and the functions share one rule.
create function private.can_see_lead_owner(p_owner uuid) returns boolean
language sql stable security definer set search_path = ''
as $$
  select case
    when private.my_role() = 'admin' then true
    when p_owner is null then private.my_role() = 'manager'
    else p_owner = auth.uid() or private.can_plan_for(p_owner)
  end
$$;
grant execute on function private.can_see_lead_owner(uuid) to authenticated;

create policy leads_select on public.leads for select to authenticated
  using (company_id = private.my_company_id() and private.can_see_lead_owner(owner_id));

create policy lead_activities_select on public.lead_activities for select to authenticated
  using (
    company_id = private.my_company_id()
    and exists (select 1 from public.leads l where l.id = lead_id)
  );

-- ---------------------------------------------------------------- helpers
-- Loads a lead the caller can see, locked for the change; raises when there is none.
create function private.my_lead(p_lead uuid) returns public.leads
language plpgsql security definer set search_path = ''
as $$
declare
  l public.leads%rowtype;
begin
  select * into l from public.leads
  where id = p_lead and company_id = private.my_company_id()
  for update;
  if not found or not private.can_see_lead_owner(l.owner_id) then
    raise exception 'lead not found';
  end if;
  return l;
end $$;

-- Who the caller may give a lead to: a rep only themself; a manager themself, their reps or nobody;
-- an admin any active member, or nobody.
create function private.check_lead_owner(p_owner uuid) returns void
language plpgsql security definer set search_path = ''
as $$
begin
  if p_owner is null then
    if private.my_role() = 'rep' then
      raise exception 'a rep''s lead must stay with them';
    end if;
    return;
  end if;
  if not exists (
    select 1 from public.profiles p
    where p.user_id = p_owner and p.company_id = private.my_company_id() and p.active
  ) then
    raise exception 'that person is not an active member of this company';
  end if;
  if p_owner <> auth.uid() and not private.can_plan_for(p_owner) then
    raise exception 'you can only give leads to yourself or your own team';
  end if;
end $$;

create function private.log_lead(p_lead uuid, p_kind text, p_body text default null,
                                 p_from text default null, p_to text default null) returns void
language sql security definer set search_path = ''
as $$
  insert into public.lead_activities (company_id, lead_id, actor_id, kind, body, from_status, to_status)
  values (private.my_company_id(), p_lead, auth.uid(), p_kind, nullif(trim(p_body), ''), p_from, p_to);
$$;

-- The last 10 digits, so "+91 98450 12345" and "9845012345" match.
create function private.phone_key(p text) returns text
language sql immutable set search_path = ''
as $$ select nullif(right(regexp_replace(coalesce(p, ''), '\D', '', 'g'), 10), '') $$;

-- ---------------------------------------------------------------- add or edit a lead
-- p_id null adds a lead. The same phone on another open lead, or on a customer, is refused,
-- naming the match only when the caller is allowed to see it.
create function public.save_lead(
  p_id uuid,
  p_name text,
  p_business text default null,
  p_phone text default null,
  p_email text default null,
  p_city text default null,
  p_source text default null,
  p_notes text default null,
  p_owner uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_company  uuid := private.my_company_id();
  v_key      text := private.phone_key(p_phone);
  v_owner    uuid := p_owner;
  l          public.leads%rowtype;
  dup        record;
  v_id       uuid;
begin
  if v_company is null then
    raise exception 'not signed in';
  end if;
  if nullif(trim(p_name), '') is null then
    raise exception 'add the person''s name';
  end if;
  if p_id is not null then
    l := private.my_lead(p_id);
    if l.status = 'won' then
      raise exception 'this lead is already a customer; edit the customer instead';
    end if;
  end if;
  -- A rep's new lead is always theirs; on an edit, leaving the owner out keeps it.
  if private.my_role() = 'rep' then
    v_owner := case when p_id is null then auth.uid() else coalesce(p_owner, l.owner_id) end;
  end if;
  if p_id is null or v_owner is distinct from l.owner_id then
    perform private.check_lead_owner(v_owner);
  end if;

  if v_key is not null then
    select x.id, x.name, x.owner_id into dup from public.leads x
    where x.company_id = v_company and x.status not in ('won', 'lost')
      and x.id is distinct from p_id and private.phone_key(x.phone) = v_key
    limit 1;
    if found then
      if private.can_see_lead_owner(dup.owner_id) then
        raise exception 'the lead "%" already has this phone number', dup.name;
      end if;
      raise exception 'another rep already has a lead with this phone number';
    end if;
    select c.id, c.name into dup from public.customers c
    where c.company_id = v_company and private.phone_key(c.phone) = v_key
    limit 1;
    if found then
      if private.can_see_customer(dup.id) then
        raise exception '"%" is already a customer with this phone number', dup.name;
      end if;
      raise exception 'a customer already has this phone number';
    end if;
  end if;

  if p_id is null then
    insert into public.leads (company_id, name, business, phone, email, city, source, notes, owner_id, created_by)
    values (v_company, trim(p_name), nullif(trim(p_business), ''), nullif(trim(p_phone), ''),
            nullif(lower(trim(p_email)), ''), nullif(trim(p_city), ''), nullif(trim(p_source), ''),
            nullif(trim(p_notes), ''), v_owner, auth.uid())
    returning id into v_id;
    perform private.log_lead(v_id, 'created', null, null, 'new');
  else
    update public.leads
    set name = trim(p_name), business = nullif(trim(p_business), ''), phone = nullif(trim(p_phone), ''),
        email = nullif(lower(trim(p_email)), ''), city = nullif(trim(p_city), ''),
        source = nullif(trim(p_source), ''), notes = nullif(trim(p_notes), ''),
        owner_id = v_owner, updated_at = now()
    where id = p_id;
    v_id := p_id;
    if v_owner is distinct from l.owner_id then
      perform private.log_lead(v_id, 'assigned',
        coalesce((select full_name from public.profiles where user_id = v_owner), 'Nobody'));
    end if;
  end if;
  return v_id;
end $$;

-- ---------------------------------------------------------------- move a lead along
create function public.set_lead_status(p_lead uuid, p_status text, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l public.leads%rowtype := private.my_lead(p_lead);
begin
  if l.status = 'won' then
    raise exception 'this lead is already a customer';
  end if;
  if p_status = 'won' then
    raise exception 'convert the lead to a customer to mark it won';
  end if;
  if p_status not in ('new', 'contacted', 'qualified', 'proposal', 'negotiation', 'lost') then
    raise exception 'unknown stage';
  end if;
  if p_status = l.status then
    return;
  end if;
  if p_status in ('proposal', 'negotiation') and l.deal_value is null then
    raise exception 'add the deal value first';
  end if;
  if p_status = 'lost' and nullif(trim(p_note), '') is null then
    raise exception 'say why the lead was lost';
  end if;

  update public.leads
  set status = p_status,
      lost_reason = case when p_status = 'lost' then trim(p_note) end,
      next_follow_up = case when p_status = 'lost' then null else next_follow_up end,
      updated_at = now()
  where id = p_lead;
  perform private.log_lead(p_lead, 'status', p_note, l.status, p_status);
end $$;

-- ---------------------------------------------------------------- deal step
create function public.set_lead_deal(p_lead uuid, p_value numeric, p_expected_close date default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l public.leads%rowtype := private.my_lead(p_lead);
  v numeric := round(p_value, 2);
begin
  if l.status in ('won', 'lost') then
    raise exception 'this lead is closed';
  end if;
  if v is null or v <= 0 then
    raise exception 'deal value must be more than 0';
  end if;
  if p_expected_close is not null and p_expected_close < current_date then
    raise exception 'expected close date is in the past';
  end if;
  update public.leads set deal_value = v, expected_close = p_expected_close, updated_at = now() where id = p_lead;
  perform private.log_lead(p_lead, 'deal',
    'Deal value ₹' || replace(to_char(v, 'FM99,99,99,99,990.00'), '.00', '')
    || coalesce(', closing by ' || to_char(p_expected_close, 'FMDD Mon YYYY'), ''));
end $$;

-- ---------------------------------------------------------------- log a follow-up
-- A call, meeting, WhatsApp chat or plain note, and optionally when to follow up next.
-- Logging a call, meeting or chat on a new lead moves it to "contacted".
create function public.add_lead_activity(p_lead uuid, p_kind text, p_body text default null,
                                         p_next_follow_up date default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  l public.leads%rowtype := private.my_lead(p_lead);
begin
  if p_kind not in ('note', 'call', 'meeting', 'whatsapp') then
    raise exception 'unknown activity';
  end if;
  if p_kind = 'note' and nullif(trim(p_body), '') is null then
    raise exception 'write the note';
  end if;
  if p_next_follow_up is not null and p_next_follow_up < current_date then
    raise exception 'follow-up date is in the past';
  end if;
  if p_next_follow_up is not null and l.status in ('won', 'lost') then
    raise exception 'this lead is closed';
  end if;
  perform private.log_lead(p_lead, p_kind, p_body);
  update public.leads
  set next_follow_up = coalesce(p_next_follow_up, case when l.next_follow_up <= current_date then null else l.next_follow_up end),
      updated_at = now()
  where id = p_lead;
  if l.status = 'new' and p_kind <> 'note' then
    update public.leads set status = 'contacted' where id = p_lead;
    perform private.log_lead(p_lead, 'status', null, 'new', 'contacted');
  end if;
end $$;

-- ---------------------------------------------------------------- convert to customer
-- Creates the customer (the business name, or the person's name) with the person as its contact,
-- assigned to the lead's owner, and marks the lead won. Returns the new customer's id.
create function public.convert_lead(p_lead uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  l       public.leads%rowtype := private.my_lead(p_lead);
  v_cust  uuid;
  v_name  text;
begin
  if l.status = 'won' then
    raise exception 'this lead is already a customer';
  end if;
  if l.status = 'lost' then
    raise exception 'reopen the lead before converting it';
  end if;
  if private.phone_key(l.phone) is not null and exists (
    select 1 from public.customers c
    where c.company_id = l.company_id and private.phone_key(c.phone) = private.phone_key(l.phone)
  ) then
    raise exception 'a customer already has this phone number';
  end if;
  v_name := coalesce(l.business, l.name);

  insert into public.customers (company_id, name, phone, email, city, assigned_to, custom)
  values (l.company_id, v_name, l.phone, l.email, l.city, l.owner_id, l.custom)
  returning id into v_cust;
  if l.business is not null then
    insert into public.contacts (company_id, customer_id, name, phone, email)
    values (l.company_id, v_cust, l.name, l.phone, l.email);
  end if;

  update public.leads
  set status = 'won', converted_customer_id = v_cust, next_follow_up = null, updated_at = now()
  where id = p_lead;
  perform private.log_lead(p_lead, 'converted', v_name, l.status, 'won');
  return v_cust;
end $$;

revoke execute on function private.my_lead(uuid) from public, anon;
revoke execute on function private.check_lead_owner(uuid) from public, anon;
revoke execute on function private.log_lead(uuid, text, text, text, text) from public, anon, authenticated;
revoke execute on function public.save_lead(uuid, text, text, text, text, text, text, text, uuid) from public, anon;
revoke execute on function public.set_lead_status(uuid, text, text) from public, anon;
revoke execute on function public.set_lead_deal(uuid, numeric, date) from public, anon;
revoke execute on function public.add_lead_activity(uuid, text, text, date) from public, anon;
revoke execute on function public.convert_lead(uuid) from public, anon;
grant execute on function public.save_lead(uuid, text, text, text, text, text, text, text, uuid) to authenticated;
grant execute on function public.set_lead_status(uuid, text, text) to authenticated;
grant execute on function public.set_lead_deal(uuid, numeric, date) to authenticated;
grant execute on function public.add_lead_activity(uuid, text, text, date) to authenticated;
grant execute on function public.convert_lead(uuid) to authenticated;
