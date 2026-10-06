import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectOrFail, newMigratorClient } from './helpers/db-clients.js';

// RLS und Rechte je Tabelle (AP-017). Jede Tabelle hat ENABLE **und** FORCE ROW LEVEL SECURITY
// (FORCE, damit die Policy auch fuer den Eigentuemer gilt). Die Laufzeitrolle `fluvo_app` hat
// exakt: `tenants` nur SELECT; `order_events` SELECT/INSERT; `event_dispatch` SELECT/INSERT/UPDATE
// (keine DEFAULT PRIVILEGES — jede Migration vergibt die Rechte selbst). Katalog-Abfragen; fehlt
// eine Tabelle/Policy/ein Recht, ist der Test rot aus dem richtigen Grund.

const APP_ROLE = process.env['FLUVO_APP_USER'] ?? 'fluvo_app';
const TABLES = ['tenants', 'order_events', 'event_dispatch'] as const;

describe('RLS and grants (fluvo_app)', () => {
  let migrator: Client;

  beforeAll(async () => {
    migrator = await connectOrFail(newMigratorClient());
  });

  afterAll(async () => {
    if (migrator) await migrator.end().catch(() => {});
  });

  it.each(TABLES)('table %s has RLS enabled and forced', async (table) => {
    const res = await migrator.query<{ relrowsecurity: boolean; relforcerowsecurity: boolean }>(
      `select relrowsecurity, relforcerowsecurity
         from pg_class
        where relname = $1 and relnamespace = 'public'::regnamespace`,
      [table],
    );
    const row = res.rows[0];
    expect(row).toBeDefined();
    expect(row?.relrowsecurity).toBe(true);
    expect(row?.relforcerowsecurity).toBe(true);
  });

  async function priv(table: string, privilege: string): Promise<boolean> {
    const res = await migrator.query<{ has: boolean }>(
      `select has_table_privilege($1, $2, $3) as has`,
      [APP_ROLE, `public.${table}`, privilege],
    );
    return res.rows[0]?.has ?? false;
  }

  it('grants fluvo_app only SELECT on tenants', async () => {
    expect(await priv('tenants', 'SELECT')).toBe(true);
    expect(await priv('tenants', 'INSERT')).toBe(false);
    expect(await priv('tenants', 'UPDATE')).toBe(false);
    expect(await priv('tenants', 'DELETE')).toBe(false);
  });

  it('grants fluvo_app SELECT and INSERT on order_events, never UPDATE/DELETE', async () => {
    expect(await priv('order_events', 'SELECT')).toBe(true);
    expect(await priv('order_events', 'INSERT')).toBe(true);
    expect(await priv('order_events', 'UPDATE')).toBe(false);
    expect(await priv('order_events', 'DELETE')).toBe(false);
  });

  it('grants fluvo_app SELECT, INSERT and UPDATE on event_dispatch, never DELETE', async () => {
    expect(await priv('event_dispatch', 'SELECT')).toBe(true);
    expect(await priv('event_dispatch', 'INSERT')).toBe(true);
    expect(await priv('event_dispatch', 'UPDATE')).toBe(true);
    expect(await priv('event_dispatch', 'DELETE')).toBe(false);
  });
});
