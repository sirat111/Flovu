import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, closeQuietly } from './helpers/db-clients.js';

// Nachbesserung S6 (AP-034, Pruefrunde 1): Die Schreib-Policy auf `streets` ist beim Anlegen fest an
// die Rolle gebunden, die Migration 0011 ausgefuehrt hat (`TO CURRENT_USER` wird dabei aufgeloest).
// Absicherung: genau eine Schreib-Policy, nur INSERT, gebunden an genau diese Rolle (= Eigentuemer
// der Tabelle) — nicht an PUBLIC, nicht an fluvo_app. Keine UPDATE-/DELETE-Policy.

describe('streets write policy is bound to the migrator role', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('has exactly one write policy: INSERT, bound only to the role that ran the migration', async () => {
    const res = await migrator.query<{ cmd: string; roles: string[] }>(
      `select p.polcmd::text as cmd,
              array(select case when r = 0 then 'public' else pg_get_userbyid(r)::text end
                      from unnest(p.polroles) as r)::text[] as roles
         from pg_policy p
        where p.polrelid = 'public.streets'::regclass`,
    );
    const owner = await migrator.query<{ owner: string }>(
      `select pg_get_userbyid(relowner) as owner from pg_class
        where oid = 'public.streets'::regclass`,
    );
    const writes = res.rows.filter((r) => r.cmd !== 'r');
    expect(writes).toHaveLength(1);
    expect(writes[0]?.cmd).toBe('a');
    expect(writes[0]?.roles).toEqual([owner.rows[0]?.owner]);
  });
});
