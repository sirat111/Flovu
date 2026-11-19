import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Loeschregister (ADR 0066 Abschnitt 7) gegen echtes PostgreSQL als `fluvo_app`: nur anfuegen und lesen, nie aendern
// oder loeschen (wie `order_events`, Regel 7); die laufende Nummer vergibt die Datenbank, nie der Aufrufer; nur interne
// Kennungen, keine Spalte fuer eine Rufnummer oder ihren Hash; jedes Restaurant sieht nur seine Eintraege (Regel 6).
//
// Der Tabellenname der verbotenen Schreibzugriffe steht in einer Variablen: Die Tests weisen nach, dass UPDATE und
// DELETE abgelehnt werden.
const LOG_TABLE = 'deletion_log';

describe('deletion_log is append-only and tenant-bound (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Register A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Register B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function append(tenantId: string, kind: string, targetId: string): Promise<number> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ seq: string }>(
        `insert into ${LOG_TABLE} (tenant_id, target_kind, target_id, occurred_at)
         values (current_setting('app.tenant_id')::uuid, $1, $2, now())
         returning seq`,
        [kind, targetId],
      );
      return Number(res.rows[0]?.seq);
    });
  }

  it('lets fluvo_app append an entry and read it back, numbered by the database', async () => {
    const targetId = randomUUID();
    const seq = await append(tenantA.id, 'customer', targetId);
    expect(Number.isInteger(seq) && seq > 0).toBe(true);
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ target_kind: string; target_id: string }>(
        `select target_kind, target_id from ${LOG_TABLE} where seq = $1`,
        [seq],
      );
      return res.rows;
    });
    expect(rows).toEqual([{ target_kind: 'customer', target_id: targetId }]);
  });

  it('numbers later entries higher, so they can be shipped in order', async () => {
    const first = await append(tenantA.id, 'order_details', randomUUID());
    const second = await append(tenantB.id, 'order_notes', randomUUID());
    const third = await append(tenantA.id, 'order_details', randomUUID());
    expect(second).toBeGreaterThan(first);
    expect(third).toBeGreaterThan(second);
  });

  it('does not let fluvo_app choose the number itself', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into ${LOG_TABLE} (seq, tenant_id, target_kind, target_id, occurred_at)
           values (1, current_setting('app.tenant_id')::uuid, 'customer', $1, now())`,
          [randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '428C9' });
  });

  it('denies UPDATE (SQLSTATE 42501)', async () => {
    const seq = await append(tenantA.id, 'customer', randomUUID());
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update ${LOG_TABLE} set target_kind = target_kind where seq = $1`, [seq]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE (SQLSTATE 42501)', async () => {
    const seq = await append(tenantA.id, 'customer', randomUUID());
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`delete from ${LOG_TABLE} where seq = $1`, [seq]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('shows a tenant only its own entries', async () => {
    const targetOfA = randomUUID();
    await append(tenantA.id, 'customer', targetOfA);
    const seenByB = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query<{ target_id: string; tenant_id: string }>(
        `select target_id, tenant_id from ${LOG_TABLE}`,
      );
      return res.rows;
    });
    expect(seenByB.map((row) => row.target_id)).not.toContain(targetOfA);
    expect(seenByB.every((row) => row.tenant_id === tenantB.id)).toBe(true);
  });

  it('rejects an entry for another tenant (RLS WITH CHECK)', async () => {
    await expect(
      runAsTenant(app, tenantB.id, () =>
        app.query(
          `insert into ${LOG_TABLE} (tenant_id, target_kind, target_id, occurred_at)
           values ($1, 'customer', $2, now())`,
          [tenantA.id, randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('rejects an unknown target kind (SQLSTATE 23514)', async () => {
    await expect(append(tenantA.id, 'phone_number', randomUUID())).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('holds only the number, the tenant, the kind, an internal id and the time — no phone number or hash', async () => {
    const res = await migrator.query<{ column_name: string; data_type: string }>(
      `select column_name, data_type from information_schema.columns
        where table_schema = 'public' and table_name = $1
        order by column_name`,
      [LOG_TABLE],
    );
    expect(res.rows).toEqual([
      { column_name: 'occurred_at', data_type: 'timestamp with time zone' },
      { column_name: 'seq', data_type: 'bigint' },
      { column_name: 'target_id', data_type: 'uuid' },
      { column_name: 'target_kind', data_type: 'text' },
      { column_name: 'tenant_id', data_type: 'uuid' },
    ]);
  });
});
