# Connecting FieldPulse to a real Supabase project

Do these once. Nothing here goes into git except the public URL and publishable key.

## 1. Create the project
1. Sign up at supabase.com and create a project (region: **Mumbai / ap-south-1**).
2. Save the database password in your password manager.
3. Project Settings → API: copy the **Project URL** and the **publishable (anon) key**.
   Put both in `app/src/environments/environment.ts` and `environment.prod.ts`.
   Never copy the `service_role` key into the app.

## 2. Create the tables (migrations)
Either paste each file from `supabase/migrations/` (in name order) into the SQL Editor and run it,
or with the CLI:
```
npx supabase login
npx supabase link --project-ref <your-project-ref>
npx supabase db push
```
Do **not** run `supabase/tests/auth-stub.sql`; it is for local tests only.

## 3. Deploy the invite function
```
npx supabase functions deploy invite-user
npx supabase secrets set SITE_URL=https://<your-app-domain>
```
(`SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY` are provided to functions automatically.)

## 4. Auth settings (Authentication → URL Configuration)
- Site URL: your app's address (e.g. `http://localhost:4200` while testing).
- Redirect URLs: add `http://localhost:4200/set-password` and `https://<your-app-domain>/set-password`.

## 5. Emails through Resend (Authentication → Emails → SMTP settings)
Supabase's built-in email is only for testing (a few emails per hour). Use Resend:
- Create a Resend account, verify your sending domain, create an API key.
- SMTP host `smtp.resend.com`, port `465`, user `resend`, password = the Resend API key.
- Sender: e.g. `FieldPulse <no-reply@yourdomain.com>`.
- Optional: edit the "Invite user" email template text.
