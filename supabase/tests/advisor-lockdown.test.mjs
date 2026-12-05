// Security Advisor follow-up: order counters are closed to everyone but the order functions, and the
// Supabase-made rls_auto_enable() function cannot be called through the API.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

import { createDb } from './db.mjs';

const migration = readFileSync(new URL('../migrations/20261201000016_advisor_lockdown.sql', import.meta.url), 'utf8');
let db;
const one = (sql) => db.query(sql).then((r) => r.rows[0]);

before(async () => {
  ({ db } = await createDb());
});

test('order counters have RLS on and no policies', async () => {
  const { relrowsecurity } = await one(
    "select relrowsecurity from pg_class where oid = 'private.order_counters'::regclass",
  );
  assert.equal(relrowsecurity, true);
  const { n } = await one("select count(*)::int as n from pg_policies where schemaname = 'private' and tablename = 'order_counters'");
  assert.equal(n, 0);
});

test('the migration applies cleanly where rls_auto_enable does not exist', async () => {
  // createDb already ran it once without the function; running it again must also be harmless.
  await db.exec(migration);
  assert.equal((await one("select to_regprocedure('public.rls_auto_enable()') as f")).f, null);
});

test('where Supabase created rls_auto_enable, the API roles lose execute on it', async () => {
  await db.exec(`
    create function public.rls_auto_enable() returns event_trigger language plpgsql as $$ begin end $$;
    grant execute on function public.rls_auto_enable() to public, anon, authenticated;
  `);
  await db.exec(migration);
  const row = await one(`select
      has_function_privilege('anon', 'public.rls_auto_enable()', 'execute') as anon,
      has_function_privilege('authenticated', 'public.rls_auto_enable()', 'execute') as auth`);
  assert.deepEqual(row, { anon: false, auth: false });
});
