import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Loeschregister (ADR 0066 Abschnitt 7) gegen echtes PostgreSQL als `fluvo_app`: nur anfuegen — nie lesen, aendern oder
// loeschen. Die laufende Nummer gilt ueber alle Restaurants; kein Restaurant soll sie sehen, deshalb liest nur die
// Sicherung (pg_read_all_data). Die Nummer vergibt die Datenbank, nie der Aufrufer; nur interne Kennungen, keine Spalte
// fuer eine Rufnummer oder ihren Hash; ein Eintrag fuer ein anderes Restaurant scheitert an RLS (Regel 6).
//
// Gelesen wird in diesen Tests als Eigentuemer unter gesetztem Restaurant: FORCE RLS gilt auch fuer ihn.
//
// Der Tabellenname der verbotenen Zugriffe steht in einer Variablen: Die Tests weisen nach, dass SELECT, UPDATE und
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

  // Anfuegen wie der Kern: ohne RETURNING, denn `fluvo_app` darf nichts zuruecklesen.
  async function append(tenantId: string, kind: string, targetId: string): Promise<void> {
    await runAsTenant(app, tenantId, () =>
      app.query(
        `insert into ${LOG_TABLE} (tenant_id, target_kind, target_id, occurred_at)
         values (current_setting('app.tenant_id')::uuid, $1, $2, now())`,
        [kind, targetId],
      ),
    );
  }

  async function entriesSeenByOwner(
    tenantId: string,
  ): Promise<{ seq: number; target_kind: string; target_id: string; tenant_id: string }[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        seq: string;
        target_kind: string;
        target_id: string;
        tenant_id: string;
      }>(`select seq, target_kind, target_id, tenant_id from ${LOG_TABLE} order by seq`);
      return res.rows.map((row) => ({ ...row, seq: Number(row.seq) }));
    });
  }

  async function seqOf(tenantId: string, targetId: string): Promise<number> {
    const entry = (await entriesSeenByOwner(tenantId)).find((row) => row.target_id === targetId);
    if (entry === undefined) throw new Error('Registereintrag fehlt');
    return entry.seq;
  }

  it('lets fluvo_app append an entry without RETURNING, numbered by the database', async () => {
    const targetId = randomUUID();
    await append(tenantA.id, 'customer', targetId);
    const entries = (await entriesSeenByOwner(tenantA.id)).filter(
      (row) => row.target_id === targetId,
    );
    expect(entries).toHaveLength(1);
    expect(entries[0]?.target_kind).toBe('customer');
    expect(Number.isInteger(entries[0]?.seq) && (entries[0]?.seq ?? 0) > 0).toBe(true);
  });

  it('numbers later entries higher, so they can be shipped in order', async () => {
    const first = randomUUID();
    const second = randomUUID();
    const third = randomUUID();
    await append(tenantA.id, 'order_details', first);
    await append(tenantB.id, 'order_notes', second);
    await append(tenantA.id, 'order_details', third);
    const seqFirst = await seqOf(tenantA.id, first);
    const seqSecond = await seqOf(tenantB.id, second);
    const seqThird = await seqOf(tenantA.id, third);
    expect(seqSecond).toBeGreaterThan(seqFirst);
    expect(seqThird).toBeGreaterThan(seqSecond);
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

  it('denies SELECT, even of its own entries (SQLSTATE 42501)', async () => {
    await append(tenantA.id, 'customer', randomUUID());
    await expect(
      runAsTenant(app, tenantA.id, () => app.query(`select seq from ${LOG_TABLE}`)),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies reading the number back through RETURNING (SQLSTATE 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into ${LOG_TABLE} (tenant_id, target_kind, target_id, occurred_at)
           values (current_setting('app.tenant_id')::uuid, 'customer', $1, now())
           returning seq`,
          [randomUUID()],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies UPDATE (SQLSTATE 42501)', async () => {
    await append(tenantA.id, 'customer', randomUUID());
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(`update ${LOG_TABLE} set target_kind = 'customer'`),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('denies DELETE (SQLSTATE 42501)', async () => {
    await append(tenantA.id, 'customer', randomUUID());
    await expect(
      runAsTenant(app, tenantA.id, () => app.query(`delete from ${LOG_TABLE}`)),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it('keeps the entries of one tenant out of the reads of another (RLS)', async () => {
    const targetOfA = randomUUID();
    await append(tenantA.id, 'customer', targetOfA);
    const seenByB = await entriesSeenByOwner(tenantB.id);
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
