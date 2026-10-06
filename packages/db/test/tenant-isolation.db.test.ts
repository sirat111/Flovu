import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import {
  seedEventDispatch,
  seedOrderEvent,
  seedTenant,
  type SeededTenant,
} from './helpers/seed.js';

// Zwei-Tenant-Test (Pflicht, Skill fluvo-multi-tenant) gegen echtes PostgreSQL als `fluvo_app`:
// A sieht nie Daten von B — je Tabelle (tenants, order_events, event_dispatch) ueber die DB-Rolle
// (RLS). Zusaetzlich: ohne gesetzten Tenant scheitert der Zugriff (current_setting ohne missing_ok).
// Seeds als `fluvo_migrator` (architect-Entscheidung 2). Ohne erreichbare DB: klare Meldung.

describe('tenant isolation via RLS (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    const eventA = await seedOrderEvent(migrator, tenantA.id, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
    });
    const eventB = await seedOrderEvent(migrator, tenantB.id, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
    });
    await seedEventDispatch(migrator, tenantA.id, eventA);
    await seedEventDispatch(migrator, tenantB.id, eventB);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('tenant A sees only its own tenants row, never B', async () => {
    const ids = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ id: string }>(`select id from tenants`);
      return res.rows.map((r) => r.id);
    });
    expect(ids).toEqual([tenantA.id]);
  });

  it('tenant A sees only its own order_events, never B', async () => {
    const tenantIds = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(`select tenant_id from order_events`);
      return res.rows.map((r) => r.tenant_id);
    });
    expect(new Set(tenantIds)).toEqual(new Set([tenantA.id]));
    expect(tenantIds).not.toContain(tenantB.id);
  });

  it('tenant A sees only its own event_dispatch, never B', async () => {
    const tenantIds = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ tenant_id: string }>(`select tenant_id from event_dispatch`);
      return res.rows.map((r) => r.tenant_id);
    });
    expect(new Set(tenantIds)).toEqual(new Set([tenantA.id]));
    expect(tenantIds).not.toContain(tenantB.id);
  });

  // Ohne gesetzten Tenant scheitert der Zugriff (current_setting ohne missing_ok) — in beiden Fällen
  // kommt KEINE Zeile zurück (kein stilles "alles/nichts"). Der genaue SQLSTATE haengt vom
  // Verbindungszustand ab: Ein zweiteiliger Custom-GUC (app.tenant_id) ist, sobald er einmal per
  // set_config(..., true) lokal gesetzt wurde, in der Session als LEERSTRING bekannt (nicht wieder
  // "ungesetzt"). Deshalb zwei praezise Faelle (Anforderungsklaerung Jarvis 2026-10-06) — statt die
  // Anforderung mit toThrow()/Regex aufzuweichen. Die Seeds sorgen dafuer, dass order_events Zeilen
  // hat, damit die Policy ueberhaupt ausgewertet wird (nicht leere Tabelle → kein 42P01).

  async function readOrderEventsWithoutTenant(
    client: Client,
  ): Promise<{ rows: unknown; code: string | undefined }> {
    let rows: unknown;
    let code: string | undefined;
    try {
      const res = await client.query(`select * from order_events`);
      rows = res.rows;
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    return { rows, code };
  }

  it('rejects on a fresh connection whose tenant GUC was never set — exactly 42704, no row', async () => {
    const fresh = await connectOrFail(newAppClient());
    try {
      const { rows, code } = await readOrderEventsWithoutTenant(fresh);
      expect(rows).toBeUndefined(); // keine Zeile zurückgekommen — die Abfrage ist gescheitert
      expect(code).toBe('42704'); // unrecognized configuration parameter (nie gesetzt)
    } finally {
      await fresh.end().catch(() => {});
    }
  });

  it('rejects on a connection where a tenant was set locally before — GUC now empty, exactly 22P02, no row', async () => {
    const used = await connectOrFail(newAppClient());
    try {
      // Einmal einen Tenant lokal setzen und die Transaktion beenden: der GUC bleibt als Leerstring.
      await runAsTenant(used, tenantA.id, async () => {});
      const { rows, code } = await readOrderEventsWithoutTenant(used);
      expect(rows).toBeUndefined(); // keine Zeile zurückgekommen — die Abfrage ist gescheitert
      expect(code).toBe('22P02'); // ''::uuid scheitert (invalid input syntax for type uuid)
    } finally {
      await used.end().catch(() => {});
    }
  });
});
