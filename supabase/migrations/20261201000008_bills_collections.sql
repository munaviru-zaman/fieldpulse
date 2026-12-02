-- Step 9: outstanding bills and collections.
-- Bills come from the company's accounts (CSV import by an admin). A rep records money collected
-- against a bill; an admin, or the rep's manager, approves or rejects it. Only an approved
-- collection lowers the bill's outstanding amount.
-- Who sees what:
--   bills       - anyone who can see the customer (admin, managers, the assigned rep, a rep with the shop on a plan)
--   collections - admin: all; manager: their own and their reps'; rep: their own
-- Bills and collections are written only through the functions below.

create table public.bills (
  id           uuid primary key default gen_random_uuid(),
  company_id   uuid not null references public.companies (id) on delete cascade,
  customer_id  uuid not null,
  bill_no      text not null check (char_length(trim(bill_no)) between 1 and 40),
  bill_date    date not null,
  due_date     date,
  amount       numeric(14, 2) not null check (amount > 0),
  outstanding  numeric(14, 2) not null check (outstanding >= 0),
  created_at   timestamptz not null default now(),
  updated_at   timestamptz not null default now(),
  check (outstanding <= amount),
  check (due_date is null or due_date >= bill_date),
  unique (company_id, bill_no),
  unique (id, company_id),
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete restrict
);
create index bills_customer_idx on public.bills (customer_id, bill_date);
create index bills_open_idx on public.bills (company_id, due_date) where outstanding > 0;

create table public.collections (
  id               uuid primary key default gen_random_uuid(),
  company_id       uuid not null references public.companies (id) on delete cascade,
  bill_id          uuid not null,
  customer_id      uuid not null,
  rep_id           uuid not null references public.profiles (user_id) on delete restrict,
  visit_id         uuid references public.visits (id) on delete set null,
  amount           numeric(14, 2) not null check (amount > 0),
  method           text not null check (method in ('Cash', 'Cheque', 'UPI', 'Bank transfer')),
  reference        text check (char_length(reference) <= 60),
  notes            text check (char_length(notes) <= 500),
  attachment_path  text check (char_length(attachment_path) <= 300),
  status           text not null default 'pending' check (status in ('pending', 'approved', 'rejected')),
  reviewed_by      uuid references public.profiles (user_id) on delete set null,
  reviewed_at      timestamptz,
  review_note      text check (char_length(review_note) <= 500),
  created_at       timestamptz not null default now(),
  check (method not in ('Cheque', 'UPI', 'Bank transfer') or nullif(trim(reference), '') is not null),
  check ((status = 'pending') = (reviewed_at is null)),
  foreign key (bill_id, company_id) references public.bills (id, company_id) on delete restrict,
  foreign key (customer_id, company_id) references public.customers (id, company_id) on delete restrict
);
create index collections_company_time_idx on public.collections (company_id, created_at desc);
create index collections_rep_time_idx on public.collections (rep_id, created_at desc);
create index collections_bill_idx on public.collections (bill_id);
create index collections_pending_idx on public.collections (company_id) where status = 'pending';

-- ---------------------------------------------------------------- grants + RLS
revoke all on public.bills       from anon, authenticated;
revoke all on public.collections from anon, authenticated;
grant select on public.bills, public.collections to authenticated;

alter table public.bills       enable row level security;
alter table public.collections enable row level security;

create policy bills_select on public.bills for select to authenticated
  using (company_id = private.my_company_id() and private.can_see_customer(customer_id));

create policy collections_select on public.collections for select to authenticated
  using (company_id = private.my_company_id() and (rep_id = auth.uid() or private.can_plan_for(rep_id)));

-- ---------------------------------------------------------------- import bills (admin)
-- p_rows: [{"customer": "Sharma Stores", "gstin": "...", "bill_no": "INV-1", "bill_date": "2026-11-01",
--           "due_date": "2026-11-30", "amount": 1200, "outstanding": 800}, ...]
-- The customer is matched on GSTIN when given, else on the exact name (ignoring case and spaces).
-- An existing bill_no is updated (the accounts file is the source of truth); a new one is added.
-- A row whose outstanding is 0 is skipped when new, and closes the bill when it exists.
create function public.import_bills(p_rows jsonb) returns jsonb
language plpgsql security definer set search_path = ''
as $$
declare
  v_company   uuid := private.my_company_id();
  r           jsonb;
  i           int := 0;
  added       int := 0;
  updated     int := 0;
  errors      jsonb := '[]'::jsonb;
  v_customer  uuid;
  v_matches   int;
  v_no        text;
  v_date      date;
  v_due       date;
  v_amount    numeric;
  v_out       numeric;
  v_existing  public.bills%rowtype;
begin
  if v_company is null or private.my_role() <> 'admin' then
    raise exception 'only admins can import bills';
  end if;
  if jsonb_typeof(p_rows) <> 'array' then
    raise exception 'rows must be a list';
  end if;
  if jsonb_array_length(p_rows) > 5000 then
    raise exception 'import at most 5000 rows at a time';
  end if;

  for r in select value from jsonb_array_elements(p_rows) loop
    i := i + 1;
    begin
      v_no := nullif(trim(r ->> 'bill_no'), '');
      if v_no is null then
        raise exception 'bill number is missing';
      end if;
      begin
        v_date := (r ->> 'bill_date')::date;
        v_due := nullif(trim(r ->> 'due_date'), '')::date;
        v_amount := round((r ->> 'amount')::numeric, 2);
        v_out := round(coalesce(nullif(trim(r ->> 'outstanding'), '')::numeric, v_amount), 2);
      exception when others then
        raise exception 'a date or amount is not valid';
      end;
      if v_date is null then
        raise exception 'bill date is missing';
      end if;
      if v_amount is null or v_amount <= 0 then
        raise exception 'amount must be more than 0';
      end if;
      if v_out < 0 or v_out > v_amount then
        raise exception 'outstanding must be between 0 and the bill amount';
      end if;

      v_customer := null;
      if nullif(trim(r ->> 'gstin'), '') is not null then
        select min(c.id::text)::uuid, count(*) into v_customer, v_matches from public.customers c
        where c.company_id = v_company and upper(c.gstin) = upper(trim(r ->> 'gstin'));
        if v_matches > 1 then
          raise exception 'more than one customer has GSTIN %', trim(r ->> 'gstin');
        end if;
      end if;
      if v_customer is null then
        select min(c.id::text)::uuid, count(*) into v_customer, v_matches from public.customers c
        where c.company_id = v_company
          and lower(regexp_replace(trim(c.name), '\s+', ' ', 'g'))
            = lower(regexp_replace(trim(coalesce(r ->> 'customer', '')), '\s+', ' ', 'g'));
        if v_matches > 1 then
          raise exception 'more than one customer is called "%"; add their GSTIN', trim(r ->> 'customer');
        end if;
      end if;
      if v_customer is null then
        raise exception 'no customer called "%"', coalesce(trim(r ->> 'customer'), '');
      end if;

      select * into v_existing from public.bills b where b.company_id = v_company and b.bill_no = v_no;
      if found then
        if v_existing.customer_id <> v_customer then
          raise exception 'bill % belongs to another customer', v_no;
        end if;
        update public.bills
        set bill_date = v_date, due_date = v_due, amount = v_amount, outstanding = v_out, updated_at = now()
        where id = v_existing.id;
        updated := updated + 1;
      elsif v_out > 0 then
        insert into public.bills (company_id, customer_id, bill_no, bill_date, due_date, amount, outstanding)
        values (v_company, v_customer, v_no, v_date, v_due, v_amount, v_out);
        added := added + 1;
      end if;
    exception when others then
      errors := errors || jsonb_build_object('row', i, 'error', sqlerrm);
    end;
  end loop;

  return jsonb_build_object('added', added, 'updated', updated, 'errors', errors);
end $$;

-- ---------------------------------------------------------------- record a collection (rep, manager, admin)
-- The amount can't be more than what is still due on the bill after other pending collections,
-- so two reps can't both collect the same money.
create function public.record_collection(
  p_bill uuid,
  p_amount numeric,
  p_method text,
  p_reference text default null,
  p_notes text default null,
  p_attachment_path text default null,
  p_visit uuid default null
) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v_company  uuid := private.my_company_id();
  b          public.bills%rowtype;
  v_pending  numeric;
  v_amount   numeric := round(p_amount, 2);
  v_id       uuid;
begin
  if v_company is null then
    raise exception 'not signed in';
  end if;
  -- Lock the bill so two collections on it are checked one after the other.
  select * into b from public.bills where id = p_bill and company_id = v_company for update;
  if not found or not private.can_see_customer(b.customer_id) then
    raise exception 'bill not found';
  end if;
  if v_amount is null or v_amount <= 0 then
    raise exception 'amount must be more than 0';
  end if;
  select coalesce(sum(amount), 0) into v_pending from public.collections where bill_id = p_bill and status = 'pending';
  if v_amount > b.outstanding - v_pending then
    raise exception 'only % is still due on this bill', greatest(b.outstanding - v_pending, 0);
  end if;
  if p_method not in ('Cash', 'Cheque', 'UPI', 'Bank transfer') then
    raise exception 'choose how the customer paid';
  end if;
  if p_method <> 'Cash' and nullif(trim(p_reference), '') is null then
    raise exception 'add the cheque number or payment reference';
  end if;
  if p_attachment_path is not null
     and p_attachment_path not like v_company::text || '/' || auth.uid()::text || '/%' then
    raise exception 'attachment must be in your own folder';
  end if;
  if p_visit is not null and not exists (
    select 1 from public.visits v
    where v.id = p_visit and v.rep_id = auth.uid() and v.customer_id = b.customer_id and v.company_id = v_company
  ) then
    raise exception 'that visit is not yours or is for another customer';
  end if;

  insert into public.collections
    (company_id, bill_id, customer_id, rep_id, visit_id, amount, method, reference, notes, attachment_path)
  values (v_company, p_bill, b.customer_id, auth.uid(), p_visit, v_amount, p_method,
          nullif(trim(p_reference), ''), nullif(trim(p_notes), ''), p_attachment_path)
  returning id into v_id;
  return v_id;
end $$;

-- ---------------------------------------------------------------- approve / reject
-- Admins review any collection; a manager reviews their reps' collections but not their own.
-- Approving lowers the bill's outstanding amount; rejecting needs a reason.
create function public.review_collection(p_collection uuid, p_approve boolean, p_note text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  c public.collections%rowtype;
  b public.bills%rowtype;
begin
  select * into c from public.collections where id = p_collection and company_id = private.my_company_id();
  if not found or not (c.rep_id = auth.uid() or private.can_plan_for(c.rep_id)) then
    raise exception 'collection not found';
  end if;
  if not (private.my_role() = 'admin' or (c.rep_id <> auth.uid() and private.can_plan_for(c.rep_id))) then
    raise exception 'only an admin or the rep''s manager can approve this';
  end if;
  if c.status <> 'pending' then
    raise exception 'this collection was already %', c.status;
  end if;

  if p_approve then
    select * into b from public.bills where id = c.bill_id for update;
    if b.outstanding < c.amount then
      raise exception 'the bill now has only % outstanding', b.outstanding;
    end if;
    update public.bills set outstanding = outstanding - c.amount, updated_at = now() where id = b.id;
  elsif nullif(trim(p_note), '') is null then
    raise exception 'give a reason for rejecting';
  end if;

  update public.collections
  set status = case when p_approve then 'approved' else 'rejected' end,
      reviewed_by = auth.uid(), reviewed_at = now(), review_note = nullif(trim(p_note), '')
  where id = p_collection;
end $$;

revoke execute on function public.import_bills(jsonb) from public, anon;
revoke execute on function public.record_collection(uuid, numeric, text, text, text, text, uuid) from public, anon;
revoke execute on function public.review_collection(uuid, boolean, text) from public, anon;
grant execute on function public.import_bills(jsonb) to authenticated;
grant execute on function public.record_collection(uuid, numeric, text, text, text, text, uuid) to authenticated;
grant execute on function public.review_collection(uuid, boolean, text) to authenticated;

-- ---------------------------------------------------------------- payment proof photos
-- Paths are <company_id>/<rep_id>/<file>, same rule as visit photos.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('collection-proofs', 'collection-proofs', false, 5242880, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create policy collection_proofs_insert on storage.objects for insert to authenticated
  with check (
    bucket_id = 'collection-proofs'
    and (storage.foldername(name))[1] = private.my_company_id()::text
    and (storage.foldername(name))[2] = auth.uid()::text
  );

create policy collection_proofs_select on storage.objects for select to authenticated
  using (bucket_id = 'collection-proofs' and private.can_see_visit_photo(name));
