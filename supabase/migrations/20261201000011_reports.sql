-- Step 12: reports and dashboard numbers.
-- Both functions run as the caller (security invoker), so every count goes through the same RLS
-- policies as the app's own screens: admins see the company, managers their team, reps themselves.
-- Days are counted in the company's time zone.

create function private.my_timezone() returns text
language sql stable security definer set search_path = ''
as $$ select coalesce((select timezone from public.companies where id = private.my_company_id()), 'Asia/Kolkata') $$;
grant execute on function private.my_timezone() to authenticated;

-- ---------------------------------------------------------------- report: per rep and per day
-- p_rep narrows to one person (still only someone the caller may see).
create function public.report(p_from date, p_to date, p_rep uuid default null) returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  tz      text := private.my_timezone();
  by_rep  jsonb;
  by_day  jsonb;
begin
  if private.my_company_id() is null then
    raise exception 'not signed in';
  end if;
  if p_from is null or p_to is null or p_to < p_from then
    raise exception 'pick a start date on or before the end date';
  end if;
  if p_to - p_from > 366 then
    raise exception 'a report can cover one year at most';
  end if;

  with
  v as (
    select rep_id, customer_id, plan_item_id, check_in_at, check_out_at
    from public.visits
    where (check_in_at at time zone tz)::date between p_from and p_to
      and (p_rep is null or rep_id = p_rep)
  ),
  o as (
    select rep_id, total from public.orders
    where status <> 'cancelled'
      and (created_at at time zone tz)::date between p_from and p_to
      and (p_rep is null or rep_id = p_rep)
  ),
  c as (
    select rep_id, amount, status from public.collections
    where status <> 'rejected'
      and (created_at at time zone tz)::date between p_from and p_to
      and (p_rep is null or rep_id = p_rep)
  ),
  pl as (
    select vp.rep_id, count(*) as planned
    from public.visit_plan_items i join public.visit_plans vp on vp.id = i.plan_id
    where vp.plan_date between p_from and p_to and (p_rep is null or vp.rep_id = p_rep)
    group by vp.rep_id
  ),
  people as (
    select p.user_id, p.full_name, p.email
    from public.profiles p
    where p.company_id = private.my_company_id()
      and (p.user_id = auth.uid() or private.can_plan_for(p.user_id))
      and (p_rep is null or p.user_id = p_rep)
      and (
        (p.role = 'rep' and p.active)
        or exists (select 1 from v where v.rep_id = p.user_id)
        or exists (select 1 from o where o.rep_id = p.user_id)
        or exists (select 1 from c where c.rep_id = p.user_id)
      )
  )
  select coalesce(jsonb_agg(r order by r ->> 'rep_name'), '[]'::jsonb) into by_rep
  from (
    select jsonb_build_object(
      'rep_id', p.user_id,
      'rep_name', coalesce(nullif(p.full_name, ''), p.email, 'Unknown'),
      'planned', coalesce((select planned from pl where pl.rep_id = p.user_id), 0),
      'planned_done', (select count(*) from v where v.rep_id = p.user_id and v.plan_item_id is not null),
      'visits', (select count(*) from v where v.rep_id = p.user_id),
      'shops', (select count(distinct customer_id) from v where v.rep_id = p.user_id),
      'minutes', (select coalesce(round(sum(extract(epoch from (check_out_at - check_in_at))) / 60), 0)
                  from v where v.rep_id = p.user_id and check_out_at is not null),
      'orders', (select count(*) from o where o.rep_id = p.user_id),
      'order_value', (select coalesce(sum(total), 0) from o where o.rep_id = p.user_id),
      'collected', (select coalesce(sum(amount), 0) from c where c.rep_id = p.user_id and c.status = 'approved'),
      'pending', (select coalesce(sum(amount), 0) from c where c.rep_id = p.user_id and c.status = 'pending')
    ) as r
    from people p
  ) x;

  select coalesce(jsonb_agg(jsonb_build_object(
      'day', d::date,
      'visits', (select count(*) from public.visits v
                 where (v.check_in_at at time zone tz)::date = d::date and (p_rep is null or v.rep_id = p_rep)),
      'orders', (select count(*) from public.orders o
                 where o.status <> 'cancelled' and (o.created_at at time zone tz)::date = d::date
                   and (p_rep is null or o.rep_id = p_rep)),
      'order_value', (select coalesce(sum(total), 0) from public.orders o
                      where o.status <> 'cancelled' and (o.created_at at time zone tz)::date = d::date
                        and (p_rep is null or o.rep_id = p_rep)),
      'collected', (select coalesce(sum(amount), 0) from public.collections c
                    where c.status = 'approved' and (c.created_at at time zone tz)::date = d::date
                      and (p_rep is null or c.rep_id = p_rep))
    ) order by d), '[]'::jsonb) into by_day
  from generate_series(p_from, p_to, interval '1 day') d;

  return jsonb_build_object('from', p_from, 'to', p_to, 'by_rep', by_rep, 'by_day', by_day);
end $$;

-- ---------------------------------------------------------------- dashboard numbers
create function public.dashboard_stats() returns jsonb
language plpgsql stable security invoker set search_path = ''
as $$
declare
  tz     text := private.my_timezone();
  today  date := (now() at time zone private.my_timezone())::date;
  month  date := date_trunc('month', (now() at time zone private.my_timezone()))::date;
begin
  if private.my_company_id() is null then
    raise exception 'not signed in';
  end if;
  return jsonb_build_object(
    'today', today,
    'team_members', (select count(*) from public.profiles where active and user_id <> auth.uid()),
    'customers', (select count(*) from public.customers where active),
    'products', (select count(*) from public.products where active),
    'reps_in_field', (select count(distinct rep_id) from public.visits
                      where check_out_at is null and (check_in_at at time zone tz)::date = today),
    'visits_today', (select count(*) from public.visits where (check_in_at at time zone tz)::date = today),
    'planned_today', (select count(*) from public.visit_plan_items i join public.visit_plans p on p.id = i.plan_id
                      where p.plan_date = today),
    'orders_today', (select count(*) from public.orders
                     where status <> 'cancelled' and (created_at at time zone tz)::date = today),
    'order_value_today', (select coalesce(sum(total), 0) from public.orders
                          where status <> 'cancelled' and (created_at at time zone tz)::date = today),
    'orders_month', (select count(*) from public.orders
                     where status <> 'cancelled' and (created_at at time zone tz)::date >= month),
    'order_value_month', (select coalesce(sum(total), 0) from public.orders
                          where status <> 'cancelled' and (created_at at time zone tz)::date >= month),
    'orders_to_confirm', (select count(*) from public.orders where status = 'placed'),
    'collected_today', (select coalesce(sum(amount), 0) from public.collections
                        where status <> 'rejected' and (created_at at time zone tz)::date = today),
    'collections_to_review', (select count(*) from public.collections
                              where status = 'pending'
                                and (private.my_role() = 'admin' or rep_id <> auth.uid())),
    'outstanding', (select coalesce(sum(outstanding), 0) from public.bills where outstanding > 0),
    'overdue_bills', (select count(*) from public.bills where outstanding > 0 and due_date < today),
    'open_leads', (select count(*) from public.leads where status not in ('won', 'lost')),
    'follow_ups_due', (select count(*) from public.leads
                       where status not in ('won', 'lost') and next_follow_up <= today)
  );
end $$;

revoke execute on function public.report(date, date, uuid) from public, anon;
revoke execute on function public.dashboard_stats() from public, anon;
grant execute on function public.report(date, date, uuid) to authenticated;
grant execute on function public.dashboard_stats() to authenticated;
