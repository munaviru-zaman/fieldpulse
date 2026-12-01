// Shared test helpers: a fresh PGlite database with the auth stub and all migrations applied.
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';

const here = new URL('.', import.meta.url);
const migrationsDir = new URL('../migrations/', import.meta.url);

export async function createDb() {
  const db = new PGlite();
  await db.exec(readFileSync(new URL('auth-stub.sql', here), 'utf8'));
  for (const file of readdirSync(migrationsDir).filter((f) => f.endsWith('.sql')).sort()) {
    await db.exec(readFileSync(new URL(file, migrationsDir), 'utf8'));
  }

  /** Creates an auth user, as Supabase Auth would on sign-up or invite. */
  async function signUp(email, meta = {}) {
    const { rows } = await db.query(
      'insert into auth.users (email, raw_user_meta_data) values ($1, $2) returning id',
      [email, JSON.stringify(meta)],
    );
    return rows[0].id;
  }

  /** Runs sql as a logged-in user (null = anonymous), like a request through the Supabase API. */
  async function as(userId, sql, params = []) {
    return db.transaction(async (tx) => {
      await tx.query(`set local role ${userId ? 'authenticated' : 'anon'}`);
      await tx.query(`select set_config('request.jwt.claim.sub', $1, true)`, [userId ?? '']);
      return (await tx.query(sql, params)).rows;
    });
  }

  /** Runs sql with the service_role key, like the Edge Function does. */
  async function asService(sql, params = []) {
    return db.transaction(async (tx) => {
      await tx.query('set local role service_role');
      return (await tx.query(sql, params)).rows;
    });
  }

  return { db, signUp, as, asService };
}
