# FieldPulse security audit (step 13)

Date: 2026-12-02. Scope: database (migrations 1–12), RLS, functions, storage, the `invite-user` Edge
Function and the Angular app. Method: read every migration and the app's data access, then turn each rule
into an automated test (`supabase/tests/audit.test.mjs`) so it keeps holding for future tables.

## Checks that now run with every test run

| Rule | How it is checked |
|---|---|
| RLS on every table | catalog query: no table in `public` without row security |
| Every business table has `company_id` | catalog query (only `companies`, the tenant itself, is exempt) |
| Two-company isolation, every table | company A gets a row in **every** table through the app's own functions; company B's admin, manager and rep must read 0 rows and change/delete 0 rows. A new table fails this test until it is seeded. |
| No anonymous access | no table grants and no executable functions for `anon` |
| Direct writes only where intended | write grants must equal an allowlist (customers, contacts, products, visit plans/items, profiles update); everything else goes through checked functions |
| Security-definer functions are safe | every one pins `search_path` |
| Private helpers | only the 9 helpers used by RLS policies and reports are executable, and only by signed-in users |

Feature rules (who approves collections, order status flow, stage rules, settings, report scoping)
are covered by each step's own test file: 87 database tests in total.

## Findings and fixes

| # | Finding | Severity | Fix |
|---|---|---|---|
| 1 | A non-admin could change their own email, invite and joined dates through the profiles table | Medium (email is what managers see and invites match on) | Trigger: only admins change email/invite details; joined date only goes from empty to set |
| 2 | Manager chain could loop (A manages B manages A), letting two managers see each other's teams | Low | Trigger refuses loops |
| 3 | Functions in the private schema were executable by PUBLIC (Postgres default) | Low (schema not exposed by the API) | Revoked; explicit allowlist of 9 helpers for signed-in users; default privileges changed for future functions |
| 4 | Admins could write any `companies` column (settings JSON without checks) | Medium | Fixed in step 11: only the name; settings through `save_company_settings` |

## Reviewed, no change needed

- **App**: no service_role key or other secret; only the public URL and publishable key in environment files. `.env*`, keystores and APKs are git-ignored.
- **invite-user function**: checks the caller from their own token, re-checks admin and company inside the database, deletes the login if the profile step fails. CORS is `*`, which is acceptable because it uses bearer tokens, not cookies.
- **Storage**: photos and payment proofs live under `<company>/<user>/`; upload only into your own folder, reading follows visit/collection visibility.
- **Location**: captured only at check-in/out, never continuously.

## Still to verify on the real project (needs the live Supabase project)

- Run `supabase db lint` and Supabase's Security Advisor after `db push`.
- Confirm Auth settings: email confirmation on, redirect URLs limited to the app's domains, leaked-password protection on.
- Repeat the two-company check by hand with two real sign-ups.
