// Performance Advisor follow-up: the checks the advisor runs, kept green from the migrations.
// Behaviour (who sees what) is covered by the other test files, which run against the same policies.
import { test, before } from 'node:test';
import assert from 'node:assert/strict';

import { createDb } from './db.mjs';

let db;
const rows = (sql) => db.query(sql).then((r) => r.rows);

before(async () => {
  ({ db } = await createDb());
});

// Same rule as the advisor's "Auth RLS Initialization Plan" check: auth.*() and current_setting() only inside
// (select ...). (Other policies still call private.my_company_id() directly; the advisor does not flag that.)
test('no policy calls auth.uid() or current_setting() once per row', async () => {
  const policies = await rows(
    "select tablename || '.' || policyname as name, coalesce(qual, '') || ' ' || coalesce(with_check, '') as expr from pg_policies where schemaname = 'public'",
  );
  const perRow = /(?<!SELECT )(auth\.(uid|jwt|role)\(\)|current_setting\()/;
  const bad = policies.filter((p) => perRow.test(p.expr)).map((p) => p.name);
  assert.deepEqual(bad, []);
});

test('no table has two permissive policies for the same role and action', async () => {
  const dupes = await rows(`
    select tablename, r, c from (
      select tablename, unnest(roles) as r,
             unnest(case when cmd = 'ALL' then array['SELECT','INSERT','UPDATE','DELETE'] else array[cmd] end) as c
      from pg_policies where schemaname = 'public' and permissive = 'PERMISSIVE') x
    group by 1, 2, 3 having count(*) > 1`);
  assert.deepEqual(dupes, []);
});

// The advisor wants an index starting with all of a key's columns. For composite keys (x_id, company_id) an
// index starting with x_id is enough, since company_id always matches the parent row; six keys rely on that.
test('every foreign key has an index that starts with its own column', async () => {
  const missing = await rows(`
    select c.conrelid::regclass::text || '.' || c.conname as fk
    from pg_constraint c join pg_namespace n on n.oid = c.connamespace
    where c.contype = 'f' and n.nspname in ('public', 'private')
      and not exists (select 1 from pg_index i where i.indrelid = c.conrelid and i.indkey[0] = c.conkey[1])`);
  assert.deepEqual(missing, []);
});
