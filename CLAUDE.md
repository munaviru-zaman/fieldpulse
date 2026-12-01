# FieldPulse — project rules

Multi-company field-sales CRM. Full plan: plan.md. Build one step of plan.md at a time.

## Stack
- Angular (latest stable), standalone components, signals where suitable, RxJS for streams.
- Ionic + Capacitor for mobile (Android first). One codebase for web and mobile.
- Supabase (Postgres, Auth, Storage, RLS). Web hosted on Cloudflare Pages. Email via Resend.

## Layout
- `app/` Angular 22 + Ionic 9 + Capacitor 9 (standalone). `docs/` diagrams. `supabase/` (from step 1).

## Commands (run inside app/)
- Run: npm start | Build: npm run build | Lint: npm run lint
- Unit tests: npm run test:unit (Vitest) | E2E: npm run test:e2e (Playwright)

## Database
- SQL migrations in `supabase/migrations/` (timestamped). Every new table gets RLS + tests in the same migration step.
- DB/RLS tests: `cd supabase/tests; npm test` (PGlite + a stub of Supabase's auth schema; no Docker needed).
  `auth-stub.sql` is test-only and must never run on a real project.

## Working with the user
- The user drives this session from their phone most of the time. Keep replies short.
- Send screenshots and diagrams as PNG files (SendUserFile); inline visuals don't show on mobile.

## Code style
- Strict TypeScript. No `any`. Small components. Smart/dumb split. OnPush change detection.
- Unsubscribe via takeUntilDestroyed or async pipe. No nested subscribes.
- Never hardcode API URLs or keys; use environment files.

## Process
- Plan first; one plan.md step per session. Show test/build output or a screenshot as proof, then commit.
- Never commit .env or keys.

## Security (non-negotiable)
- Every table has company_id. Any time you create a table, enable RLS in the same step with explicit
  per-company and per-role policies, and add a test that company A cannot read company B's rows.
- Never trust the frontend: approvals and permissions are enforced in DB policies or server functions.
- Never put the Supabase service_role key or any secret in Angular code.

## Skills
- UI: frontend-design; verify in the browser. Library docs: check current docs before using an API.
- Errors: find the root cause before editing. Before saying done: show proof.
- If a skill named here is not installed, say so. Never skip it silently.
