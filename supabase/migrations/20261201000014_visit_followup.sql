-- Step 15: visit follow-up agent.
-- When a rep checks out, the database drafts (1) a short visit summary for the manager and
-- (2) a WhatsApp message to the shop, from facts only: outcome, notes, the order and payment taken in
-- that visit, and what is still due. Nothing is sent. The rep edits the message and sends it from their
-- own WhatsApp ("sent"), or skips it ("rejected"). With AI wording switched on, a server function may
-- rewrite the two texts (set_ai_draft), but the facts and the approval step stay the same.

-- Indian grouping without decimals for whole rupees: 125000 -> "₹1,25,000"; 99.5 -> "₹99.50".
create function private.rupees(p numeric) returns text
language sql immutable set search_path = ''
as $$
  select '₹' || replace(to_char(round(p, 2), 'FM99,99,99,99,990.00'), '.00', '')
$$;

create function private.make_visit_followup(p_visit uuid) returns uuid
language plpgsql security definer set search_path = ''
as $$
declare
  v        public.visits%rowtype;
  c        public.customers%rowtype;
  co       public.companies%rowtype;
  rep      text;
  contact  text;
  o        record;
  col      record;
  due      numeric;
  mins     int;
  summary  text;
  msg      text;
  run_id   uuid;
  sid      uuid;
begin
  select * into v from public.visits where id = p_visit;
  if not found or v.check_out_at is null then
    return null;
  end if;
  if not (private.agent_setting(v.company_id, 'visit_followup') ->> 'enabled')::boolean then
    return null;
  end if;
  if exists (select 1 from public.agent_suggestions where visit_id = p_visit and kind = 'visit_followup') then
    return null;
  end if;

  select * into c from public.customers where id = v.customer_id;
  select * into co from public.companies where id = v.company_id;
  select coalesce(nullif(split_part(trim(full_name), ' ', 1), ''), 'your sales rep') into rep
  from public.profiles where user_id = v.rep_id;
  select k.name into contact from public.contacts k where k.customer_id = c.id order by k.created_at limit 1;

  select o2.order_no, o2.total, (select count(*) from public.order_items i where i.order_id = o2.id) as lines
    into o
  from public.orders o2 where o2.visit_id = p_visit and o2.status <> 'cancelled'
  order by o2.created_at desc limit 1;

  select sum(amount) as amount, string_agg(distinct method, ' + ') as method,
         bool_or(status = 'pending') as pending
    into col
  from public.collections where visit_id = p_visit and status <> 'rejected';

  select coalesce(sum(outstanding), 0) into due from public.bills where customer_id = c.id and outstanding > 0;
  due := greatest(due - coalesce((select sum(amount) from public.collections
                                  where customer_id = c.id and status = 'pending'), 0), 0);
  mins := greatest(1, round(extract(epoch from (v.check_out_at - v.check_in_at)) / 60));

  -- Summary for the manager: facts in one paragraph.
  summary := format('Visited %s for %s min. Outcome: %s.', c.name, mins, coalesce(v.outcome, 'not given'));
  if o.order_no is not null then
    summary := summary || format(' Order #%s for %s (%s %s).', o.order_no, private.rupees(o.total), o.lines,
                                 case when o.lines = 1 then 'item' else 'items' end);
  end if;
  if col.amount is not null then
    summary := summary || format(' Collected %s by %s%s.', private.rupees(col.amount), col.method,
                                 case when col.pending then ', waiting for approval' else '' end);
  end if;
  if due > 0 then
    summary := summary || format(' Still due: %s.', private.rupees(due));
  end if;
  if nullif(trim(v.notes), '') is not null then
    summary := summary || ' Notes: ' || trim(v.notes);
  end if;

  -- WhatsApp draft for the shop: polite, short, only what the shop already knows from the visit.
  msg := format('Hello %s, thank you for your time today.', coalesce(contact || ' ji', c.name));
  if o.order_no is not null then
    msg := msg || format(' We have noted your order #%s for %s and will arrange delivery.', o.order_no, private.rupees(o.total));
  end if;
  if col.amount is not null then
    msg := msg || format(' Received %s by %s, thank you.', private.rupees(col.amount), col.method);
  end if;
  if due > 0 then
    msg := msg || format(' Balance due on your account: %s.', private.rupees(due));
  end if;
  if o.order_no is null and col.amount is null and v.outcome = 'Follow-up needed' then
    msg := msg || ' I will get back to you with the details we discussed.';
  end if;
  msg := msg || format(E'\n– %s, %s', rep, co.name);

  insert into public.agent_runs (company_id, agent, trigger, started_by, items, summary, finished_at)
  values (v.company_id, 'visit_followup', 'event', v.rep_id, 1, 'Drafted follow-up for ' || c.name, now())
  returning id into run_id;

  insert into public.agent_suggestions (company_id, agent, kind, rep_id, visit_id, customer_id, payload, run_id)
  values (v.company_id, 'visit_followup', 'visit_followup', v.rep_id, p_visit, c.id,
          jsonb_build_object(
            'summary', summary,
            'message', msg,
            'customer_name', c.name,
            'contact_name', contact,
            'phone', c.phone,
            'outcome', v.outcome,
            'order_no', o.order_no,
            'order_total', o.total,
            'collected', col.amount,
            'due', due),
          run_id)
  returning id into sid;
  perform private.audit(v.company_id, 'followup_drafted', 'visit', p_visit, jsonb_build_object('suggestion', sid), true);
  return sid;
end $$;

-- Draft on check-out. A failure here must never stop the rep from checking out.
create function private.on_visit_checked_out() returns trigger
language plpgsql security definer set search_path = ''
as $$
begin
  begin
    perform private.make_visit_followup(new.id);
  exception when others then
    insert into public.agent_runs (company_id, agent, trigger, started_by, status, summary, finished_at)
    values (new.company_id, 'visit_followup', 'event', new.rep_id, 'error', left(sqlerrm, 500), now());
  end;
  return new;
end $$;

create trigger visits_followup after update of check_out_at on public.visits
  for each row when (old.check_out_at is null and new.check_out_at is not null)
  execute function private.on_visit_checked_out();

-- ---------------------------------------------------------------- deciding a follow-up (the rep)
-- 'sent'     - the rep sent the (possibly edited) message from their WhatsApp
-- 'rejected' - the rep chose not to send anything
-- The summary stays for the manager either way.
create function public.decide_followup(p_suggestion uuid, p_decision text, p_message text default null)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.agent_suggestions%rowtype;
begin
  select * into s from public.agent_suggestions
  where id = p_suggestion and kind = 'visit_followup' and company_id = private.my_company_id()
  for update;
  if not found or s.rep_id <> auth.uid() then
    raise exception 'follow-up not found';
  end if;
  if s.status <> 'pending' then
    raise exception 'this follow-up was already %', s.status;
  end if;
  if p_decision not in ('sent', 'rejected') then
    raise exception 'choose send or skip';
  end if;
  if p_decision = 'sent' and (nullif(trim(p_message), '') is null or char_length(p_message) > 1500) then
    raise exception 'the message must be 1 to 1500 characters';
  end if;

  update public.agent_suggestions
  set status = p_decision, decided_by = auth.uid(), decided_at = now(),
      payload = case when p_decision = 'sent'
                     then payload || jsonb_build_object('sent_message', trim(p_message),
                                                        'edited', trim(p_message) <> payload ->> 'message')
                     else payload end
  where id = p_suggestion;
  perform private.audit(s.company_id, 'followup_' || p_decision, 'suggestion', p_suggestion,
                        jsonb_build_object('visit', s.visit_id));
end $$;

-- ---------------------------------------------------------------- AI wording (server function only)
-- Called by the ai-wording Edge Function with the service role. It may only replace the two texts of a
-- pending follow-up, and records tokens and cost against the company's monthly limit.
create function public.set_ai_draft(p_suggestion uuid, p_summary text, p_message text,
                                    p_input_tokens int, p_output_tokens int, p_cost_inr numeric)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  s public.agent_suggestions%rowtype;
begin
  select * into s from public.agent_suggestions where id = p_suggestion for update;
  if not found or s.status <> 'pending' or s.kind <> 'visit_followup' then
    raise exception 'follow-up not found or already decided';
  end if;
  -- Both texts empty: the AI's draft was thrown away (e.g. it invented an amount). Record the cost only.
  if p_summary is null and p_message is null then
    insert into public.agent_runs (company_id, agent, trigger, started_by, status, items, input_tokens, output_tokens,
                                   cost_inr, summary, finished_at)
    values (s.company_id, 'ai_wording', 'event', s.rep_id, 'skipped', 0, greatest(p_input_tokens, 0),
            greatest(p_output_tokens, 0), greatest(round(p_cost_inr, 2), 0), 'AI draft discarded; template kept', now());
    return;
  end if;
  if nullif(trim(p_summary), '') is null or nullif(trim(p_message), '') is null
     or char_length(p_summary) > 1500 or char_length(p_message) > 1500 then
    raise exception 'AI draft is empty or too long';
  end if;
  insert into public.agent_runs (company_id, agent, trigger, started_by, items, input_tokens, output_tokens,
                                 cost_inr, summary, finished_at)
  values (s.company_id, 'ai_wording', 'event', s.rep_id, 1, greatest(p_input_tokens, 0), greatest(p_output_tokens, 0),
          greatest(round(p_cost_inr, 2), 0), 'Reworded follow-up', now());
  update public.agent_suggestions
  set payload = payload || jsonb_build_object('summary', trim(p_summary), 'message', trim(p_message),
                                              'template_summary', payload ->> 'summary',
                                              'template_message', payload ->> 'message'),
      ai_written = true
  where id = p_suggestion;
  perform private.audit(s.company_id, 'followup_ai_reworded', 'suggestion', p_suggestion, '{}', true);
end $$;

-- What the ai-wording function may send to the AI: the facts of one follow-up, only when the company
-- has AI wording on, is under its monthly limit, and the caller is the rep it belongs to.
create function public.ai_followup_input(p_suggestion uuid) returns jsonb
language plpgsql stable security definer set search_path = ''
as $$
declare
  s    public.agent_suggestions%rowtype;
  cfg  jsonb;
begin
  select * into s from public.agent_suggestions
  where id = p_suggestion and kind = 'visit_followup' and company_id = private.my_company_id();
  if not found or s.rep_id <> auth.uid() then
    raise exception 'follow-up not found';
  end if;
  if s.status <> 'pending' or s.ai_written then
    return jsonb_build_object('allowed', false, 'reason', 'already done');
  end if;
  cfg := private.agent_setting(s.company_id, 'ai_wording');
  if not (cfg ->> 'enabled')::boolean then
    return jsonb_build_object('allowed', false, 'reason', 'AI wording is off');
  end if;
  if private.ai_spend_this_month(s.company_id) >= (cfg #>> '{options,monthly_cap_inr}')::numeric then
    return jsonb_build_object('allowed', false, 'reason', 'monthly AI limit reached');
  end if;
  return jsonb_build_object(
    'allowed', true,
    'company', (select name from public.companies where id = s.company_id),
    'rep', (select full_name from public.profiles where user_id = s.rep_id),
    'facts', s.payload - 'phone');
end $$;

revoke execute on function public.decide_followup(uuid, text, text) from public, anon;
revoke execute on function public.set_ai_draft(uuid, text, text, int, int, numeric) from public, anon, authenticated;
revoke execute on function public.ai_followup_input(uuid) from public, anon;
grant execute on function public.decide_followup(uuid, text, text) to authenticated;
grant execute on function public.ai_followup_input(uuid) to authenticated;
grant execute on function public.set_ai_draft(uuid, text, text, int, int, numeric) to service_role;

-- Private helpers are for the database's own functions only (see the security audit, step 13).
revoke execute on all functions in schema private from public, anon;
