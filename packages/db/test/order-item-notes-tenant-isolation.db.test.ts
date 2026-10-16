import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedOrder, seedOrderItem, seedTenant, type SeededTenant } from './helpers/seed.js';

// AP-032, Migration 0013: Zwei-Tenant-Test fuer `order_item_notes` gegen echtes PostgreSQL als
// `fluvo_app` (Pflicht, Skill fluvo-multi-tenant). A sieht nie die Notizen von B — Lesen UND
// Schreiben. Der WITH-CHECK der Policy verbietet, als B eine Zeile fuer A zu schreiben; ohne
// gesetzten Tenant kommt nichts heraus (RLS ohne Kontext).
//
// Gesaet wird als Eigentuemer (`fluvo_migrator`) unter Tenant-Kontext (RLS bleibt aktiv, FORCE).

async function seedNote(
  migrator: Client,
  tenantId: string,
  orderId: string,
  note: string,
): Promise<void> {
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into order_item_notes (tenant_id, order_id, revision, position_no, note)
       values ($1, $2, 1, 1, $3)`,
      [tenantId, orderId, note],
    );
  });
}

describe('order_item_notes tenant isolation via RLS (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: string;
  let orderB: string;

  beforeAll(async () => {
    app = await connectApp();
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    orderA = await seedOrder(migrator, tenantA.id, randomUUID());
    orderB = await seedOrder(migrator, tenantB.id, randomUUID());
    // Die Notiz braucht eine Position derselben Fassung (FK auf order_items).
    await seedOrderItem(migrator, tenantA.id, orderA);
    await seedOrderItem(migrator, tenantB.id, orderB);
    await seedNote(migrator, tenantA.id, orderA, 'ohne Zwiebeln (erfunden)');
    await seedNote(migrator, tenantB.id, orderB, 'extra scharf (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it("tenant A reads only its own notes, never B's", async () => {
    const seen = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ order_id: string }>(`select order_id from order_item_notes`);
      return res.rows.map((r) => r.order_id);
    });
    expect(seen).toContain(orderA);
    expect(seen).not.toContain(orderB);
  });

  it("single-row lookup of B's note returns nothing for A", async () => {
    const n = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(`select note from order_item_notes where order_id = $1`, [
        orderB,
      ]);
      return res.rowCount;
    });
    expect(n).toBe(0);
  });

  it('denies inserting a note for tenant A while acting as B (WITH CHECK 42501, or composite FK 23503)', async () => {
    const code = await runAsTenant(app, tenantB.id, () =>
      app.query(
        `insert into order_item_notes (tenant_id, order_id, revision, position_no, note)
         values ($1, $2, 1, 2, 'Schmuggel (erfunden)')`,
        [tenantA.id, orderA],
      ),
    ).then(
      () => undefined,
      (e: unknown) =>
        typeof e === 'object' && e !== null && 'code' in e ? String(e.code) : undefined,
    );
    expect(['42501', '23503']).toContain(code);
  });

  it('a fresh connection without a tenant set yields no rows (SQLSTATE 42704)', async () => {
    // Frische Verbindung: `app.tenant_id` ist nie gesetzt → current_setting ohne missing_ok scheitert.
    const fresh = await connectApp();
    try {
      await expect(fresh.query(`select note from order_item_notes`)).rejects.toMatchObject({
        code: '42704',
      });
    } finally {
      await closeQuietly(fresh);
    }
  });
});
