-- Step 8: orders. A rep books an order for a customer (usually during a visit);
-- admins and managers move it through its statuses.
-- Who sees what:
--   admin   - every order in the company
--   manager - their own and their reps' orders
--   rep     - their own orders
-- Orders are written only through place_order() and set_order_status():
-- prices and totals are always worked out in the database from the product list,
-- never trusted from the phone.

create table public.orders (
  id                 uuid primary key default gen_random_uuid(),
  company_id         uuid not null references public.companies (id) on delete cascade,
  order_no           int not null,
  customer_id        uuid not null,
  rep_id             uuid not null references public.profiles (user_id) on delete restrict,
  visit_id           uuid references public.visits (id) on delete set null,
  status             text not null default 'placed'
                     check (status in ('placed', 'confirmed', 'dispatched', 'delivered', 'cancelled')),
  subtotal           numeric(14, 2) not null check (subtotal >= 0),
  tax_total          numeric(14, 2) not null check (tax_total >= 0),
  total              numeric(14, 2) not null check (total >= 0),
  notes              text check (char_length(notes) <= 1000),
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (company_id, order_no),
  unique (id, company_id),
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete restrict
);
create index orders_company_time_idx on public.orders (company_id, created_at desc);
create index orders_rep_time_idx on public.orders (rep_id, created_at desc);
create index orders_customer_idx on public.orders (customer_id, created_at desc);

create table public.order_items (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  order_id     uuid not null,
  product_id   uuid references public.products (id) on delete set null,
  -- Snapshot of the product as it was sold, so later price changes don't rewrite old orders.
  sku          text,
  name         text not null,
  unit         text not null,
  qty          numeric(12, 3) not null check (qty > 0 and qty <= 100000),
  price        numeric(12, 2) not null check (price >= 0),
  tax_rate     numeric(5, 2) not null check (tax_rate between 0 and 100),
  line_total   numeric(14, 2) not null,
  tax_amount   numeric(14, 2) not null,
  position     int not null,
  foreign key (order_id, company_id) references public.orders (id, company_id) on delete cascade
);
create index order_items_order_idx on public.order_items (order_id, position);

-- Every status change, who made it and why: the order's history.
create table public.order_events (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null references public.companies (id) on delete cascade,
  order_id    uuid not null,
  status      text not null,
  note        text check (char_length(note) <= 500),
  by_user     uuid references public.profiles (user_id) on delete set null,
  at          timestamptz not null default now(),
  foreign key (order_id, company_id) references public.orders (id, company_id) on delete cascade
);
create index order_events_order_idx on public.order_events (order_id, at);

-- Per-company running order numbers (1, 2, 3 ...).
create table private.order_counters (
  company_id  uuid primary key references public.companies (id) on delete cascade,
  last_no     int not null
);

-- ---------------------------------------------------------------- grants + RLS
revoke all on public.orders       from anon, authenticated;
revoke all on public.order_items  from anon, authenticated;
revoke all on public.order_events from anon, authenticated;
grant select on public.orders, public.order_items, public.order_events to authenticated;

alter table public.orders       enable row level security;
alter table public.order_items  enable row level security;
alter table public.order_events enable row level security;

-- can_plan_for(rep) is true for admins and for the rep's own manager.
create policy orders_select on public.orders for select to authenticated
  using (company_id = private.my_company_id() and (rep_id = auth.uid() or private.can_plan_for(rep_id)));

create policy order_items_select on public.order_items for select to authenticated
  using (company_id = private.my_company_id() and exists (select 1 from public.orders o where o.id = order_id));

create policy order_events_select on public.order_events for select to authenticated
  using (company_id = private.my_company_id() and exists (select 1 from public.orders o where o.id = order_id));

-- ---------------------------------------------------------------- place an order
-- p_items: [{"product_id": "...", "qty": 2}, ...]. Prices, tax and totals come from the products table.
create function public.place_order(
  p_customer uuid,
  p_items jsonb,
  p_visit uuid default null,
  p_notes text default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_company  uuid := private.my_company_id();
  v_order    uuid;
  v_no       int;
  r          jsonb;
  p          public.products%rowtype;
  v_qty      numeric;
  v_line     numeric;
  v_tax      numeric;
  v_sub      numeric := 0;
  v_taxsum   numeric := 0;
  v_pos      int := 0;
begin
  if v_company is null then
    raise exception 'not signed in';
  end if;
  if not private.can_see_customer(p_customer) then
    raise exception 'customer not found';
  end if;
  if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'add at least one product';
  end if;
  if jsonb_array_length(p_items) > 300 then
    raise exception 'an order can have at most 300 lines';
  end if;
  if p_visit is not null and not exists (
    select 1 from public.visits v
    where v.id = p_visit and v.rep_id = auth.uid() and v.customer_id = p_customer and v.company_id = v_company
  ) then
    raise exception 'that visit is not yours or is for another customer';
  end if;

  insert into private.order_counters as c (company_id, last_no) values (v_company, 1)
  on conflict (company_id) do update set last_no = c.last_no + 1
  returning last_no into v_no;

  insert into public.orders (company_id, order_no, customer_id, rep_id, visit_id, subtotal, tax_total, total, notes)
  values (v_company, v_no, p_customer, auth.uid(), p_visit, 0, 0, 0, nullif(trim(p_notes), ''))
  returning id into v_order;

  for r in select value from jsonb_array_elements(p_items) loop
    v_pos := v_pos + 1;
    select * into p from public.products
    where id = (r ->> 'product_id')::uuid and company_id = v_company and active;
    if not found then
      raise exception 'line %: product not found or no longer sold', v_pos;
    end if;
    v_qty := (r ->> 'qty')::numeric;
    if v_qty is null or v_qty <= 0 then
      raise exception 'line %: quantity must be more than 0', v_pos;
    end if;
    v_line := round(v_qty * p.price, 2);
    v_tax := round(v_line * p.tax_rate / 100, 2);
    v_sub := v_sub + v_line;
    v_taxsum := v_taxsum + v_tax;
    insert into public.order_items
      (company_id, order_id, product_id, sku, name, unit, qty, price, tax_rate, line_total, tax_amount, position)
    values (v_company, v_order, p.id, p.sku, p.name, p.unit, v_qty, p.price, p.tax_rate, v_line, v_tax, v_pos);
  end loop;

  update public.orders set subtotal = v_sub, tax_total = v_taxsum, total = v_sub + v_taxsum where id = v_order;
  insert into public.order_events (company_id, order_id, status, by_user) values (v_company, v_order, 'placed', auth.uid());
  return v_order;
end $$;

-- ---------------------------------------------------------------- change status
-- placed -> confirmed | cancelled; confirmed -> dispatched | cancelled; dispatched -> delivered.
-- Admins and the rep's manager move orders along; a rep may only cancel their own order while it is still 'placed'.
create function public.set_order_status(p_order uuid, p_status text, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  o public.orders%rowtype;
  v_ok boolean;
begin
  select * into o from public.orders where id = p_order and company_id = private.my_company_id();
  if not found or not (o.rep_id = auth.uid() or private.can_plan_for(o.rep_id)) then
    raise exception 'order not found';
  end if;

  v_ok := (o.status, p_status) in (
    ('placed', 'confirmed'), ('placed', 'cancelled'),
    ('confirmed', 'dispatched'), ('confirmed', 'cancelled'),
    ('dispatched', 'delivered')
  );
  if not v_ok then
    raise exception 'cannot change an order from % to %', o.status, p_status;
  end if;

  if not private.can_plan_for(o.rep_id) then
    -- The rep themself (not their manager or admin).
    if not (p_status = 'cancelled' and o.status = 'placed') then
      raise exception 'only a manager or admin can change this order';
    end if;
  end if;
  if p_status = 'cancelled' and nullif(trim(p_note), '') is null then
    raise exception 'give a reason for cancelling';
  end if;

  update public.orders set status = p_status, updated_at = now() where id = p_order;
  insert into public.order_events (company_id, order_id, status, note, by_user)
  values (o.company_id, p_order, p_status, nullif(trim(p_note), ''), auth.uid());
end $$;

revoke execute on function public.place_order(uuid, jsonb, uuid, text) from public, anon;
revoke execute on function public.set_order_status(uuid, text, text) from public, anon;
grant execute on function public.place_order(uuid, jsonb, uuid, text) to authenticated;
grant execute on function public.set_order_status(uuid, text, text) to authenticated;
