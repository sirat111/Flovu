import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Zwei-Tenant-Test je neuer Bestell-Tabelle (Pflicht, Skill fluvo-multi-tenant) gegen echtes
// PostgreSQL als `fluvo_app`: A sieht nie Daten von B — Lesen UND Schreiben. Der WITH-CHECK der
// Policy verbietet, als A eine Zeile fuer B zu schreiben; der zusammengesetzte Fremdschluessel
// `(tenant_id, order_id)` verbietet, dass eine Position auf eine Bestellung eines FREMDEN Tenants
// zeigt. Je-Tenant-Zaehler: zwei Tenants duerfen dieselbe `order_number` tragen. Rot aus dem richtigen
// Grund, solange Migration 0002 die Tabellen/RLS/FKs nicht angelegt hat.
//
// Gesaet wird als Eigentuemer (`fluvo_migrator`) unter Tenant-Kontext (RLS bleibt aktiv, FORCE).
// Die Spaltenauswahl folgt dem Datenwoerterbuch (K5) und Plan architect-Entscheidung 4 (nur die in
// dieser Scheibe gesetzten NOT-NULL-Spalten).

interface SeededOrder {
  readonly orderId: string;
  readonly orderNumber: string;
}

async function seedOrder(
  migrator: Client,
  tenantId: string,
  orderNumber: string,
): Promise<SeededOrder> {
  const orderId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into orders
         (id, tenant_id, order_number, order_type, status, current_revision,
          business_date, channel, subtotal_cents, total_cents, created_at)
       values ($1, $2, $3, 'pickup', 'received', 1, '2026-10-06', 'manual', 795, 795, now())`,
      [orderId, tenantId, orderNumber],
    );
  });
  return { orderId, orderNumber };
}

describe('order tenant isolation via RLS (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let orderA: SeededOrder;
  let orderB: SeededOrder;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    // Je-Tenant-Zaehler: beide tragen bewusst DIESELBE Nummer '1' — zwei Tenants duerfen das.
    orderA = await seedOrder(migrator, tenantA.id, '1');
    orderB = await seedOrder(migrator, tenantB.id, '1');
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  it('two tenants may hold the same order_number (per-tenant counter)', () => {
    expect(orderA.orderNumber).toBe(orderB.orderNumber);
  });

  it('tenant A reads only its own orders, never B', async () => {
    const ids = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query<{ id: string }>(`select id from orders`);
      return res.rows.map((r) => r.id);
    });
    expect(ids).toContain(orderA.orderId);
    expect(ids).not.toContain(orderB.orderId);
  });

  it('single-row lookup of B by id returns nothing for A', async () => {
    const found = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(`select id from orders where id = $1`, [orderB.orderId]);
      return res.rowCount;
    });
    expect(found).toBe(0);
  });

  it('denies inserting an orders row for tenant B while acting as A (WITH CHECK, 42501)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into orders
             (id, tenant_id, order_number, order_type, status, current_revision,
              business_date, channel, subtotal_cents, total_cents, created_at)
           values ($1, $2, '999', 'pickup', 'received', 1, '2026-10-06', 'manual', 1, 1, now())`,
          [randomUUID(), tenantB.id],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it("updating tenant B's order while acting as A affects 0 rows and changes nothing", async () => {
    // GEAENDERT durch ADR 0022 (AP-023): `total_cents` ist jetzt eine aenderbare Projektionsspalte
    // (Fassungsmodell) — der frueher erwartete 42501 (kein UPDATE-Recht) greift hier nicht mehr.
    // Die Mandantentrennung liegt damit bei der RLS-Policy: ein UPDATE auf B's Zeile, waehrend A
    // aktiv ist, trifft 0 Zeilen (B ist fuer A unsichtbar) und aendert nichts. Das ist genau die
    // Zusage dieses Tests („affects 0 rows and changes nothing"). Eine echte Belegspalte (order_number)
    // bleibt daneben per Grant geschuetzt — siehe order-status-update-grants.db.test.ts (ADR 0022).
    const affected = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(`update orders set total_cents = 0 where id = $1`, [
        orderB.orderId,
      ]);
      return res.rowCount;
    });
    expect(affected).toBe(0);
    // B's Bestellung bleibt unveraendert (795).
    const bTotal = await runAsTenant(migrator, tenantB.id, async () => {
      const res = await migrator.query<{ total_cents: string | number }>(
        `select total_cents from orders where id = $1`,
        [orderB.orderId],
      );
      return Number(res.rows[0]?.total_cents ?? -1);
    });
    expect(bTotal).toBe(795);
  });

  it('composite FK forbids a position of A pointing at an order of B (23503)', async () => {
    await expect(
      runAsTenant(app, tenantA.id, () =>
        app.query(
          `insert into order_items
             (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
              quantity, unit_price_cents, tax_rate, line_total_cents)
           values ($1, $2, $3, 1, 1, 'Schmuggel (erfunden)', 1, 100, 'standard', 100)`,
          [randomUUID(), tenantA.id, orderB.orderId],
        ),
      ),
    ).rejects.toMatchObject({ code: '23503' });
  });

  // --- order_customer_details: Lesen UND Schreiben (Pruefrunde 1, Blocker) ---
  // GRUEN erwartet: RLS/Policy dieser Tabelle besteht bereits (Migration 0002). Lueckenschluss, kein
  // geaendertes Verhalten.
  it("tenant B never sees A's customer details, and cannot insert a row for tenant A", async () => {
    // A legt zu seiner Bestellung eine Personendaten-Zeile an (Eigentuemer unter A-Kontext, RLS aktiv).
    await runAsTenant(migrator, tenantA.id, () =>
      migrator.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name)
           values ($1, $2, 'Testkunde')
         on conflict (order_id) do update set contact_name = 'Testkunde'`,
        [orderA.orderId, tenantA.id],
      ),
    );
    // B sieht die Zeile von A nicht.
    const seenByB = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query<{ n: number }>(
        `select count(*)::int as n from order_customer_details where order_id = $1`,
        [orderA.orderId],
      );
      return res.rows[0]?.n ?? -1;
    });
    expect(seenByB).toBe(0);
    // B kann keine Zeile mit tenant_id von A einfuegen: WITH CHECK (42501) oder — bei unbekannter
    // order_id — der zusammengesetzte Fremdschluessel (23503). Beides ist eine harte Abweisung.
    const code = await runAsTenant(app, tenantB.id, () =>
      app.query(
        `insert into order_customer_details (order_id, tenant_id, contact_name)
           values ($1, $2, 'Schmuggel (erfunden)')`,
        [randomUUID(), tenantA.id],
      ),
    ).then(
      () => undefined,
      (e: unknown) => (e as { code?: string }).code,
    );
    expect(['42501', '23503']).toContain(code);
  });

  // --- order_counters: Lesen UND Schreiben (Pruefrunde 1, Blocker) ---
  it("tenant B never sees A's counter row, and B's update of A's counter affects 0 rows", async () => {
    // A hat einen Zaehlerstand (Eigentuemer unter A-Kontext gesetzt).
    await runAsTenant(migrator, tenantA.id, () =>
      migrator.query(
        `insert into order_counters (tenant_id, next_order_number) values ($1, 42)
         on conflict (tenant_id) do update set next_order_number = 42`,
        [tenantA.id],
      ),
    );
    // B sieht die Zaehlerzeile von A nicht.
    const seenByB = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query<{ n: number }>(
        `select count(*)::int as n from order_counters where tenant_id = $1`,
        [tenantA.id],
      );
      return res.rows[0]?.n ?? -1;
    });
    expect(seenByB).toBe(0);
    // fluvo_app darf order_counters zwar UPDATEN, aber RLS filtert A's Zeile fuer B aus → 0 Zeilen.
    const affected = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query(
        `update order_counters set next_order_number = 999 where tenant_id = $1`,
        [tenantA.id],
      );
      return res.rowCount;
    });
    expect(affected).toBe(0);
    // A's Zaehler bleibt unveraendert (42).
    const aValue = await runAsTenant(migrator, tenantA.id, async () => {
      const res = await migrator.query<{ next_order_number: string }>(
        `select next_order_number from order_counters where tenant_id = $1`,
        [tenantA.id],
      );
      return Number(res.rows[0]?.next_order_number ?? -1);
    });
    expect(aValue).toBe(42);
  });

  // --- order_items: Lesen UND Schreiben (Pruefrunde 1, Blocker) ---
  it("tenant B never reads A's order items, and cannot insert one for tenant A (42501)", async () => {
    // A legt eine Position zu seiner Bestellung an (Eigentuemer unter A-Kontext).
    await runAsTenant(migrator, tenantA.id, () =>
      migrator.query(
        `insert into order_items
           (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
            quantity, unit_price_cents, tax_rate, line_total_cents)
         values ($1, $2, $3, 1, 1, 'Pizza (erfunden)', 1, 795, 'standard', 795)`,
        [randomUUID(), tenantA.id, orderA.orderId],
      ),
    );
    // B liest die Positionen von A nicht.
    const seenByB = await runAsTenant(app, tenantB.id, async () => {
      const res = await app.query<{ n: number }>(
        `select count(*)::int as n from order_items where order_id = $1`,
        [orderA.orderId],
      );
      return res.rows[0]?.n ?? -1;
    });
    expect(seenByB).toBe(0);
    // B kann keine Position mit tenant_id von A einfuegen (WITH CHECK, 42501).
    await expect(
      runAsTenant(app, tenantB.id, () =>
        app.query(
          `insert into order_items
             (id, tenant_id, order_id, revision, position_no, item_name_snapshot,
              quantity, unit_price_cents, tax_rate, line_total_cents)
           values ($1, $2, $3, 1, 2, 'Schmuggel (erfunden)', 1, 100, 'standard', 100)`,
          [randomUUID(), tenantA.id, orderA.orderId],
        ),
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
