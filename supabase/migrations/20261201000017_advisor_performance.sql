-- Performance Advisor follow-up (2026-12-05). No change to who can see or do what.
--
-- 1. RLS policies: wrap auth.uid() and the no-argument helpers (my_company_id, my_role, my_manager_id) in
--    (select ...), so Postgres works them out once per query instead of once per row.
-- 2. visit_plan_items: the "write" policy was FOR ALL, so it also applied to SELECT next to the select policy
--    (two policies checked on every read). It becomes separate insert/update/delete policies, same rule.
-- 3. Indexes for foreign keys that had no usable index (speeds up joins, per-customer screens and deletes).

-- 1. Same rules, evaluated once per query --------------------------------------------------------------

drop policy profiles_select on public.profiles;
create policy profiles_select on public.profiles for select to authenticated
  using (
    company_id = (select private.my_company_id())
    and (
      (select private.my_role()) in ('admin', 'manager')
      or user_id = (select auth.uid())
      or user_id = (select private.my_manager_id())
    )
  );

drop policy profiles_update on public.profiles;
create policy profiles_update on public.profiles for update to authenticated
  using (
    company_id = (select private.my_company_id())
    and ((select private.my_role()) = 'admin' or user_id = (select auth.uid()))
  )
  with check (company_id = (select private.my_company_id()));

drop policy customers_select on public.customers;
create policy customers_select on public.customers for select to authenticated
  using (
    company_id = (select private.my_company_id())
    and (
      (select private.my_role()) in ('admin', 'manager')
      or assigned_to = (select auth.uid())
      or private.on_my_plan(id)
    )
  );

drop policy customers_insert on public.customers;
create policy customers_insert on public.customers for insert to authenticated
  with check (
    company_id = (select private.my_company_id())
    and ((select private.my_role()) in ('admin', 'manager') or assigned_to = (select auth.uid()))
  );

drop policy customers_update on public.customers;
create policy customers_update on public.customers for update to authenticated
  using (
    company_id = (select private.my_company_id())
    and ((select private.my_role()) in ('admin', 'manager') or assigned_to = (select auth.uid()))
  )
  with check (
    company_id = (select private.my_company_id())
    and ((select private.my_role()) in ('admin', 'manager') or assigned_to = (select auth.uid()))
  );

-- The rep's own rows, or a rep the caller may plan for (their manager, or an admin).
drop policy visit_plans_select on public.visit_plans;
create policy visit_plans_select on public.visit_plans for select to authenticated
  using (company_id = (select private.my_company_id()) and (rep_id = (select auth.uid()) or private.can_plan_for(rep_id)));

drop policy visits_select on public.visits;
create policy visits_select on public.visits for select to authenticated
  using (company_id = (select private.my_company_id()) and (rep_id = (select auth.uid()) or private.can_plan_for(rep_id)));

drop policy orders_select on public.orders;
create policy orders_select on public.orders for select to authenticated
  using (company_id = (select private.my_company_id()) and (rep_id = (select auth.uid()) or private.can_plan_for(rep_id)));

drop policy collections_select on public.collections;
create policy collections_select on public.collections for select to authenticated
  using (company_id = (select private.my_company_id()) and (rep_id = (select auth.uid()) or private.can_plan_for(rep_id)));

drop policy agent_suggestions_select on public.agent_suggestions;
create policy agent_suggestions_select on public.agent_suggestions for select to authenticated
  using (company_id = (select private.my_company_id()) and (rep_id = (select auth.uid()) or private.can_plan_for(rep_id)));

-- 2. visit_plan_items: one policy per action ----------------------------------------------------------
-- Reading stays with visit_plan_items_select (the plan is visible to you). Writing needs a plan for a rep you
-- may plan for, exactly as the old FOR ALL policy said.

drop policy visit_plan_items_select on public.visit_plan_items;
create policy visit_plan_items_select on public.visit_plan_items for select to authenticated
  using (
    company_id = (select private.my_company_id())
    and exists (select 1 from public.visit_plans p where p.id = plan_id)
  );

drop policy visit_plan_items_write on public.visit_plan_items;
create policy visit_plan_items_insert on public.visit_plan_items for insert to authenticated
  with check (
    company_id = (select private.my_company_id())
    and exists (select 1 from public.visit_plans p where p.id = plan_id and private.can_plan_for(p.rep_id))
  );
create policy visit_plan_items_update on public.visit_plan_items for update to authenticated
  using (
    company_id = (select private.my_company_id())
    and exists (select 1 from public.visit_plans p where p.id = plan_id and private.can_plan_for(p.rep_id))
  )
  with check (
    company_id = (select private.my_company_id())
    and exists (select 1 from public.visit_plans p where p.id = plan_id and private.can_plan_for(p.rep_id))
  );
create policy visit_plan_items_delete on public.visit_plan_items for delete to authenticated
  using (
    company_id = (select private.my_company_id())
    and exists (select 1 from public.visit_plans p where p.id = plan_id and private.can_plan_for(p.rep_id))
  );

-- 3. Foreign-key indexes ------------------------------------------------------------------------------
-- Composite keys (x_id, company_id) get a matching two-column index; three old one-column indexes that
-- the new ones cover are dropped. Six keys are left as they are: an existing index already starts with
-- the key's own column (bills, orders by customer; order_items, order_events by order; lead_activities by
-- lead; visit_plan_items by plan), and company_id adds nothing there, as it always matches the parent row.

create index agent_runs_started_by_idx          on public.agent_runs (started_by);
create index agent_settings_updated_by_idx      on public.agent_settings (updated_by);
create index agent_suggestions_customer_idx     on public.agent_suggestions (customer_id, company_id);
create index agent_suggestions_decided_by_idx   on public.agent_suggestions (decided_by);
create index agent_suggestions_run_idx          on public.agent_suggestions (run_id);
create index audit_log_actor_idx                on public.audit_log (actor_id);
create index collections_bill_company_idx       on public.collections (bill_id, company_id);
drop index public.collections_bill_idx;
create index collections_customer_idx           on public.collections (customer_id, company_id);
create index collections_reviewed_by_idx        on public.collections (reviewed_by);
create index collections_visit_idx              on public.collections (visit_id);
create index contacts_customer_company_idx      on public.contacts (customer_id, company_id);
drop index public.contacts_customer_idx;
create index customers_created_by_idx           on public.customers (created_by);
create index lead_activities_actor_idx          on public.lead_activities (actor_id);
create index leads_converted_customer_idx       on public.leads (converted_customer_id, company_id);
create index leads_created_by_idx               on public.leads (created_by);
create index order_events_by_user_idx           on public.order_events (by_user);
create index order_events_company_idx           on public.order_events (company_id);
create index order_items_company_idx            on public.order_items (company_id);
create index order_items_product_idx            on public.order_items (product_id);
create index orders_visit_idx                   on public.orders (visit_id);
create index visit_plan_items_company_idx       on public.visit_plan_items (company_id);
create index visit_plan_items_customer_company_idx on public.visit_plan_items (customer_id, company_id);
drop index public.visit_plan_items_customer_idx;
create index visit_plans_created_by_idx         on public.visit_plans (created_by);
create index visits_customer_idx                on public.visits (customer_id, company_id);
create index visits_plan_item_idx               on public.visits (plan_item_id);
