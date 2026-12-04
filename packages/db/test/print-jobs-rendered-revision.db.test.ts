import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedOrderRevision, seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';

// Die gedruckte Fassung eines Auftrags (Migration 0052): `revision` ist die Fassung beim Anlegen, `rendered_revision`
// die Fassung, aus der der Bon beim Abholen wirklich entstand. Leer, solange nichts abgeholt ist. Ein zusammengesetzter
// Fremdschlüssel bindet sie an eine bestehende Fassung DERSELBEN Bestellung im selben Restaurant. Die Laufzeitrolle
// darf sie setzen, `revision` und `order_id` weiterhin nicht. Als `fluvo_app` unter RLS. 23503 = foreign_key_violation,
// 42501 = insufficient_privilege. Erfundene Testdaten.

function codeOf(error: unknown): string | undefined {
  return (error as { code?: string }).code;
}

describe('print_jobs.rendered_revision', () => {
  let migrator: Client;
  let app: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;
  let printer: string;
  let otherPrinter: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Fassung (erfunden)' });
    other = await seedTenant(migrator, { name: 'Pizzeria Fassung Fremd (erfunden)' });
    printer = await seedDevice(migrator, tenant.id, {
      kind: 'printer',
      tokenHash: sha256Hex(freshToken()),
    });
    otherPrinter = await seedDevice(migrator, other.id, {
      kind: 'printer',
      tokenHash: sha256Hex(freshToken()),
    });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function orderWith(tenantId: string, revisions: number): Promise<string> {
    const orderId = await seedOrder(migrator, tenantId, randomUUID());
    for (let revision = 1; revision <= revisions; revision += 1) {
      await seedOrderRevision(migrator, tenantId, orderId, revision);
    }
    return orderId;
  }

  async function insertJob(tenantId: string, orderId: string, deviceId: string): Promise<string> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ id: string }>(
        `insert into print_jobs
           (tenant_id, order_id, device_id, copy_label, bon_type, revision, idempotency_key, triggered_by)
         values ($1, $2, $3, 'single', 'initial', 1, $4, 'ack')
         returning id`,
        [tenantId, orderId, deviceId, `print:${randomUUID()}`],
      );
      const id = res.rows[0]?.id;
      if (id === undefined) throw new Error('insertJob: no id returned');
      return id;
    });
  }

  async function renderedOf(tenantId: string, jobId: string): Promise<number | null | undefined> {
    return runAsTenant(app, tenantId, async () => {
      const res = await app.query<{ rendered_revision: number | null }>(
        `select rendered_revision from print_jobs where id = $1`,
        [jobId],
      );
      return res.rows[0]?.rendered_revision;
    });
  }

  async function setRendered(
    tenantId: string,
    jobId: string,
    revision: number,
  ): Promise<{ readonly rows: number } | { readonly code: string | undefined }> {
    return runAsTenant(app, tenantId, () =>
      app.query(`update print_jobs set rendered_revision = $1 where id = $2`, [revision, jobId]),
    ).then(
      (res) => ({ rows: res.rowCount ?? 0 }),
      (e: unknown) => ({ code: codeOf(e) }),
    );
  }

  it('is empty for a new job', async () => {
    const jobId = await insertJob(tenant.id, await orderWith(tenant.id, 1), printer);

    expect(await renderedOf(tenant.id, jobId)).toBeNull();
  });

  it('the runtime role may set it to a later revision of the same order', async () => {
    const jobId = await insertJob(tenant.id, await orderWith(tenant.id, 2), printer);

    expect(await setRendered(tenant.id, jobId, 2)).toEqual({ rows: 1 });
    expect(await renderedOf(tenant.id, jobId)).toBe(2);
  });

  it('rejects a revision the order does not have', async () => {
    const jobId = await insertJob(tenant.id, await orderWith(tenant.id, 1), printer);

    expect(await setRendered(tenant.id, jobId, 3)).toEqual({ code: '23503' });
  });

  it('rejects a revision that only another order has', async () => {
    const jobId = await insertJob(tenant.id, await orderWith(tenant.id, 1), printer);
    // Fassung 4 gibt es nur bei einer anderen Bestellung desselben Restaurants.
    await orderWith(tenant.id, 4);

    expect(await setRendered(tenant.id, jobId, 4)).toEqual({ code: '23503' });
  });

  it.each([
    ['revision', `update print_jobs set revision = revision where id = $1`],
    ['order_id', `update print_jobs set order_id = order_id where id = $1`],
  ])('still cannot change %s', async (_column, statement) => {
    const jobId = await insertJob(tenant.id, await orderWith(tenant.id, 1), printer);
    const code = await runAsTenant(app, tenant.id, () => app.query(statement, [jobId])).then(
      () => undefined,
      (e: unknown) => codeOf(e),
    );
    expect(code).toBe('42501');
  });

  // Bis zu welchem Ereignis der Bestellung der Bon beim Abholen reichte: Ein Pflicht-Hinweis zählt nur Änderungen
  // danach (ADR 0022 Punkt 9). Nur eine Zahl, kein Inhalt.
  it('rendered_event_seq is empty for a new job and the runtime role may set it', async () => {
    const jobId = await insertJob(tenant.id, await orderWith(tenant.id, 1), printer);
    const read = () =>
      runAsTenant(app, tenant.id, async () => {
        const res = await app.query<{ rendered_event_seq: string | null }>(
          `select rendered_event_seq from print_jobs where id = $1`,
          [jobId],
        );
        return res.rows[0]?.rendered_event_seq;
      });
    expect(await read()).toBeNull();

    await runAsTenant(app, tenant.id, () =>
      app.query(`update print_jobs set rendered_event_seq = 7 where id = $1`, [jobId]),
    );

    expect(Number(await read())).toBe(7);
  });

  it('two restaurants: A cannot set it on a job of B, and B stays unchanged', async () => {
    const jobB = await insertJob(other.id, await orderWith(other.id, 2), otherPrinter);

    expect(await setRendered(tenant.id, jobB, 2)).toEqual({ rows: 0 });
    expect(await renderedOf(tenant.id, jobB)).toBeUndefined();
    expect(await renderedOf(other.id, jobB)).toBeNull();
  });
});
