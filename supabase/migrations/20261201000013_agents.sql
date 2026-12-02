-- Step 14: agent foundation.
-- Agents never act on customers or money. They write *suggestions*; a person approves, edits,
-- sends or rejects each one. Every run and every decision is recorded.
--   agent_settings    - per company: which agents are on, and their options
--   agent_runs        - one row per agent run (what it did, tokens and cost when AI was used)
--   agent_suggestions - drafts waiting for a person (visit follow-ups, tomorrow's plans)
--   audit_log         - who decided what, and when (people and agents)
-- Who sees what:
--   settings, runs  - everyone in the company reads settings; admins and managers read runs
--   suggestions     - the rep they are for, that rep's manager, admins
--   audit log       - admins only

create table public.agent_settings (
  company_id  uuid not null references public.companies (id) on delete cascade,
  agent       text not null check (agent in ('visit_followup', 'beat_planner', 'ai_wording')),
  enabled     boolean not null,
  options     jsonb not null default '{}'::jsonb,
  updated_by  uuid references public.profiles (user_id) on delete set null,
  updated_at  timestamptz not null default now(),
  primary key (company_id, agent)
);

create table public.agent_runs (
  id             uuid primary key default gen_random_uuid(),
  company_id     uuid not null references public.companies (id) on delete cascade,
  agent          text not null,
  trigger        text not null check (trigger in ('event', 'schedule', 'manual')),
  started_by     uuid references public.profiles (user_id) on delete set null,
  status         text not null default 'ok' check (status in ('ok', 'skipped', 'error')),
  items          int not null default 0,
  input_tokens   int not null default 0,
  output_tokens  int not null default 0,
  cost_inr       numeric(10, 2) not null default 0,
  summary        text check (char_length(summary) <= 500),
  started_at     timestamptz not null default now(),
  finished_at    timestamptz
);
create index agent_runs_company_time_idx on public.agent_runs (company_id, started_at desc);

create table public.agent_suggestions (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  agent        text not null,
  kind         text not null check (kind in ('visit_followup', 'beat_plan')),
  rep_id       uuid not null references public.profiles (user_id) on delete cascade,
  visit_id     uuid references public.visits (id) on delete cascade,
  customer_id  uuid,
  for_date     date,
  payload      jsonb not null,
  ai_written   boolean not null default false,
  status       text not null default 'pending' check (status in ('pending', 'approved', 'sent', 'rejected', 'expired')),
  decided_by   uuid references public.profiles (user_id) on delete set null,
  decided_at   timestamptz,
  note         text check (char_length(note) <= 500),
  run_id       uuid references public.agent_runs (id) on delete set null,
  created_at   timestamptz not null default now(),
  check ((status = 'pending') = (decided_at is null)),
  check (kind <> 'visit_followup' or visit_id is not null),
  check (kind <> 'beat_plan' or for_date is not null),
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete cascade
);
create unique index agent_suggestions_visit_idx on public.agent_suggestions (visit_id) where kind = 'visit_followup';
create unique index agent_suggestions_plan_idx on public.agent_suggestions (rep_id, for_date)
  where kind = 'beat_plan' and status = 'pending';
create index agent_suggestions_company_idx on public.agent_suggestions (company_id, status, created_at desc);

create table public.audit_log (
  id          bigint generated always as identity primary key,
  company_id  uuid not null references public.companies (id) on delete cascade,
  actor_id    uuid references public.profiles (user_id) on delete set null,
  actor_kind  text not null check (actor_kind in ('user', 'agent')),
  action      text not null check (char_length(action) <= 60),
  entity      text check (char_length(entity) <= 40),
  entity_id   uuid,
  details     jsonb not null default '{}'::jsonb,
  at          timestamptz not null default now()
);
create index audit_log_company_time_idx on public.audit_log (company_id, at desc);

-- ---------------------------------------------------------------- grants + RLS
revoke all on public.agent_settings, public.agent_runs, public.agent_suggestions, public.audit_log from anon, authenticated;
grant select on public.agent_settings, public.agent_runs, public.agent_suggestions, public.audit_log to authenticated;

alter table public.agent_settings    enable row level security;
alter table public.agent_runs        enable row level security;
alter table public.agent_suggestions enable row level security;
alter table public.audit_log         enable row level security;

create policy agent_settings_select on public.agent_settings for select to authenticated
  using (company_id = private.my_company_id());

create policy agent_runs_select on public.agent_runs for select to authenticated
  using (company_id = private.my_company_id() and private.my_role() in ('admin', 'manager'));

create policy agent_suggestions_select on public.agent_suggestions for select to authenticated
  using (company_id = private.my_company_id() and (rep_id = auth.uid() or private.can_plan_for(rep_id)));

create policy audit_log_select on public.audit_log for select to authenticated
  using (company_id = private.my_company_id() and private.my_role() = 'admin');

-- ---------------------------------------------------------------- helpers
create function private.audit(p_company uuid, p_action text, p_entity text, p_entity_id uuid,
                              p_details jsonb default '{}', p_agent boolean default false) returns void
language sql security definer set search_path = ''
as $$
  insert into public.audit_log (company_id, actor_id, actor_kind, action, entity, entity_id, details)
  values (p_company, case when p_agent then null else auth.uid() end,
          case when p_agent then 'agent' else 'user' end, p_action, p_entity, p_entity_id, coalesce(p_details, '{}'));
$$;

-- An agent's settings with defaults: the free, template-based agents are on; AI wording is off.
create function private.agent_setting(p_company uuid, p_agent text) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select jsonb_build_object(
    'enabled', coalesce(s.enabled, p_agent <> 'ai_wording'),
    'options', case p_agent
                 when 'beat_planner' then jsonb_build_object('max_stops', 8, 'revisit_days', 14)
                 when 'ai_wording' then jsonb_build_object('monthly_cap_inr', 500)
                 else '{}'::jsonb end || coalesce(s.options, '{}'))
  from (select 1) x
  left join public.agent_settings s on s.company_id = p_company and s.agent = p_agent
$$;

-- What AI wording cost this company in the current month (India time).
create function private.ai_spend_this_month(p_company uuid) returns numeric
language sql stable security definer set search_path = ''
as $$
  select coalesce(sum(cost_inr), 0) from public.agent_runs
  where company_id = p_company and agent = 'ai_wording'
    and started_at >= date_trunc('month', now() at time zone 'Asia/Kolkata') at time zone 'Asia/Kolkata'
$$;

-- ---------------------------------------------------------------- settings (admin)
create function public.save_agent_setting(p_agent text, p_enabled boolean, p_options jsonb default '{}')
returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_company  uuid := private.my_company_id();
  o          jsonb := coalesce(p_options, '{}');
  clean      jsonb := '{}';
  n          numeric;
begin
  if v_company is null or private.my_role() <> 'admin' then
    raise exception 'only admins can change assistant settings';
  end if;
  if p_agent not in ('visit_followup', 'beat_planner', 'ai_wording') then
    raise exception 'unknown assistant';
  end if;
  if p_enabled is null then
    raise exception 'say whether it is on or off';
  end if;

  if p_agent = 'beat_planner' then
    n := coalesce((o ->> 'max_stops')::numeric, 8);
    if n < 1 or n > 30 or n <> trunc(n) then raise exception 'stops per day must be between 1 and 30'; end if;
    clean := clean || jsonb_build_object('max_stops', n::int);
    n := coalesce((o ->> 'revisit_days')::numeric, 14);
    if n < 2 or n > 90 or n <> trunc(n) then raise exception 'revisit every 2 to 90 days'; end if;
    clean := clean || jsonb_build_object('revisit_days', n::int);
  elsif p_agent = 'ai_wording' then
    n := coalesce((o ->> 'monthly_cap_inr')::numeric, 500);
    if n < 0 or n > 100000 then raise exception 'monthly limit must be between 0 and 100000'; end if;
    clean := clean || jsonb_build_object('monthly_cap_inr', round(n));
  end if;

  insert into public.agent_settings (company_id, agent, enabled, options, updated_by, updated_at)
  values (v_company, p_agent, p_enabled, clean, auth.uid(), now())
  on conflict (company_id, agent) do update
    set enabled = excluded.enabled, options = excluded.options, updated_by = excluded.updated_by, updated_at = now();
  perform private.audit(v_company, 'assistant_settings_changed', 'agent', null,
                        jsonb_build_object('agent', p_agent, 'enabled', p_enabled, 'options', clean));
  return private.agent_setting(v_company, p_agent);
end $$;

-- All three assistants' settings for the signed-in company, plus this month's AI spend.
create function public.agent_overview() returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  v_company uuid := private.my_company_id();
begin
  if v_company is null then
    raise exception 'not signed in';
  end if;
  return jsonb_build_object(
    'visit_followup', private.agent_setting(v_company, 'visit_followup'),
    'beat_planner', private.agent_setting(v_company, 'beat_planner'),
    'ai_wording', private.agent_setting(v_company, 'ai_wording')
      || jsonb_build_object('spent_this_month', private.ai_spend_this_month(v_company)));
end $$;

revoke execute on function public.save_agent_setting(text, boolean, jsonb) from public, anon;
revoke execute on function public.agent_overview() from public, anon;
grant execute on function public.save_agent_setting(text, boolean, jsonb) to authenticated;
grant execute on function public.agent_overview() to authenticated;

-- Private helpers are for the database's own functions only (see the security audit, step 13).
revoke execute on all functions in schema private from public, anon;
