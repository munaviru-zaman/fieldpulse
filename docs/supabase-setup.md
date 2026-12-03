# Connecting FieldPulse to a real Supabase project (pilot)

Do these once, in order. Nothing here goes into git except the public URL and publishable key.
Steps marked **(you)** need your account, a password, payment or a key; the rest can be done by the developer.

## 1. Create the project (you)
1. Sign up at supabase.com and create a project. Region: **Mumbai (ap-south-1)**, closest to Indian reps.
2. Save the database password in your password manager.
3. Plan: the free tier is fine for the pilot, but free projects **pause after 7 days without use**.
   Upgrade to Pro ($25/month) before the first paying customer.
4. Project Settings → API: copy the **Project URL** and the **publishable (anon) key**.
   Put both in `app/src/environments/environment.ts` and `environment.prod.ts`.
   Never copy the `service_role` / secret key into the app.

## 2. Create the tables (migrations)
With the CLI (recommended):
```
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```
Or, easiest from a phone: open `supabase/setup-all.sql` on GitHub (all migrations in one file, rebuilt with
`node supabase/build-setup.mjs`), copy it all, paste it into SQL Editor → New query, and press **Run** once.
Do **not** run `supabase/tests/auth-stub.sql`; it is for local tests only.

What the migrations create: companies and people, customers and contacts, products, visit plans, visits
(with the `visit-photos` bucket), orders, bills and collections (with the `collection-proofs` bucket), leads,
settings, reports, and the security-audit fixes.

## 3. Check security on the live project
- Database → Advisors → **Security Advisor**: should show no errors. Note any warnings in `docs/security-audit.md`.
- `npx supabase db lint` should report nothing.
- Storage: both buckets must say **private**.

## 4. Deploy the server functions
```
npx supabase functions deploy invite-user
npx supabase secrets set SITE_URL=https://<your-app-domain>
```
(`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are given to functions automatically.)
The agent functions (steps 14–17) have their own section in `docs/agents-setup.md`.

## 5. Auth settings (Authentication → URL Configuration)
- Site URL: the app's address (e.g. `https://fieldpulse.pages.dev`).
- Redirect URLs: `https://<your-app-domain>/set-password`, and for testing `http://localhost:4200/set-password`.
- Authentication → Providers → Email: keep **Confirm email** on.
- Authentication → Policies: turn on **leaked password protection** (needs Pro) and a minimum length of 8.

## 6. Emails through Resend (you: account + API key)
Supabase's built-in email sends only a few emails an hour. Use Resend (free: 3,000/month, 100/day):
- Create a Resend account, verify your sending domain, create an API key.
- Authentication → Emails → SMTP settings: host `smtp.resend.com`, port `465`, user `resend`,
  password = the Resend API key, sender e.g. `FieldPulse <no-reply@yourdomain.com>`.

## 7. Web app on Cloudflare Pages (you: account)
- Connect the GitHub repo, build command `cd app && npm ci && npm run build`, output folder `app/www`.
- Add a `_redirects` rule so deep links work: `/* /index.html 200` (already in `app/src/_redirects`).

## 8. First run for the pilot
1. Sign up in the app with the distributor's company name: that account becomes the admin.
2. Settings: switch off what they don't use; set visit outcomes and payment methods.
3. Import customers, products and outstanding bills (CSV templates are on each import page).
4. Invite 2–3 managers and reps from Team.
5. Plan tomorrow's visits for each rep.
6. Install the Android app on the reps' phones (see `docs/android-build.md`).
