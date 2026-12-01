-- Step 5: product catalogue + CSV import.
-- Everyone in the company can read products (reps need prices to take orders);
-- only admins and managers change them; only admins delete.

create table public.products (
  id          uuid primary key default gen_random_uuid(),
  company_id  uuid not null default private.my_company_id() references public.companies (id) on delete cascade,
  sku         text check (char_length(sku) between 1 and 60),
  name        text not null check (char_length(trim(name)) between 1 and 160),
  category    text check (char_length(category) <= 60),
  unit        text not null default 'pcs' check (char_length(trim(unit)) between 1 and 20),
  price       numeric(12, 2) not null default 0 check (price >= 0),
  mrp         numeric(12, 2) check (mrp >= 0),
  tax_rate    numeric(5, 2) not null default 0 check (tax_rate between 0 and 100),
  hsn         text check (char_length(hsn) <= 10),
  active      boolean not null default true,
  custom      jsonb not null default '{}'::jsonb,
  created_at  timestamptz not null default now(),
  updated_at  timestamptz not null default now(),
  unique (id, company_id)
);
-- SKUs are unique within a company (case-insensitive); products without a SKU are allowed.
create unique index products_company_sku_idx on public.products (company_id, lower(sku)) where sku is not null;
create index products_company_name_idx on public.products (company_id, name);

create function private.guard_product() returns trigger
language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if new.company_id <> old.company_id then
      raise exception 'company cannot be changed';
    end if;
    new.created_at := old.created_at;
    new.updated_at := now();
  end if;
  return new;
end $$;

create trigger products_guard before insert or update on public.products
  for each row execute function private.guard_product();

revoke all on public.products from anon, authenticated;
grant select, insert, update, delete on public.products to authenticated;

alter table public.products enable row level security;

create policy products_select on public.products for select to authenticated
  using (company_id = private.my_company_id());

create policy products_insert on public.products for insert to authenticated
  with check (company_id = private.my_company_id() and private.my_role() in ('admin', 'manager'));

create policy products_update on public.products for update to authenticated
  using (company_id = private.my_company_id() and private.my_role() in ('admin', 'manager'))
  with check (company_id = private.my_company_id());

create policy products_delete_admin on public.products for delete to authenticated
  using (company_id = private.my_company_id() and private.my_role() = 'admin');

-- Price lists change often, so the import updates products it already knows
-- (matched by SKU, or by name when the row has no SKU) and adds the rest.
-- One transaction: any bad row aborts the whole import, naming the row.
create function public.import_products(p_rows jsonb) returns jsonb
language plpgsql security invoker set search_path = ''
as $$
declare
  r         jsonb;
  i         int := 0;
  inserted  int := 0;
  updated   int := 0;
  v_sku     text;
  v_name    text;
  found_id  uuid;
begin
  if private.my_role() is null or private.my_role() not in ('admin', 'manager') then
    raise exception 'only admins and managers can import products';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a list';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'import at most 5000 rows at a time';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    i := i + 1;
    v_sku := nullif(trim(r ->> 'sku'), '');
    v_name := trim(coalesce(r ->> 'name', ''));
    begin
      if v_sku is not null then
        select id into found_id from public.products
        where company_id = private.my_company_id() and lower(sku) = lower(v_sku);
      else
        select id into found_id from public.products
        where company_id = private.my_company_id() and sku is null and lower(name) = lower(v_name)
        limit 1;
      end if;

      if found_id is null then
        insert into public.products (sku, name, category, unit, price, mrp, tax_rate, hsn)
        values (
          v_sku,
          v_name,
          nullif(trim(r ->> 'category'), ''),
          coalesce(nullif(trim(r ->> 'unit'), ''), 'pcs'),
          coalesce((r ->> 'price')::numeric, 0),
          (r ->> 'mrp')::numeric,
          coalesce((r ->> 'tax_rate')::numeric, 0),
          nullif(trim(r ->> 'hsn'), '')
        );
        inserted := inserted + 1;
      else
        -- Only overwrite what the file actually provides.
        update public.products p set
          name     = v_name,
          category = coalesce(nullif(trim(r ->> 'category'), ''), p.category),
          unit     = coalesce(nullif(trim(r ->> 'unit'), ''), p.unit),
          price    = coalesce((r ->> 'price')::numeric, p.price),
          mrp      = coalesce((r ->> 'mrp')::numeric, p.mrp),
          tax_rate = coalesce((r ->> 'tax_rate')::numeric, p.tax_rate),
          hsn      = coalesce(nullif(trim(r ->> 'hsn'), ''), p.hsn),
          active   = true
        where p.id = found_id;
        updated := updated + 1;
      end if;
    exception when others then
      raise exception 'Row %: %', i, sqlerrm;
    end;
  end loop;

  return jsonb_build_object('inserted', inserted, 'updated', updated);
end $$;

revoke execute on function public.import_products(jsonb) from public, anon;
grant execute on function public.import_products(jsonb) to authenticated;
