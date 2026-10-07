import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectOrFail,
  newAppClient,
  newMigratorClient,
  runAsTenant,
} from './helpers/db-clients.js';
import {
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedVariant,
} from './helpers/seed-menu.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Zwei-Tenant-Test je neuer Options-Tabelle (Pflicht, Skill fluvo-multi-tenant) gegen echtes PostgreSQL
// als `fluvo_app`: A sieht nie Daten von B — Lesen UND Schreiben. `fluvo_app` darf diese Tabellen nur
// LESEN; der Schreibversuch scheitert ohnehin mit 42501 (Grants). Gesaet wird als Eigentuemer
// (`fluvo_migrator`) unter Tenant-Kontext (FORCE RLS). ROT aus dem richtigen Grund, solange Migration
// 0004 die Tabellen/RLS fehlen (seedOption/seedOptionVariantPrice scheitern dann im Setup).

interface SeededSide {
  readonly itemId: string;
  readonly optionId: string;
  readonly variantId: string;
}

async function seedSide(migrator: Client, tenantId: string): Promise<SeededSide> {
  const menuId = await seedMenu(migrator, tenantId);
  const categoryId = await seedCategory(migrator, tenantId, menuId);
  const itemId = await seedItem(migrator, tenantId, categoryId, { name: 'Pizza (erfunden)' });
  const variantId = await seedVariant(migrator, tenantId, itemId, {
    name: 'klein',
    priceCents: 795,
  });
  const optionId = await seedOption(migrator, tenantId, itemId, {
    name: 'extra Zwiebeln (erfunden)',
  });
  await seedOptionVariantPrice(migrator, tenantId, {
    itemId,
    optionId,
    variantId,
    surchargeCents: 100,
  });
  return { itemId, optionId, variantId };
}

describe('menu options tenant isolation (fluvo_app)', () => {
  let app: Client;
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let sideB: SeededSide;

  beforeAll(async () => {
    app = await connectOrFail(newAppClient());
    migrator = await connectOrFail(newMigratorClient());
    tenantA = await seedTenant(migrator, { name: 'Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria B (erfunden)' });
    await seedSide(migrator, tenantA.id);
    sideB = await seedSide(migrator, tenantB.id);
  });

  afterAll(async () => {
    if (app) await app.end().catch(() => {});
    if (migrator) await migrator.end().catch(() => {});
  });

  const COUNT = {
    menu_options: 'select count(*)::int as n from menu_options',
    menu_option_variant_prices: 'select count(*)::int as n from menu_option_variant_prices',
  } as const;

  it.each(Object.entries(COUNT))(
    'tenant A sees only its own rows in %s, never tenant B',
    async (_table, query) => {
      const a = await runAsTenant(app, tenantA.id, async () => {
        const res = await app.query<{ n: number }>(query);
        return res.rows[0]?.n ?? -1;
      });
      const b = await runAsTenant(app, tenantB.id, async () => {
        const res = await app.query<{ n: number }>(query);
        return res.rows[0]?.n ?? -1;
      });
      expect(a).toBe(1);
      expect(b).toBe(1);
    },
  );

  it("A cannot read B's option by id (single-row lookup returns nothing)", async () => {
    const found = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(`select id from menu_options where id = $1`, [sideB.optionId]);
      return res.rowCount;
    });
    expect(found).toBe(0);
  });

  it("A cannot read B's option price by id (single-row lookup returns nothing)", async () => {
    const found = await runAsTenant(app, tenantA.id, async () => {
      const res = await app.query(
        `select id from menu_option_variant_prices where option_id = $1`,
        [sideB.optionId],
      );
      return res.rowCount;
    });
    expect(found).toBe(0);
  });

  it('A cannot insert any option row for tenant B (read-only grants → 42501)', async () => {
    const attempts: ReadonlyArray<readonly [string, readonly unknown[]]> = [
      [
        `insert into menu_options (tenant_id, item_id, name) values ($1, $2, 'Schmuggel (erfunden)')`,
        [tenantB.id, sideB.itemId],
      ],
      [
        `insert into menu_option_variant_prices
           (tenant_id, item_id, option_id, variant_id, surcharge_cents)
         values ($1, $2, $3, $4, 100)`,
        [tenantB.id, sideB.itemId, sideB.optionId, sideB.variantId],
      ],
    ];
    for (const [query, params] of attempts) {
      await expect(
        runAsTenant(app, tenantA.id, () => app.query(query, params as unknown[])),
      ).rejects.toMatchObject({ code: '42501' });
    }
  });

  // Zwei-Tenant-Checkliste Punkt 4 (Nachbesserung Pruefrunde 1): OHNE gesetzten Tenant kommt KEINE
  // Zeile zurueck (current_setting ohne missing_ok). Beleg-Test, sofort gruen — die Policy existiert
  // seit Migration 0004; kein TDD-Fall. Beide Tabellen tragen Zeilen (beforeAll), damit die Policy
  // ueberhaupt ausgewertet wird (leere Tabelle → kein Fehler). Zwei praezise SQLSTATE wie im
  // bestehenden Muster (tenant-isolation.db.test.ts): frische Verbindung → 42704 (GUC nie gesetzt),
  // benutzte Verbindung → 22P02 (GUC als Leerstring, ''::uuid scheitert).
  async function readWithoutTenant(
    client: Client,
    table: string,
  ): Promise<{ rows: unknown; code: string | undefined }> {
    let rows: unknown;
    let code: string | undefined;
    try {
      // Tabellenname aus einer festen Testliste, kein Nutzer-Input (keine SQL-Injektion).
      const res = await client.query(`select * from ${table}`);
      rows = res.rows;
    } catch (error) {
      code = (error as { code?: string }).code;
    }
    return { rows, code };
  }

  const TABLES = ['menu_options', 'menu_option_variant_prices'] as const;

  it.each(TABLES)(
    'a fresh connection without any tenant GUC reads no row from %s (42704)',
    async (table) => {
      const fresh = await connectOrFail(newAppClient());
      try {
        const { rows, code } = await readWithoutTenant(fresh, table);
        expect(rows).toBeUndefined();
        expect(code).toBe('42704');
      } finally {
        await fresh.end().catch(() => {});
      }
    },
  );

  it.each(TABLES)(
    'a used connection whose tenant GUC expired reads no row from %s (22P02)',
    async (table) => {
      const used = await connectOrFail(newAppClient());
      try {
        // Einmal einen Tenant lokal setzen und die Transaktion beenden → der GUC bleibt als Leerstring.
        await runAsTenant(used, tenantA.id, async () => {});
        const { rows, code } = await readWithoutTenant(used, table);
        expect(rows).toBeUndefined();
        expect(code).toBe('22P02');
      } finally {
        await used.end().catch(() => {});
      }
    },
  );
});
