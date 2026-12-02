-- Step 16: nightly beat planner.
-- Proposes tomorrow's visit list for each rep, from the company's own data, without AI:
--   overdue bills (most urgent), "Follow-up needed" on the last visit, reorder due (the shop usually orders
--   every N days and N have passed), never visited, or not visited for the company's revisit period.
-- Shops are scored, the top ones (max stops per day) are put in route order (nearest next shop), and each
-- carries its reasons. The result is a *suggestion*: a manager (or admin) approves it, edits it, or rejects it.
-- Only an approved list becomes the rep's visit plan, through the same save_visit_plan checks as a manual plan.

create function private.haversine_m(lat1 double precision, lng1 double precision,
                                    lat2 double precision, lng2 double precision) returns double precision
language sql immutable set search_path = ''
as $$
  select 2 * 6371000 * asin(sqrt(
    power(sin(radians(lat2 - lat1) / 2), 2)
    + cos(radians(lat1)) * cos(radians(lat2)) * power(sin(radians(lng2 - lng1) / 2), 2)))
$$;

-- The scored, route-ordered stops for one rep on one day (empty array when nothing is due).
create function private.plan_rep(p_company uuid, p_rep uuid, p_date date) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  cfg      jsonb := private.agent_setting(p_company, 'beat_planner') -> 'options';
  max_n    int := coalesce((cfg ->> 'max_stops')::int, 8);
  revisit  int := coalesce((cfg ->> 'revisit_days')::int, 14);
  picked   jsonb;
  route    jsonb := '[]'::jsonb;
  cur      jsonb;
  best     int;
  best_d   double precision;
  d        double precision;
  i        int;
begin
  with
  shops as (
    select c.id, c.name, c.lat, c.lng from public.customers c
    where c.company_id = p_company and c.active and c.assigned_to = p_rep
  ),
  last_visit as (
    select distinct on (v.customer_id) v.customer_id, v.check_in_at, v.outcome
    from public.visits v join shops s on s.id = v.customer_id
    where v.check_in_at < p_date::timestamptz + interval '1 day'
    order by v.customer_id, v.check_in_at desc
  ),
  dues as (
    select b.customer_id,
           sum(b.outstanding) as due,
           sum(b.outstanding) filter (where b.due_date < p_date) as overdue,
           max(p_date - b.due_date) filter (where b.due_date < p_date) as overdue_days
    from public.bills b join shops s on s.id = b.customer_id
    where b.outstanding > 0
    group by b.customer_id
  ),
  ord as (
    select o.customer_id, count(*) as n,
           (max(o.created_at)::date - min(o.created_at)::date)::numeric / nullif(count(*) - 1, 0) as every_days,
           p_date - max(o.created_at)::date as since_last
    from public.orders o join shops s on s.id = o.customer_id
    where o.status <> 'cancelled'
    group by o.customer_id
  ),
  scored as (
    select s.id, s.name, s.lat, s.lng,
           (p_date - lv.check_in_at::date) as since_visit,
           lv.outcome, d.due, d.overdue, d.overdue_days, o.n, o.every_days, o.since_last
    from shops s
    left join last_visit lv on lv.customer_id = s.id
    left join dues d on d.customer_id = s.id
    left join ord o on o.customer_id = s.id
  ),
  reasons as (
    select x.*,
      array_remove(array[
        case when x.overdue > 0 then format('%s overdue (%s days)', private.rupees(x.overdue), x.overdue_days) end,
        case when coalesce(x.overdue, 0) = 0 and x.due > 0 then format('%s due', private.rupees(x.due)) end,
        case when x.outcome = 'Follow-up needed' then 'Follow-up from the last visit' end,
        case when x.n >= 2 and x.every_days > 0 and x.since_last >= x.every_days
             then format('Usually orders every %s days; last order %s days ago', round(x.every_days), x.since_last) end,
        case when x.since_visit is null then 'Never visited' end,
        case when x.since_visit >= revisit then format('Not visited for %s days', x.since_visit) end
      ], null) as why,
      (case when x.overdue > 0 then 40 + least(x.overdue_days, 60) / 2 else 0 end
       + case when coalesce(x.overdue, 0) = 0 and x.due > 0 then 10 else 0 end
       + case when x.outcome = 'Follow-up needed' then 25 else 0 end
       + case when x.n >= 2 and x.every_days > 0 and x.since_last >= x.every_days then 30 else 0 end
       + case when x.since_visit is null then 30 else 0 end
       + case when x.since_visit >= revisit then 20 + least(x.since_visit - revisit, 30) / 2 else 0 end
      )::int as score
    from scored x
    -- Visited yesterday or later: leave it alone, whatever the score.
    where x.since_visit is null or x.since_visit >= 2
  )
  select coalesce(jsonb_agg(jsonb_build_object('customer_id', r.id, 'name', r.name, 'lat', r.lat, 'lng', r.lng,
                                               'score', r.score, 'reasons', to_jsonb(r.why))
                            order by r.score desc, r.name), '[]'::jsonb)
    into picked
  from (select * from reasons where score >= 20 order by score desc, name limit max_n) r;

  -- Route order: start at the most urgent shop with a pin, then always the nearest pinned shop next;
  -- shops without a pin go last, most urgent first.
  while jsonb_array_length(picked) > 0 loop
    best := null;
    for i in 0 .. jsonb_array_length(picked) - 1 loop
      if picked -> i ->> 'lat' is null then continue; end if;
      if cur is null then
        best := i;
        exit;
      end if;
      d := private.haversine_m((cur ->> 'lat')::float8, (cur ->> 'lng')::float8,
                               (picked -> i ->> 'lat')::float8, (picked -> i ->> 'lng')::float8);
      if best is null or d < best_d then
        best := i;
        best_d := d;
      end if;
    end loop;
    if best is null then
      route := route || picked;  -- only unpinned shops left, already most urgent first
      exit;
    end if;
    cur := picked -> best;
    route := route || jsonb_build_array(cur);
    picked := picked - best;
    best_d := null;
  end loop;
  return route;
end $$;

-- Builds plan suggestions for the given reps of one company. Replaces any still-pending suggestion for the
-- same rep and day; old pending ones for past days become 'expired'.
create function private.plan_company(p_company uuid, p_date date, p_trigger text, p_reps uuid[]) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  r        uuid;
  stops    jsonb;
  created  int := 0;
  run_id   uuid;
  today    date := (now() at time zone 'Asia/Kolkata')::date;
begin
  update public.agent_suggestions
  set status = 'expired', decided_at = now()
  where company_id = p_company and kind = 'beat_plan' and status = 'pending' and for_date < today;

  insert into public.agent_runs (company_id, agent, trigger, started_by)
  values (p_company, 'beat_planner', p_trigger, auth.uid())
  returning id into run_id;

  foreach r in array coalesce(p_reps, '{}') loop
    stops := private.plan_rep(p_company, r, p_date);
    delete from public.agent_suggestions
    where kind = 'beat_plan' and status = 'pending' and rep_id = r and for_date = p_date;
    if jsonb_array_length(stops) = 0 then
      continue;
    end if;
    insert into public.agent_suggestions (company_id, agent, kind, rep_id, for_date, payload, run_id)
    values (p_company, 'beat_planner', 'beat_plan', r, p_date,
            jsonb_build_object('stops', stops,
                               'replaces_plan', exists (select 1 from public.visit_plans vp
                                                        join public.visit_plan_items i on i.plan_id = vp.id
                                                        where vp.rep_id = r and vp.plan_date = p_date)),
            run_id);
    created := created + 1;
  end loop;

  update public.agent_runs
  set items = created, finished_at = now(),
      summary = format('%s plan(s) for %s from %s rep(s)', created, p_date, coalesce(array_length(p_reps, 1), 0))
  where id = run_id;
  perform private.audit(p_company, 'beat_planner_run', 'agent_run', run_id,
                        jsonb_build_object('date', p_date, 'created', created, 'trigger', p_trigger), true);
  return jsonb_build_object('created', created, 'reps', coalesce(array_length(p_reps, 1), 0));
end $$;

-- ---------------------------------------------------------------- run on demand (manager / admin)
-- Plans for the reps the caller may plan for. Default day: tomorrow (India time).
create function public.run_beat_planner(p_date date default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_company  uuid := private.my_company_id();
  today      date := (now() at time zone 'Asia/Kolkata')::date;
  v_date     date := coalesce(p_date, today + 1);
begin
  if v_company is null or private.my_role() not in ('admin', 'manager') then
    raise exception 'only admins and managers can plan visits';
  end if;
  if not (private.agent_setting(v_company, 'beat_planner') ->> 'enabled')::boolean then
    raise exception 'the visit planner is switched off in Settings';
  end if;
  if v_date < today or v_date > today + 7 then
    raise exception 'plan from today up to 7 days ahead';
  end if;
  return private.plan_company(v_company, v_date, 'manual', array(
    select p.user_id from public.profiles p
    where p.company_id = v_company and p.active and p.role = 'rep' and private.can_plan_for(p.user_id)
    order by p.full_name));
end $$;

-- ---------------------------------------------------------------- nightly (scheduler, service role only)
-- Called by pg_cron every evening (see docs/agents-setup.md): tomorrow's suggestions for every company with
-- the planner on, for all its active reps.
create function public.run_nightly_beat_planner() returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  co      record;
  total   int := 0;
  tomorrow date := (now() at time zone 'Asia/Kolkata')::date + 1;
begin
  for co in select id from public.companies loop
    if (private.agent_setting(co.id, 'beat_planner') ->> 'enabled')::boolean then
      total := total + (private.plan_company(co.id, tomorrow, 'schedule', array(
        select p.user_id from public.profiles p
        where p.company_id = co.id and p.active and p.role = 'rep' order by p.full_name)) ->> 'created')::int;
    end if;
  end loop;
  return jsonb_build_object('created', total, 'for', tomorrow);
end $$;

-- ---------------------------------------------------------------- approve / edit / reject (manager / admin)
-- p_customers: the final list in visit order (null = as suggested). Approving writes the rep's plan for that day
-- through save_visit_plan, replacing any plan already there.
create function public.decide_plan(p_suggestion uuid, p_approve boolean, p_customers uuid[] default null,
                                   p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s        public.agent_suggestions%rowtype;
  ids      uuid[];
  today    date := (now() at time zone 'Asia/Kolkata')::date;
begin
  select * into s from public.agent_suggestions
  where id = p_suggestion and kind = 'beat_plan' and company_id = private.my_company_id()
  for update;
  if not found or not private.can_plan_for(s.rep_id) or s.rep_id = auth.uid() then
    raise exception 'plan not found';
  end if;
  if s.status <> 'pending' then
    raise exception 'this plan was already %', s.status;
  end if;
  if s.for_date < today then
    raise exception 'this plan is for a past day';
  end if;

  if p_approve then
    ids := coalesce(p_customers, array(select (e ->> 'customer_id')::uuid
                                       from jsonb_array_elements(s.payload -> 'stops') with ordinality t(e, n)
                                       order by n));
    if coalesce(array_length(ids, 1), 0) = 0 then
      raise exception 'keep at least one shop in the plan';
    end if;
    if exists (select 1 from unnest(ids) c where not exists (
      select 1 from public.customers x where x.id = c and x.company_id = s.company_id and x.active)) then
      raise exception 'a shop in the plan is not an active customer';
    end if;
    perform public.save_visit_plan(s.rep_id, s.for_date, ids,
                                   coalesce(nullif(trim(p_note), ''), 'Planned by the visit planner'));
  end if;

  update public.agent_suggestions
  set status = case when p_approve then 'approved' else 'rejected' end,
      decided_by = auth.uid(), decided_at = now(), note = nullif(trim(p_note), ''),
      payload = case when p_approve then payload || jsonb_build_object(
                  'approved_customers', to_jsonb(ids),
                  'edited', to_jsonb(ids) <> (select jsonb_agg(e -> 'customer_id') from jsonb_array_elements(payload -> 'stops') e))
                else payload end
  where id = p_suggestion;
  perform private.audit(s.company_id, case when p_approve then 'plan_approved' else 'plan_rejected' end,
                        'suggestion', p_suggestion, jsonb_build_object('rep', s.rep_id, 'date', s.for_date));
end $$;

revoke execute on function public.run_beat_planner(date) from public, anon;
revoke execute on function public.run_nightly_beat_planner() from public, anon, authenticated;
revoke execute on function public.decide_plan(uuid, boolean, uuid[], text) from public, anon;
grant execute on function public.run_beat_planner(date) to authenticated;
grant execute on function public.run_nightly_beat_planner() to service_role;
grant execute on function public.decide_plan(uuid, boolean, uuid[], text) to authenticated;

-- Private helpers are for the database's own functions only (see the security audit, step 13).
revoke execute on all functions in schema private from public, anon;
