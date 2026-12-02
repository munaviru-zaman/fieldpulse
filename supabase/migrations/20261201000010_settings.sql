-- Step 11: company settings and customisation.
-- Stored in companies.settings (jsonb) and companies.tax_label, written only by an admin through
-- save_company_settings, which checks and cleans the whole object. Shape:
-- {
--   "modules": {"leads": true, "orders": true, "collections": true},
--   "rules":   {"collections_need_approval": true, "visit_photo_required": false},
--   "lists":   {"customer_categories": [...], "lead_sources": [...], "visit_outcomes": [...],
--               "payment_methods": [subset of Cash, Cheque, UPI, Bank transfer],
--               "lead_stage_names": {"new": "Fresh", ...}},
--   "custom_fields": {"customers": [field], "leads": [field], "visits": [field]}
-- }
-- field = {"key": "shop_size", "label": "Shop size", "type": "text|number|date|dropdown",
--          "options": [...] (dropdown only), "required": false}
-- The database enforces modules, rules, lists that carry meaning (visit outcomes, payment methods)
-- and custom field types. "required" custom fields are enforced by the app's forms, so imports and
-- lead conversion still work.

-- Admins could update any companies column; now only the name, and settings go through the function.
revoke update on public.companies from authenticated;
grant update (name) on public.companies to authenticated;

-- ---------------------------------------------------------------- defaults + readers
create function private.default_settings() returns jsonb
language sql immutable set search_path = ''
as $$
  select jsonb_build_object(
    'modules', jsonb_build_object('leads', true, 'orders', true, 'collections', true),
    'rules', jsonb_build_object('collections_need_approval', true, 'visit_photo_required', false),
    'lists', jsonb_build_object(
      'customer_categories', jsonb_build_array('Retailer', 'Wholesaler', 'Pharmacy', 'Supermarket'),
      'lead_sources', jsonb_build_array('Walk-in', 'Referral', 'Phone call', 'WhatsApp', 'Website', 'Trade show', 'Other'),
      'visit_outcomes', jsonb_build_array('Order taken', 'Payment collected', 'Follow-up needed',
                                          'Owner not available', 'Shop closed', 'Not interested', 'Other'),
      'payment_methods', jsonb_build_array('Cash', 'Cheque', 'UPI', 'Bank transfer'),
      'lead_stage_names', '{}'::jsonb),
    'custom_fields', jsonb_build_object('customers', '[]'::jsonb, 'leads', '[]'::jsonb, 'visits', '[]'::jsonb)
  )
$$;

-- A company's settings with defaults filled in for anything never saved.
create function private.company_settings(p_company uuid) returns jsonb
language sql stable security definer set search_path = ''
as $$
  select d || jsonb_build_object(
    'modules', (d -> 'modules') || coalesce(s -> 'modules', '{}'),
    'rules', (d -> 'rules') || coalesce(s -> 'rules', '{}'),
    'lists', (d -> 'lists') || coalesce(s -> 'lists', '{}'),
    'custom_fields', (d -> 'custom_fields') || coalesce(s -> 'custom_fields', '{}'))
  from (select private.default_settings() as d) x
  left join public.companies c on c.id = p_company
  cross join lateral (select coalesce(c.settings, '{}'::jsonb) as s) y
$$;

create function private.module_on(p_company uuid, p_module text) returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce((private.company_settings(p_company) -> 'modules' ->> p_module)::boolean, true) $$;

create function private.rule_on(p_company uuid, p_rule text) returns boolean
language sql stable security definer set search_path = ''
as $$ select coalesce((private.company_settings(p_company) -> 'rules' ->> p_rule)::boolean, false) $$;

create function private.in_list(p_company uuid, p_list text, p_value text) returns boolean
language sql stable security definer set search_path = ''
as $$ select (private.company_settings(p_company) -> 'lists' -> p_list) ? p_value $$;

-- ---------------------------------------------------------------- checking settings
-- A list of 1..p_max distinct, non-empty strings of up to 60 characters, trimmed.
create function private.clean_list(p_value jsonb, p_name text, p_min int, p_max int default 50) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  out  jsonb := '[]'::jsonb;
  v    jsonb;
  t    text;
begin
  if p_value is null or jsonb_typeof(p_value) <> 'array' then
    raise exception '% must be a list', p_name;
  end if;
  for v in select value from jsonb_array_elements(p_value) loop
    if jsonb_typeof(v) <> 'string' then
      raise exception '% must contain only words', p_name;
    end if;
    t := regexp_replace(trim(v #>> '{}'), '\s+', ' ', 'g');
    if t = '' then
      continue;
    end if;
    if char_length(t) > 60 then
      raise exception '"%" in % is too long (60 characters at most)', t, p_name;
    end if;
    if exists (select 1 from jsonb_array_elements_text(out) e where lower(e) = lower(t)) then
      raise exception '"%" is in % twice', t, p_name;
    end if;
    out := out || to_jsonb(t);
  end loop;
  if jsonb_array_length(out) < p_min then
    raise exception '% needs at least % item(s)', p_name, p_min;
  end if;
  if jsonb_array_length(out) > p_max then
    raise exception '% can have at most % items', p_name, p_max;
  end if;
  return out;
end $$;

create function private.clean_fields(p_value jsonb, p_entity text) returns jsonb
language plpgsql immutable set search_path = ''
as $$
declare
  out    jsonb := '[]'::jsonb;
  f      jsonb;
  k      text;
  lbl    text;
  typ    text;
begin
  if p_value is null then
    return out;
  end if;
  if jsonb_typeof(p_value) <> 'array' then
    raise exception 'custom fields for % must be a list', p_entity;
  end if;
  if jsonb_array_length(p_value) > 20 then
    raise exception 'at most 20 custom fields for %', p_entity;
  end if;
  for f in select value from jsonb_array_elements(p_value) loop
    k := f ->> 'key';
    lbl := trim(coalesce(f ->> 'label', ''));
    typ := f ->> 'type';
    if k is null or k !~ '^[a-z][a-z0-9_]{0,39}$' then
      raise exception 'custom field key "%" is not valid', coalesce(k, '');
    end if;
    if lbl = '' or char_length(lbl) > 60 then
      raise exception 'every custom field needs a name of up to 60 characters';
    end if;
    if typ is null or typ not in ('text', 'number', 'date', 'dropdown') then
      raise exception 'custom field "%" has an unknown type', lbl;
    end if;
    if exists (select 1 from jsonb_array_elements(out) e where e ->> 'key' = k) then
      raise exception 'two custom fields for % use the key "%"', p_entity, k;
    end if;
    if exists (select 1 from jsonb_array_elements(out) e where lower(e ->> 'label') = lower(lbl)) then
      raise exception 'two custom fields for % are called "%"', p_entity, lbl;
    end if;
    out := out || (jsonb_build_object(
      'key', k, 'label', lbl, 'type', typ,
      'required', coalesce((f ->> 'required')::boolean, false))
      || case when typ = 'dropdown'
           then jsonb_build_object('options', private.clean_list(f -> 'options', 'the choices for "' || lbl || '"', 1, 30))
           else '{}'::jsonb end);
  end loop;
  return out;
end $$;

-- ---------------------------------------------------------------- save (admin)
-- Takes the whole settings object, checks it, and stores a clean copy. Returns what was stored.
create function public.save_company_settings(p_settings jsonb, p_tax_label text default null) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_company  uuid := private.my_company_id();
  s          jsonb := coalesce(p_settings, '{}'::jsonb);
  d          jsonb := private.default_settings();
  m          jsonb;
  r          jsonb;
  l          jsonb;
  names      jsonb := '{}'::jsonb;
  st         text;
  out        jsonb;
  v_tax      text := nullif(trim(p_tax_label), '');
begin
  if v_company is null or private.my_role() <> 'admin' then
    raise exception 'only admins can change settings';
  end if;
  if jsonb_typeof(s) <> 'object' then
    raise exception 'settings must be an object';
  end if;
  if v_tax is not null and char_length(v_tax) > 12 then
    raise exception 'tax name can be 12 characters at most';
  end if;

  m := coalesce(s -> 'modules', '{}');
  r := coalesce(s -> 'rules', '{}');
  l := coalesce(s -> 'lists', '{}');

  if l ? 'lead_stage_names' then
    if jsonb_typeof(l -> 'lead_stage_names') <> 'object' then
      raise exception 'lead stage names must be an object';
    end if;
    for st in select key from jsonb_each(l -> 'lead_stage_names') loop
      if st not in ('new', 'contacted', 'qualified', 'proposal', 'negotiation', 'won', 'lost') then
        raise exception 'unknown lead stage "%"', st;
      end if;
      if nullif(trim(l -> 'lead_stage_names' ->> st), '') is not null then
        if char_length(trim(l -> 'lead_stage_names' ->> st)) > 30 then
          raise exception 'stage names can be 30 characters at most';
        end if;
        names := names || jsonb_build_object(st, trim(l -> 'lead_stage_names' ->> st));
      end if;
    end loop;
  end if;

  if l ? 'payment_methods' and exists (
    select 1 from jsonb_array_elements_text(l -> 'payment_methods') p
    where p not in ('Cash', 'Cheque', 'UPI', 'Bank transfer')
  ) then
    raise exception 'payment methods can only be Cash, Cheque, UPI and Bank transfer';
  end if;

  out := jsonb_build_object(
    'modules', jsonb_build_object(
      'leads', coalesce((m ->> 'leads')::boolean, true),
      'orders', coalesce((m ->> 'orders')::boolean, true),
      'collections', coalesce((m ->> 'collections')::boolean, true)),
    'rules', jsonb_build_object(
      'collections_need_approval', coalesce((r ->> 'collections_need_approval')::boolean, true),
      'visit_photo_required', coalesce((r ->> 'visit_photo_required')::boolean, false)),
    'lists', jsonb_build_object(
      'customer_categories', private.clean_list(coalesce(l -> 'customer_categories', d #> '{lists,customer_categories}'), 'customer categories', 0),
      'lead_sources', private.clean_list(coalesce(l -> 'lead_sources', d #> '{lists,lead_sources}'), 'lead sources', 1),
      'visit_outcomes', private.clean_list(coalesce(l -> 'visit_outcomes', d #> '{lists,visit_outcomes}'), 'visit outcomes', 1),
      'payment_methods', private.clean_list(coalesce(l -> 'payment_methods', d #> '{lists,payment_methods}'), 'payment methods', 1),
      'lead_stage_names', names),
    'custom_fields', jsonb_build_object(
      'customers', private.clean_fields(s #> '{custom_fields,customers}', 'customers'),
      'leads', private.clean_fields(s #> '{custom_fields,leads}', 'leads'),
      'visits', private.clean_fields(s #> '{custom_fields,visits}', 'visits'))
  );

  update public.companies set settings = out, tax_label = coalesce(v_tax, tax_label) where id = v_company;
  return out;
end $$;

revoke execute on function public.save_company_settings(jsonb, text) from public, anon;
grant execute on function public.save_company_settings(jsonb, text) to authenticated;

-- ---------------------------------------------------------------- custom field values
-- Checks custom values against the company's field list and returns a clean copy:
-- known fields are type-checked (empty values dropped); unknown keys are dropped, except ones the
-- record already had (a field the admin later removed keeps its old value).
create function private.check_custom(p_company uuid, p_entity text, p_new jsonb, p_old jsonb default '{}')
returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  fields  jsonb := private.company_settings(p_company) -> 'custom_fields' -> p_entity;
  out     jsonb := '{}'::jsonb;
  f       jsonb;
  k       text;
  v       jsonb;
  t       text;
begin
  if p_new is null or p_new = '{}'::jsonb then
    return '{}'::jsonb;
  end if;
  if jsonb_typeof(p_new) <> 'object' then
    raise exception 'custom values must be an object';
  end if;
  if char_length(p_new::text) > 8000 then
    raise exception 'custom values are too long';
  end if;

  for k, v in select key, value from jsonb_each(p_new) loop
    f := null;
    select e into f from jsonb_array_elements(coalesce(fields, '[]')) e where e ->> 'key' = k;
    if f is null then
      if coalesce(p_old, '{}') -> k = v then
        out := out || jsonb_build_object(k, v);
      end if;
      continue;
    end if;
    if v is null or jsonb_typeof(v) = 'null' or trim(v #>> '{}') = '' then
      continue;
    end if;
    if jsonb_typeof(v) in ('object', 'array') then
      raise exception '"%" must be a single value', f ->> 'label';
    end if;
    t := trim(v #>> '{}');
    case f ->> 'type'
      when 'number' then
        if t !~ '^-?\d+(\.\d+)?$' then
          raise exception '"%" must be a number', f ->> 'label';
        end if;
        out := out || jsonb_build_object(k, t::numeric);
      when 'date' then
        begin
          if t !~ '^\d{4}-\d{2}-\d{2}$' or to_char(t::date, 'YYYY-MM-DD') <> t then
            raise exception 'bad date';
          end if;
        exception when others then
          raise exception '"%" must be a date', f ->> 'label';
        end;
        out := out || jsonb_build_object(k, t);
      when 'dropdown' then
        if not (f -> 'options') ? t then
          raise exception '"%" must be one of its choices', f ->> 'label';
        end if;
        out := out || jsonb_build_object(k, t);
      else
        if char_length(t) > 500 then
          raise exception '"%" is too long (500 characters at most)', f ->> 'label';
        end if;
        out := out || jsonb_build_object(k, t);
    end case;
  end loop;
  return out;
end $$;

create function private.guard_custom() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' and new.custom is not distinct from old.custom then
    return new;
  end if;
  new.custom := private.check_custom(new.company_id, tg_argv[0], new.custom,
                                     case when tg_op = 'UPDATE' then old.custom else '{}'::jsonb end);
  return new;
end $$;

create trigger customers_custom before insert or update of custom on public.customers
  for each row execute function private.guard_custom('customers');
create trigger leads_custom before insert or update of custom on public.leads
  for each row execute function private.guard_custom('leads');
create trigger visits_custom before insert or update of custom on public.visits
  for each row execute function private.guard_custom('visits');

-- ---------------------------------------------------------------- modules
-- A switched-off module refuses new work; existing records stay readable.
create function private.guard_module() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.module_on(new.company_id, tg_argv[0]) then
    raise exception '% are switched off for this company', initcap(tg_argv[0]);
  end if;
  return new;
end $$;

create trigger orders_module before insert on public.orders
  for each row execute function private.guard_module('orders');
create trigger leads_module before insert or update on public.leads
  for each row execute function private.guard_module('leads');

-- Collections: module on, an allowed payment method, and approval only when the company wants it.
create function private.guard_collection() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  if not private.module_on(new.company_id, 'collections') then
    raise exception 'Collections are switched off for this company';
  end if;
  if not private.in_list(new.company_id, 'payment_methods', new.method) then
    raise exception '% is not accepted by this company', new.method;
  end if;
  if not private.rule_on(new.company_id, 'collections_need_approval') then
    new.status := 'approved';
    new.reviewed_at := now();
    new.reviewed_by := null;
    new.review_note := 'Approved automatically';
    -- record_collection already locked the bill and checked the amount against what is due.
    update public.bills set outstanding = outstanding - new.amount, updated_at = now() where id = new.bill_id;
  end if;
  return new;
end $$;

create trigger collections_rules before insert on public.collections
  for each row execute function private.guard_collection();

-- ---------------------------------------------------------------- check-out: outcome list, photo rule, custom fields
drop function public.check_out(uuid, text, text, text, double precision, double precision, real);

create function public.check_out(
  p_visit uuid,
  p_outcome text,
  p_notes text default null,
  p_photo_path text default null,
  p_lat double precision default null,
  p_lng double precision default null,
  p_accuracy real default null,
  p_custom jsonb default null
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
  if not private.in_list(v_company, 'visit_outcomes', trim(p_outcome)) then
    raise exception 'choose one of the visit outcomes';
  end if;
  if p_photo_path is null and private.rule_on(v_company, 'visit_photo_required') then
    raise exception 'a photo is required to check out';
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
    photo_path         = p_photo_path,
    custom             = coalesce(p_custom, custom)
  where id = p_visit and rep_id = auth.uid() and company_id = v_company and check_out_at is null;
  if not found then
    raise exception 'no open visit to check out of';
  end if;
end $$;

revoke execute on function public.check_out(uuid, text, text, text, double precision, double precision, real, jsonb) from public, anon;
grant execute on function public.check_out(uuid, text, text, text, double precision, double precision, real, jsonb) to authenticated;

-- ---------------------------------------------------------------- save_lead with custom fields
drop function public.save_lead(uuid, text, text, text, text, text, text, text, uuid);

-- Same as step 10, plus p_custom (null keeps the lead's current values).
create function public.save_lead(
  p_id uuid,
  p_name text,
  p_business text default null,
  p_phone text default null,
  p_email text default null,
  p_city text default null,
  p_source text default null,
  p_notes text default null,
  p_owner uuid default null,
  p_custom jsonb default null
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
  if not private.module_on(v_company, 'leads') then
    raise exception 'Leads are switched off for this company';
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
    insert into public.leads (company_id, name, business, phone, email, city, source, notes, owner_id, created_by, custom)
    values (v_company, trim(p_name), nullif(trim(p_business), ''), nullif(trim(p_phone), ''),
            nullif(lower(trim(p_email)), ''), nullif(trim(p_city), ''), nullif(trim(p_source), ''),
            nullif(trim(p_notes), ''), v_owner, auth.uid(), coalesce(p_custom, '{}'))
    returning id into v_id;
    perform private.log_lead(v_id, 'created', null, null, 'new');
  else
    update public.leads
    set name = trim(p_name), business = nullif(trim(p_business), ''), phone = nullif(trim(p_phone), ''),
        email = nullif(lower(trim(p_email)), ''), city = nullif(trim(p_city), ''),
        source = nullif(trim(p_source), ''), notes = nullif(trim(p_notes), ''),
        owner_id = v_owner, custom = coalesce(p_custom, custom), updated_at = now()
    where id = p_id;
    v_id := p_id;
    if v_owner is distinct from l.owner_id then
      perform private.log_lead(v_id, 'assigned',
        coalesce((select full_name from public.profiles where user_id = v_owner), 'Nobody'));
    end if;
  end if;
  return v_id;
end $$;

revoke execute on function public.save_lead(uuid, text, text, text, text, text, text, text, uuid, jsonb) from public, anon;
grant execute on function public.save_lead(uuid, text, text, text, text, text, text, text, uuid, jsonb) to authenticated;
