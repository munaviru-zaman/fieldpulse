# Assistants (agent layer): setup on the live project

Steps 14–17 add three assistants. Two work with no AI and no extra cost; one is optional AI.

| Assistant | What it does | Needs | Default |
|---|---|---|---|
| Visit follow-up | On check-out, drafts a manager summary and a WhatsApp message to the shop from the visit's facts. The rep edits it and sends it from their own WhatsApp, or skips it. | nothing (runs in the database) | on |
| Visit planner | Every evening suggests tomorrow's shops per rep (overdue bills, follow-ups, reorder due, not visited lately), in route order, with reasons. A manager approves, edits or rejects. | the nightly schedule below | on |
| AI wording | Rewrites follow-up drafts in natural language with Claude. Amounts, order numbers and names must stay exactly the same, or the AI draft is thrown away. | an Anthropic API key (owner) | **off** |

Rules that always hold: nothing is sent to a shop by FieldPulse; no plan changes without a manager; every run
and decision is in the audit log (Assistant → Activity, admins).

## 1. Nightly visit planner (pg_cron)
Database → Extensions: enable **pg_cron**. Then in the SQL Editor:
```sql
-- 13:30 UTC = 19:00 India time, every day.
select cron.schedule('fieldpulse-beat-planner', '30 13 * * *', $$ select public.run_nightly_beat_planner(); $$);
```
Check it ran: `select * from cron.job_run_details order by start_time desc limit 5;`
Managers can also press **Suggest plans for tomorrow** in Assistant → Plans at any time.

## 2. AI wording (optional; owner provides the key)
1. Create an API key at console.anthropic.com (paid account; API data is not used for training).
   Set a monthly spend limit in the Anthropic console as a second safety net.
2. Store it as a function secret (never in the app):
   ```
   npx supabase secrets set ANTHROPIC_API_KEY=<key>
   npx supabase secrets set USD_INR=88
   npx supabase functions deploy ai-wording
   ```
3. Admin → Assistant → Setup → switch on **AI wording** and set the monthly limit (default ₹500).
   When the limit is reached, drafts stay template-only until the next month.

Model and cost: Claude Opus 5.5 at low effort, with Anthropic's server-side refusal fallback on.
A follow-up is roughly 1,000 input + 300 output tokens ≈ $0.01 ≈ ₹0.9, so ₹500 covers about 550 visits a month.
What is sent: the visit's facts (shop and contact name, outcome, order number and total, amount collected, amount due,
the rep's notes, company and rep name). The shop's phone number is never sent.

## 3. Turning assistants off
Admin → Assistant → Setup. Switching one off stops new drafts or plans at once; existing ones stay readable.
