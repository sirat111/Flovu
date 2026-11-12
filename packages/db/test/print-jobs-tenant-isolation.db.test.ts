import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedOrderRevision, seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';

// Mandantentrennung auf `print_jobs` (Regel 6): Restaurant A liest, aendert und legt nie einen Auftrag von B an — der
// Drucker von A bekommt so nie einen Bon von B. Die Lookup-Modi ohne Tenant (Token-Lookup der Geraete, Scan des
// Verteilers, ADR 0056 Punkt 3) oeffnen die Tabelle nicht: Ein Drucker liest seine Auftraege erst nach dem Lookup unter
// `withTenant`. Als Laufzeitrolle `fluvo_app` auf frischen Verbindungen. 42501 = insufficient_privilege (WITH CHECK),
// 42704 = undefined_object (fehlender Tenant). Erfundene Testdaten.

describe('print_jobs tenant isolation (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let printerA: string;
  let printerB: string;
  let printerTokenHashB: string;
  let orderA: string;
  let orderB: string;
  let jobA: string;
  let jobB: string;

  // Seed als Eigentuemer unter Tenant-Kontext; FORCE RLS gilt auch fuer ihn.
  async function seedJob(tenantId: string, orderId: string, deviceId: string): Promise<string> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ id: string }>(
        `insert into print_jobs
           (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, triggered_by)
         values ($1, $2, $3, 'single', 'initial', 1, $4, 'ack')
         returning id`,
        [tenantId, orderId, deviceId, `print:${orderId}:single`],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('seedJob: no id returned');
      return id;
    });
  }

  // Frische Verbindung mit genau den angegebenen, transaktionslokalen Variablen; die Transaktion wird verworfen.
  async function inContext<T>(
    settings: Readonly<Record<string, string>>,
    fn: (c: Client) => Promise<T>,
  ): Promise<T> {
    const fresh = await connectApp();
    try {
      await fresh.query('begin');
      try {
        for (const [name, value] of Object.entries(settings)) {
          await fresh.query(`select set_config($1, $2, true)`, [name, value]);
        }
        return await fn(fresh);
      } finally {
        await fresh.query('rollback').catch(() => {});
      }
    } finally {
      await fresh.end().catch(() => {});
    }
  }

  // Ids der sichtbaren Auftraege — oder der Fehlercode, wenn die Policy laut scheitert.
  async function visibleJobs(c: Client): Promise<readonly string[] | { code: string | undefined }> {
    return c.query<{ id: string }>(`select id from print_jobs`).then(
      (res) => res.rows.map((r) => r.id),
      (e: unknown) => ({ code: (e as { code?: string }).code }),
    );
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    printerA = await seedDevice(migrator, tenantA.id, {
      kind: 'printer',
      tokenHash: sha256Hex(freshToken()),
    });
    printerTokenHashB = sha256Hex(freshToken());
    printerB = await seedDevice(migrator, tenantB.id, {
      kind: 'printer',
      tokenHash: printerTokenHashB,
    });
    orderA = await seedOrder(migrator, tenantA.id, randomUUID());
    orderB = await seedOrder(migrator, tenantB.id, randomUUID());
    await seedOrderRevision(migrator, tenantA.id, orderA, 1);
    await seedOrderRevision(migrator, tenantB.id, orderB, 1);
    jobA = await seedJob(tenantA.id, orderA, printerA);
    jobB = await seedJob(tenantB.id, orderB, printerB);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('A sees only its own jobs', async () => {
    const ids = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ id: string }>(`select id from print_jobs`);
      return res.rows.map((r) => r.id);
    });
    expect(ids).toContain(jobA);
    expect(ids).not.toContain(jobB);
  });

  it('A does not find a job of B even by its id or by the printer of B', async () => {
    const rows = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(`select id from print_jobs where id = $1 or device_id = $2`, [
        jobB,
        printerB,
      ]);
      return res.rowCount;
    });
    expect(rows).toBe(0);
  });

  it('A cannot change the state of a job of B', async () => {
    const res = await runAsTenant(app, tenantA.id, () =>
      app.query(`update print_jobs set status = 'withdrawn' where id = $1`, [jobB]),
    );
    expect(res.rowCount).toBe(0);
    const status = await runAsTenant(migrator, tenantB.id, async () => {
      const read = await migrator.query<{ status: string }>(
        `select status from print_jobs where id = $1`,
        [jobB],
      );
      return read.rows[0]?.status;
    });
    expect(status).toBe('queued');
  });

  it('A cannot create a job in the name of B', async () => {
    const code = await runAsTenant(app, tenantA.id, () =>
      app.query(
        `insert into print_jobs
           (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, triggered_by)
         values ($1, $2, $3, 'station', 'initial', 1, $4, 'ack')`,
        [tenantB.id, orderB, printerB, `print:${randomUUID()}`],
      ),
    ).then(
      () => undefined,
      (e: unknown) => (e as { code?: string }).code,
    );
    expect(code).toBe('42501');
  });

  it('without a tenant the read fails loudly', async () => {
    expect(await inContext({}, visibleJobs)).toEqual({ code: '42704' });
  });

  it('the device token lookup mode does not open print jobs, not even for the printer itself', async () => {
    const seen = await inContext({ 'app.auth_token_hash': printerTokenHashB }, visibleJobs);
    if (Array.isArray(seen)) expect(seen).toEqual([]);
    else expect(seen).toEqual({ code: '42704' });
  });

  it('the dispatcher scan mode does not open print jobs', async () => {
    const seen = await inContext({ 'app.dispatch_scan': 'on' }, visibleJobs);
    if (Array.isArray(seen)) expect(seen).toEqual([]);
    else expect(seen).toEqual({ code: '42704' });
  });
});
