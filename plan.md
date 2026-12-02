# FieldPulse â€” Plan (v1)

> Status: **v1 + agent layer built.** Steps 0-12 and 14-17 done and proven with the fake backend (DB 104, unit 79, browser 47 tests). Step 13 audit done; deploy and APK wait on the owner's accounts/tools (docs/supabase-setup.md, docs/android-build.md, docs/agents-setup.md). Not yet run against a live Supabase project or a real phone. Add notes inline (e.g. `> NOTE: ...`).

## 1. What FieldPulse is

A sellable, multi-company (multi-tenant) field-sales CRM for SMB distributors and manufacturers
(FMCG, pharma, hardware, building materials). Managers plan visits, field reps go to customers,
take orders and collect payments from their phone, and admins approve and monitor everything.
It is based on the "Tenax" workflow diagram, renamed and trimmed into a focused, sellable v1.

**Users (roles)**

| Role | Uses | Can do |
|---|---|---|
| Admin | Web | Company setup, users, settings, approve collections, update order status, all data |
| Manager | Web + mobile | Plan daily visits/routes for their team, view team visits/orders/collections, approve collections for their team |
| Field rep | Mobile | See today's plan, check in at customers (GPS), log visits, place orders, record collections |

## 2. Diagram â†’ v1 scope

| Diagram module | v1 | Later (v2+) |
|---|---|---|
| Login + role-based dashboard | âœ… Email/password login, dashboard per role | SSO (Google/Microsoft) |
| Accounts & Contacts | âœ… Customers + contact persons (POC), call/WhatsApp/email **links** (tel:, wa.me, mailto:) | WhatsApp Business API, call logging, IVR |
| Leads & Opportunities | âœ… Light: manual lead entry, status, notes, convert to customer | Meta/LinkedIn lead ads, WhatsApp bot, IVR capture, Lead 360 timeline, deals pipeline |
| Activity plan & field ops | âœ… Daily plan per rep, ordered customer list (route), GPS check-in/out, visit notes + photo, visit status | Map route optimisation, live location tracking |
| Sales team | âœ… Employee profile (photo, phone, email, status) | Continuous live location tracking (battery + privacy + legal review needed) |
| Order management | âœ… Products, place order with quantities, order status flow | SAP / Tally / Metlone sync |
| Collection management | âœ… Outstanding bills, record collection (amount, method, optional attachment), approve/reject with reason | Payment links (Razorpay), auto receipts |
| Reports | âœ… Fixed reports: visits, orders, collections by rep/date + CSV export | Custom report builder (pick fields) |
| Integrations | âœ… CSV/Excel import for customers, products, outstanding bills | Tally first, then SAP/Metlone |
| Extras added from the diagram (option A) | âœ… Navigate to customer (Google Maps link), Lead 360 timeline, deal/opportunity step, rep's daily route from check-in points | â€” |

**Why this scope:** Indian field-sales tools (Lystloc, Erino, 1Channel's comparison) centre on the same loop:
beat/visit planning â†’ GPS check-in â†’ order booking â†’ collections. That loop is what a distributor pays for.
Integrations and ad-lead capture are expensive, so they wait until a paying customer asks for one.

## 3. "Customisable" in v1 (settings-level)

Each company can:
- Turn modules on/off (Leads, Orders, Collections).
- Add custom fields to Customers, Leads and Visits (text, number, date, dropdown). Stored as JSON per record.
- Edit their own lists: lead statuses, visit outcomes, payment methods, customer categories.
- Choose whether collections need approval, and whether a photo is required on check-in.
- Set currency, tax label (e.g. GST) and timezone.

Not in v1: drag-and-drop workflow builder. The data model keeps statuses and rules in tables, not hard-coded,
so a builder can be added later without a rewrite.

### Automation in v1 (fixed rules, no AI)

- Email invites: new staff get a login link (Resend).
- Offline sync: check-ins, visits, orders and collections save on the phone and send when signal returns (see open question 1).
- Dues auto-update: a bill's outstanding amount drops when its collection is approved.
- Instant alerts: in-app notifications for approvals needed and status changes.
- Excel/CSV import: customers, products and outstanding bills in bulk.
- Plan carry-over: visits not done today move to the rep's next plan.

## 4. Stack (each choice in one plain line)

| Part | Choice | Why | Cost to start |
|---|---|---|---|
| Web app | Angular (latest stable), standalone components, signals | You know it | Free |
| Mobile app | Same Angular code wrapped with **Ionic + Capacitor** (Android first) | One codebase; Capacitor gives GPS + camera | Free (Play Store $25 one-time) |
| Database + login + files | **Supabase** (Postgres, Auth, Storage, RLS) | Relational data fits a CRM; RLS isolates each company's data | Free tier â†’ Pro $25/mo when selling |
| Web hosting | **Cloudflare Pages** | Free and allows commercial use | Free |
| Email (invites, alerts) | **Resend** | Simple API | Free 3,000/mo (100/day) |
| Large files (later) | Cloudflare R2 | 10 GB free, free downloads | Free |
| Server code (later) | Supabase Edge Functions or Cloudflare Workers | Integrations, webhooks | Free tiers |
| AI (later) | Paid API called from the server only | Free Gemini tier may use your prompts; not OK for customer data | Pay per use |

Compared and not chosen for v1: Neon (DB only, so more to build), Cloudflare D1 (daily write cap fails hard),
Oracle Always Free (you manage servers yourself, allowance cut in 2026).

**Free-tier traps to remember:** Supabase free projects pause after 7 idle days, so upgrade to Pro before the
first paying customer. Resend caps at 100 emails/day.

## 5. Data model (first draft)

Every business table has `company_id`, and RLS restricts rows to the user's company (plus role rules).

- `companies` (name, currency, tax_label, timezone, settings JSON)
- `profiles` (user_id â†’ auth.users, company_id, role, name, phone, photo_url, manager_id, active)
- `customers` (name, category, address, lat, lng, phone, email, custom JSON)
- `contacts` (customer_id, name, phone, email, designation)
- `leads` (name, phone, source, status, owner_id, notes, custom JSON, converted_customer_id)
- `products` (sku, name, unit, price, tax_rate, active)
- `visit_plans` (rep_id, date, created_by) â†’ `visit_plan_items` (customer_id, sequence)
- `visits` (plan_item_id?, rep_id, customer_id, check_in_at/lat/lng, check_out_at, outcome, notes, photo_url, custom JSON)
- `orders` (customer_id, rep_id, visit_id?, status, total) â†’ `order_items` (product_id, qty, price)
- `bills` (customer_id, bill_no, date, amount, outstanding) â€” imported via CSV
- `collections` (bill_id, rep_id, amount, method, attachment_url, status, reviewed_by, review_note)
- `lookup_values` (company_id, list_name, value, sort): editable statuses/outcomes/methods
- `custom_field_defs` (company_id, entity, key, label, type, options)
- `audit_log` (who, what, when): who approved/rejected/changed status

## 6. Security rules (from the reference, Section 3)

- RLS on **every** table in the same step it is created; policy = same `company_id` + role check.
- Test every table: user from company A must not read company B's rows (automated test).
- Field reps see only their own visits/orders/collections; managers see their team; admins see the whole company.
- No service_role key in the Angular app. Secrets only in `.env` (git-ignored) and the host's env settings.
- Approvals (collections, order status) enforced in DB policies/functions, not by hiding buttons.
- Location is captured only at check-in/out (not continuous tracking) and shown to reps in the app.

## 7. Build steps (one step per session; show proof; commit)

0. **Setup**: create the Angular + Ionic/Capacitor project, git repo, CLAUDE.md, `.gitignore` with `.env`. Proof: app runs in browser.
1. **Supabase project + schema for companies/profiles + RLS** + sign-up that creates a company and its admin. Proof: two test companies can't see each other.
2. **Login + role-based shell**: routes, guards, dashboard placeholder per role. Proof: screenshots as each role.
3. **Users & team**: admin invites managers/reps (Resend email), assigns manager. Proof: invite â†’ login works.
4. **Customers & contacts** + CSV import. Proof: import 50 sample customers; RLS test.
5. **Products** + CSV import.
6. **Visit plans**: manager builds a rep's daily plan (ordered customers). Rep sees "Today".
7. **Visits**: GPS check-in/out, notes, outcome, photo (Capacitor Geolocation + Camera), navigate-to-customer link, rep's daily route from check-in points. Proof: Android emulator/phone screenshot.
8. **Orders**: rep places order from a visit; admin/manager updates status.
9. **Bills + collections**: CSV import of outstanding bills; rep records collection; approve/reject flow.
10. **Leads**: add, status, deal/opportunity step (value, stage), Lead 360 timeline, convert to customer.
11. **Settings/customisation**: modules on/off, lookup lists, custom fields.
12. **Reports + dashboards**: visits/orders/collections by rep and date, CSV export.
13. **Security audit + two-company test** (reference Section 3 prompt), then deploy web to Cloudflare Pages and build the Android APK.
    > NOTE (2026-12-02): audit done, see docs/security-audit.md (every-table sweep test, 3 fixes). Android project generated
    > (app id `com.fieldpulse.app`, a default that can still change before the Play Store). APK build waits on JDK 21 +
    > Android platform 37 downloads. Deploy waits on Supabase, Cloudflare and Resend accounts (owner's).
14. **Agent foundation**: `agent_settings`, `agent_runs`, `agent_suggestions`, `audit_log` (RLS + two-company test);
    per-company on/off and monthly cost cap in Settings; an AI gateway Edge Function that holds the AI key server-side.
15. **Visit follow-up agent**: when a rep checks out, draft a visit summary and a WhatsApp message to the shop
    (from outcome, notes, the order and payment taken in that visit, dues). The rep edits and sends it from their own
    WhatsApp; the manager sees the summary in visit history.
16. **Nightly beat planner**: each evening, propose tomorrow's visit list per rep (overdue bills, follow-ups, reorder due,
    not visited for a while), in route order, with a reason per shop. The manager approves, edits or rejects; only an
    approved list becomes the rep's plan.
17. **Agent inbox + controls**: one place for managers to approve plans, see follow-ups and agent runs; admin sees the
    audit log and cost per month.

### Defaults taken for steps 14-17 (2026-12-02, change any time)
- **Nothing reaches a customer without a person.** Agents only write *suggestions*. A WhatsApp draft is sent by the
  rep tapping "Send on WhatsApp" (it opens their own WhatsApp with the text filled in); FieldPulse never sends it.
- **Works without AI first.** Every agent has a rules/template version that runs inside the database (testable, free).
  AI only rewrites drafts into natural language when the company switches "AI wording" on and an AI key is set.
- **AI provider: Anthropic Claude API** (paid, API data not used for training), called only from a Supabase Edge
  Function; the key lives in Supabase secrets. Needs the owner's API key, still to be provided.
- **Beat planner is rules-based** (no AI): scores shops, caps stops per rep (default 8), orders them by nearest
  distance. Runs nightly at 19:00 India time via pg_cron, and on demand from the inbox.
- **Cost cap** default ₹500/month per company for AI wording; when reached, agents fall back to templates.

## 8. v2: AI agents (after v1 is live and collecting data)

**Idea:** in v1 every step is manual. In v2, agents do the routine work and people only approve or handle exceptions.

- v1: manager plans â†’ rep visits â†’ rep types notes â†’ rep enters order â†’ rep chases payment â†’ admin checks everything.
- v2: agent plans â†’ manager approves (one tap) â†’ rep gets a briefing â†’ rep speaks notes â†’ agent suggests order â†’
  agent sends reminders and matches payments â†’ admin sees only exceptions.

### Agents by module

| Module | Agent | What it does | Human control |
|---|---|---|---|
| Activity plan | Beat planner | Nightly: builds tomorrow's visit list per rep (reorder due, overdue bills, not visited in N days), in route order | Manager approves/edits |
| Visits | Pre-visit brief | On check-in: last order, outstanding amount, open issues, what to push today | Read-only |
| Visits | Voice visit notes | Rep speaks (Hindi/Malayalam/English); agent fills outcome, competitor info, next action | Rep confirms |
| Orders | Suggested order | Predicts order from purchase history and seasonality | Rep edits quantities |
| Orders | WhatsApp order intake | Shop sends a message or photo of a handwritten list â†’ draft order | Rep/admin confirms |
| Collections | Collections agent | Ranks overdue bills, sends scheduled polite reminders, reads UPI screenshots/receipts and matches them to bills | Admin approves mismatches only |
| Manager/admin | Anomaly checks | Flags check-in far from the shop, duplicate collections, unusual discounts | Manager decides |
| Manager/admin | Daily digest | Morning "3 things need you today" | Read-only |
| Reports | Ask your data | Plain-language questions â†’ read-only queries scoped to the company (RLS) | Read-only |
| Leads | Lead qualifier | Takes ad/website/WhatsApp leads, removes duplicates, scores, assigns nearest rep, drafts first reply | Rep sends |
| Integrations | Tally sync | Nightly import + list of anything that doesn't match | Admin fixes |

### Build order (most value for the least work first)

1. Pre-visit brief + suggested order (uses v1 data only).
2. Voice visit notes.
3. Collections reminders + payment matching.
4. Beat planner.
5. Daily digest + anomaly checks.
6. WhatsApp order intake (needs WhatsApp Business API).
7. Ask your data.
8. Lead qualifier.
9. Tally sync.

### Agent rules

- **One agent, one narrow job.** Start each agent as a plain checklist, run it by hand on real data 5 times, then schedule it.
- **Agents draft, people approve.** No agent sends money, approves collections or messages customers unless that company opts in.
- **Server-side only** (scheduled Supabase Edge Functions or Cloudflare Workers) through a paid AI API with no training on prompts. No AI keys in the app.
- **Per company:** each agent can be switched on/off, and each has a monthly cost cap.
- **Audit everything:** each run and each action goes in the audit log.
- **Same security as users:** an agent acts within one company's data only, through the same RLS rules.

### Extra data model for v2

- `agent_settings` (company_id, agent, enabled, schedule, cost_cap, options JSON)
- `agent_runs` (company_id, agent, started_at, status, tokens, cost, summary)
- `agent_suggestions` (company_id, agent, entity, entity_id, payload JSON, status: pending/approved/rejected, decided_by)

### Business model

Agents become a paid tier: **Basic** (v1 CRM) and **AI** (Basic + agents). This gives a pricing ladder from day one.

## 9. Decisions made (2026-11-29)

- Name: **FieldPulse** (replaces Tenax).
- Goal: real product to sell.
- Platforms: Angular web + Ionic/Capacitor mobile.
- Backend: Supabase + Cloudflare Pages + Resend.
- Customisation: settings-level in v1; builder-ready data model.
- Roles: Admin, Manager, Field rep.
- Folder: `D:\projects\fieldpulse`.
- v2 adds AI agents (section 8); agents draft, people approve; sold as a paid AI tier.

## 9b. Decisions made (2026-12-01)

- Direction: field-sales CRM first, built on a flexible core (custom fields, editable lists); other industry templates later.
- Scope: option A = v1 above + 4 diagram extras (navigate, Lead 360 timeline, deal step, daily route).
- Market: small distributors (5â€“50 reps), fast setup, low price; collections and WhatsApp are the edge.
- Defaults taken for open questions 1, 2, 4, 5: save-and-sync offline, India first (INR, GST, Asia/Kolkata),
  Ionic UI on web + mobile, Android only in v1. Questions 3 (pricing) and 6 (legal) stay open.

## 10. Open questions (answer before or during the steps above)

1. **Offline**: reps often lose signal. v1 plan = online-first; if offline, the check-in/order is saved on the phone and sent when back online. OK, or is full offline needed?
2. **Target market**: India first (INR, GST, Tally later)? This affects defaults and payment provider (Razorpay vs Stripe).
3. **Pricing model**: per user per month? Free trial length? (Needed before billing is built, which is not v1.)
4. **UI kit**: Ionic components for everything (one look on web + mobile), or Angular Material on web and Ionic on mobile? Recommendation: Ionic for both.
5. **iOS**: Android only in v1? (iOS needs a Mac or cloud build and a $99/year Apple account.)
6. **Legal**: privacy policy + terms before the first customer, and a check of location-data consent for India's DPDP Act.
