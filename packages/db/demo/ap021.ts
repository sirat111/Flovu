import { randomUUID } from 'node:crypto';
import { createMenuItem, createOrder, type CreateOrderInput } from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-021 (createOrder — Größen, Extras und Aufpreise je Größe). Zeigt auf der Konsole,
// in einfachen Worten, die drei Fälle der AP-Vorführung:
//  1) kleine Pizza mit extra Zwiebeln → der Aufpreis der KLEINEN Größe (100 ct, nicht 150 ct der großen)
//     fließt in die Position; line_total = (Grundpreis + Σ Aufpreis) × Menge ist nachrechenbar;
//  2) ein Getränk OHNE Größe mit einem Extra → der Aufpreis hängt an der Standardvariante (kein Sonderfall);
//  3) ein Extra ohne Aufpreissatz für die gewählte Größe → Ablehnung „price_missing" (kein stilles 0 €).
// Die Uhr wird hereingereicht (fester Dienstag 2026-10-06, 12:00 Europe/Berlin) — keine echte Wartezeit.
//
// Nur erfundene Daten. Der einzige DB-Zugang der Bestellung ist `withTenant` (Laufzeitrolle fluvo_app,
// Zeilen-Sicherheit aktiv; Karte/Extras nur lesbar). Das Anlegen des Restaurants samt Karte macht die
// Eigentümer-Rolle (fluvo_migrator) über den Kern-Befehl `createMenuItem` bzw. direkte Inserts für die
// Extras (ein Pflegebefehl für Optionen ist in dieser Scheibe bewusst nicht Teil des Umfangs).

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

const OWNER = `user:${randomUUID()}`;
// Dienstag 2026-10-06, 12:00 Europe/Berlin (CEST).
const NOON = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => NOON, newId: () => randomUUID() };

const RESET_TABLES = [
  'menu_option_variant_prices',
  'menu_options',
  'closures',
  'opening_hours',
  'delivery_zone_areas',
  'delivery_zones',
  'order_customer_details',
  'order_items',
  'order_counters',
  'orders',
  'menu_item_variants',
  'menu_items',
  'menu_categories',
  'menus',
  'event_dispatch',
  'order_events',
  'tenants',
];

function migratorClient(): Client {
  return new Client({
    host: process.env['PGHOST'] ?? 'localhost',
    port: Number(process.env['PGPORT'] ?? '5432'),
    database: process.env['PGDATABASE'] ?? 'fluvo_test',
    user: process.env['FLUVO_MIGRATOR_USER'] ?? 'fluvo_migrator',
    password: process.env['FLUVO_MIGRATOR_PASSWORD'] ?? '',
  });
}

async function resetAndMigrate(migrator: Client): Promise<void> {
  const tables = RESET_TABLES.map((t) => `"${t}"`).join(', ');
  await migrator.query(`drop table if exists ${tables} cascade`);
  await migrator.query(`drop schema if exists drizzle cascade`);
  await applyMigrations(migrator);
}

async function seedTenantAndCategory(
  migrator: Client,
): Promise<{ id: string; categoryId: string }> {
  const id = randomUUID();
  const menuId = randomUUID();
  const categoryId = randomUUID();
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [id]);
    await migrator.query(
      `insert into tenants (id, name, timezone) values ($1, 'Pizzeria Demo (erfunden)', 'Europe/Berlin')`,
      [id],
    );
    await migrator.query(`insert into menus (id, tenant_id) values ($1, $2)`, [menuId, id]);
    await migrator.query(
      `insert into menu_categories (id, tenant_id, menu_id, name) values ($1, $2, $3, 'Karte')`,
      [categoryId, id, menuId],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return { id, categoryId };
}

// Extras gibt es in dieser Scheibe nur als Stammdaten (nur SELECT für fluvo_app) — gepflegt über die
// Eigentümer-Rolle unter Tenant-Kontext, genau wie im echten Einrichten durch den Betreiber/Inhaber.
async function seedOption(
  migrator: Client,
  tenantId: string,
  itemId: string,
  name: string,
): Promise<string> {
  const optionId = randomUUID();
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into menu_options (id, tenant_id, item_id, name, sort_order) values ($1, $2, $3, $4, 0)`,
      [optionId, tenantId, itemId, name],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return optionId;
}

async function seedOptionPrice(
  migrator: Client,
  tenantId: string,
  row: { itemId: string; optionId: string; variantId: string; surchargeCents: number },
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await migrator.query(
      `insert into menu_option_variant_prices (id, tenant_id, item_id, option_id, variant_id, surcharge_cents)
         values ($1, $2, $3, $4, $5, $6)`,
      [randomUUID(), tenantId, row.itemId, row.optionId, row.variantId, row.surchargeCents],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

type ItemRow = {
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  quantity: number;
  unit_price_cents: number;
  tax_cents: number | null;
  line_total_cents: number;
  options_snapshot: ReadonlyArray<{ name: string; surcharge_cents: number }>;
};

async function showPosition(tenantId: string, orderId: string): Promise<void> {
  await withTenant(tenantId, async (tx) => {
    const res = await tx.execute<ItemRow>(
      sql`select item_name_snapshot, variant_name_snapshot, quantity, unit_price_cents,
                 tax_cents, line_total_cents, options_snapshot
            from order_items where order_id = ${orderId} order by position_no`,
    );
    for (const r of res.rows) {
      const extras =
        r.options_snapshot.length === 0
          ? '—'
          : r.options_snapshot
              .map((o) => `${o.name} (+${euro(Number(o.surcharge_cents))})`)
              .join(', ');
      const surchargeSum = r.options_snapshot.reduce((s, o) => s + Number(o.surcharge_cents), 0);
      const effective = Number(r.unit_price_cents) + surchargeSum;
      print(
        `   ${r.quantity} × ${r.item_name_snapshot}` +
          (r.variant_name_snapshot ? ` (${r.variant_name_snapshot})` : ''),
      );
      print(`   Extras: ${extras}`);
      print(
        `   Nachrechnung: (${euro(Number(r.unit_price_cents))} + ${euro(surchargeSum)}) × ${r.quantity} ` +
          `= ${euro(effective * Number(r.quantity))} → line_total ${euro(Number(r.line_total_cents))}` +
          ` (enthaltene USt ${euro(Number(r.tax_cents ?? 0))})`,
      );
    }
  });
}

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-021: createOrder (Größen, Extras und Aufpreise je Größe)');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (dazu: Extras und Aufpreise je Variante).');

    const restaurant = await seedTenantAndCategory(migrator);

    // Pizza mit zwei Größen; Extra „Zwiebeln" kostet je Größe UNTERSCHIEDLICH.
    const pizza = await withTenant(restaurant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: restaurant.categoryId,
          name: 'Pizza Margherita',
          tax_rate: 'standard',
          variants: [
            { name: 'klein', price_cents: 795 },
            { name: 'groß', price_cents: 995 },
          ],
        },
        deps,
      ),
    );
    if (!pizza.ok) throw new Error('Pizza konnte nicht angelegt werden');
    const klein = pizza.variantIds[0];
    const gross = pizza.variantIds[1];
    if (klein === undefined || gross === undefined) throw new Error('Pizza-Varianten fehlen');
    const zwiebeln = await seedOption(migrator, restaurant.id, pizza.itemId, 'extra Zwiebeln');
    await seedOptionPrice(migrator, restaurant.id, {
      itemId: pizza.itemId,
      optionId: zwiebeln,
      variantId: klein,
      surchargeCents: 100,
    });
    await seedOptionPrice(migrator, restaurant.id, {
      itemId: pizza.itemId,
      optionId: zwiebeln,
      variantId: gross,
      surchargeCents: 150,
    });
    // Ein Extra ohne Aufpreissatz für die kleine Größe (für Fall 3).
    const ohnePreis = await seedOption(migrator, restaurant.id, pizza.itemId, 'extra OhnePreis');

    // Getränk OHNE Größe: genau eine Standardvariante (default_price_cents). Extra „Eis" an der Standardvariante.
    const cola = await withTenant(restaurant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: restaurant.categoryId,
          name: 'Cola',
          tax_rate: 'standard',
          variants: [],
          default_price_cents: 300,
        },
        deps,
      ),
    );
    if (!cola.ok) throw new Error('Cola konnte nicht angelegt werden');
    const colaVariant = cola.variantIds[0];
    if (colaVariant === undefined) throw new Error('Cola-Standardvariante fehlt');
    const eis = await seedOption(migrator, restaurant.id, cola.itemId, 'extra Eis');
    await seedOptionPrice(migrator, restaurant.id, {
      itemId: cola.itemId,
      optionId: eis,
      variantId: colaVariant,
      surchargeCents: 50,
    });

    print('Testkarte: Pizza Margherita (klein 7,95 € / groß 9,95 €), Cola ohne Größe (3,00 €).');
    print('Extras: „extra Zwiebeln" (klein +1,00 € / groß +1,50 €), Cola „extra Eis" (+0,50 €).');

    const pickup = (variantId: string, optionIds: readonly string[], quantity: number) => {
      const input: CreateOrderInput = {
        order_type: 'pickup',
        channel: 'voice',
        actor: 'voice',
        idempotency_key: `call-${randomUUID()}`,
        items: [{ item_id: pizza.itemId, variant_id: variantId, quantity, option_ids: optionIds }],
        contact_name: 'Testkunde (erfunden)',
      };
      return input;
    };

    // --- 1) Kleine Pizza mit extra Zwiebeln ---
    print('\n1) Kleine Pizza mit extra Zwiebeln, 1 ×:');
    const case1 = await withTenant(restaurant.id, (tx) =>
      createOrder(tx, pickup(klein, [zwiebeln], 1), deps),
    );
    if (!case1.ok) throw new Error(`Fall 1 nicht angelegt: ${case1.error}`);
    print(`   [ok] Bestellnummer ${case1.order_number}, Status ${case1.status}`);
    print('   → Aufpreis der KLEINEN Größe (+1,00 €), nicht der großen (+1,50 €):');
    await showPosition(restaurant.id, case1.order_id);

    // --- 2) Getränk ohne Größe mit Extra (Standardvariante) ---
    print('\n2) Cola (ohne Größe) mit extra Eis, 2 ×:');
    const colaInput: CreateOrderInput = {
      order_type: 'pickup',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: `call-${randomUUID()}`,
      items: [{ item_id: cola.itemId, variant_id: colaVariant, quantity: 2, option_ids: [eis] }],
      contact_name: 'Testkunde (erfunden)',
    };
    const case2 = await withTenant(restaurant.id, (tx) => createOrder(tx, colaInput, deps));
    if (!case2.ok) throw new Error(`Fall 2 nicht angelegt: ${case2.error}`);
    print(`   [ok] Bestellnummer ${case2.order_number}, Status ${case2.status}`);
    print('   → Aufpreis hängt an der Standardvariante (kein Sonderfall):');
    await showPosition(restaurant.id, case2.order_id);

    // --- 3) Extra ohne Aufpreissatz für die gewählte Größe → price_missing ---
    print('\n3) Kleine Pizza mit „extra OhnePreis" (kein Satz für die kleine Größe):');
    const case3 = await withTenant(restaurant.id, (tx) =>
      createOrder(tx, pickup(klein, [ohnePreis], 1), deps),
    );
    print(
      !case3.ok && case3.error === 'price_missing'
        ? '   [ok] Antwort „price_missing" — kein stilles 0 €, nichts geschrieben.'
        : '   [FEHLER] Unerwartet: Bestellung ohne Aufpreissatz angelegt!',
    );

    const count = await withTenant(restaurant.id, async (tx) => {
      const res = await tx.execute<{ n: string }>(sql`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
    print(
      count === 2
        ? `\nEs gibt genau ${count} Bestellungen — die Ablehnung (Fall 3) hat nichts geschrieben.`
        : `\n[FEHLER] Unerwartet: ${count} Bestellungen statt 2.`,
    );

    print(`\n${'='.repeat(78)}\nVorführung abgeschlossen.`);
  } finally {
    await migrator.end().catch(() => {});
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    process.stderr.write(
      `Vorführung fehlgeschlagen: ${error instanceof Error ? error.message : 'unbekannt'}\n`,
    );
    process.exit(1);
  });
