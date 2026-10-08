import { randomUUID } from 'node:crypto';
import {
  advanceOrder,
  cancelOrder,
  createMenuItem,
  createOrder,
  type AdvanceOrderInput,
  type CreateOrderInput,
} from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-022 (Zustandsmaschine und Endzustände). Zeigt auf der Konsole, in einfachen Worten:
//  1) drei Bestellungen werden bewusst beendet: geliefert, ohne Bezahlung beendet (erst OHNE Grund →
//     abgelehnt, dann mit Grund „nicht abgeholt"), storniert (Grund „Kunde hat abgesagt");
//  2) ein Rückwärts-Versuch (geliefert → übergeben) wird abgelehnt (invalid_transition);
//  3) ein Doppelklick auf „geliefert" ist wirkungslos (changed:false, kein zweites Ereignis);
//  4) am Ende: Schwund (ended_unpaid) und Storno (cancelled) sind GETRENNT gezählt.
// Die Uhr wird hereingereicht (fester Dienstag 2026-10-06, 12:00 Europe/Berlin) — keine echte Wartezeit.
//
// Nur erfundene Daten, keine Personendaten in Ereignissen. Der Bestell-/Übergangs-Zugang ist
// `withTenant` (Laufzeitrolle fluvo_app). Restaurant und Karte legt die Eigentümer-Rolle an.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

// Merkt sich, ob ein Schritt unerwartet lief. Am Ende führt das zu Exit-Code 1 (eine Vorführung, die
// still „fast" stimmt, ist kein Erfolg).
let demoFailed = false;
const mark = (ok: boolean): void => {
  if (!ok) demoFailed = true;
};

const OWNER = `user:${randomUUID()}`;
const ANNAHME = `user:${randomUUID()}`;
// Dienstag 2026-10-06, 12:00 Europe/Berlin (CEST).
const NOON = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => NOON, newId: () => randomUUID() };

const RESET_TABLES = [
  'business_day_closings',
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

// Zählt die Endzustands-Ereignisse je Art (Schwund vs. Storno getrennt).
async function countByType(tenantId: string): Promise<Record<string, number>> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ type: string; n: string }>(
      sql`select type, count(*)::text as n from order_events group by type`,
    );
    return Object.fromEntries(res.rows.map((r) => [r.type, Number(r.n)]));
  });
}

async function statusOf(tenantId: string, orderId: string): Promise<string> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ status: string }>(
      sql`select status from orders where id = ${orderId}`,
    );
    return res.rows[0]?.status ?? '—';
  });
}

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-022: Zustandsmaschine und Endzustände');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (dazu: Tagesabschluss-Tabelle, Status-Schreibrecht).');

    const restaurant = await seedTenantAndCategory(migrator);
    const pizza = await withTenant(restaurant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: restaurant.categoryId,
          name: 'Pizza Margherita',
          tax_rate: 'standard',
          variants: [{ name: 'normal', price_cents: 850 }],
        },
        deps,
      ),
    );
    if (!pizza.ok) throw new Error('Pizza konnte nicht angelegt werden');
    const variantId = pizza.variantIds[0];
    if (variantId === undefined) throw new Error('Pizza-Variante fehlt');

    const newOrder = async (): Promise<string> => {
      const input: CreateOrderInput = {
        order_type: 'takeaway',
        channel: 'manual',
        actor: ANNAHME,
        idempotency_key: `demo-${randomUUID()}`,
        items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 1 }],
      };
      const result = await withTenant(restaurant.id, (tx) => createOrder(tx, input, deps));
      if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
      print(`   angelegt: Bestellnummer ${result.order_number}, Status ${result.status}`);
      return result.order_id;
    };

    // --- 1a) geliefert ---
    print('\n1) Drei Bestellungen bewusst beenden');
    print('\n1a) Lieferung → „geliefert":');
    const delivered = await newOrder();
    const toDelivered: AdvanceOrderInput = {
      order_id: delivered,
      role: 'annahme',
      actor: ANNAHME,
      to: 'delivered',
    };
    const r1 = await withTenant(restaurant.id, (tx) => advanceOrder(tx, toDelivered, deps));
    mark(r1.ok);
    print(
      r1.ok
        ? `   [ok] jetzt „${await statusOf(restaurant.id, delivered)}" (Ereignis order.delivered)`
        : `   [FEHLER] ${r1.error}`,
    );

    // --- 1b) ohne Bezahlung beendet: erst ohne Grund (abgelehnt), dann mit Grund ---
    print('\n1b) Ohne Bezahlung beenden — erst OHNE Grund:');
    const unpaid = await newOrder();
    // `reason` ist am Schema optional; die Grund-Pflicht entscheidet der Befehl (checkEndReason).
    const withoutReason: AdvanceOrderInput = {
      order_id: unpaid,
      role: 'annahme',
      actor: ANNAHME,
      to: 'ended_unpaid',
    };
    const r2a = await withTenant(restaurant.id, (tx) => advanceOrder(tx, withoutReason, deps));
    mark(!r2a.ok && r2a.error === 'reason_required');
    print(
      !r2a.ok && r2a.error === 'reason_required'
        ? '   [ok] abgelehnt: „reason_required" — ohne Grund wird nichts beendet.'
        : '   [FEHLER] ohne Grund hätte abgelehnt werden müssen!',
    );
    print('   … jetzt mit Grund „nicht abgeholt":');
    const r2b = await withTenant(restaurant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: unpaid,
          role: 'annahme',
          actor: ANNAHME,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    mark(r2b.ok);
    print(
      r2b.ok
        ? `   [ok] jetzt „${await statusOf(restaurant.id, unpaid)}" (eigenes Ereignis order.ended_unpaid)`
        : `   [FEHLER] ${r2b.error}`,
    );

    // --- 1c) storniert ---
    print('\n1c) Storno (Grund „Kunde hat abgesagt"):');
    const cancelled = await newOrder();
    const r3 = await withTenant(restaurant.id, (tx) =>
      cancelOrder(
        tx,
        {
          order_id: cancelled,
          role: 'annahme',
          actor: ANNAHME,
          reason: 'kunde_abgesagt',
          payment_recorded: false,
        },
        deps,
      ),
    );
    mark(r3.ok);
    print(
      r3.ok
        ? `   [ok] jetzt „${await statusOf(restaurant.id, cancelled)}" (Ereignis order.cancelled)`
        : `   [FEHLER] ${r3.error}`,
    );

    // --- 2) Rückwärts-Versuch ---
    print('\n2) Rückwärts geht nicht: geliefert → „übergeben" versuchen:');
    const back = await withTenant(restaurant.id, (tx) =>
      advanceOrder(
        tx,
        { order_id: delivered, role: 'annahme', actor: ANNAHME, to: 'handed_over' },
        deps,
      ),
    );
    mark(!back.ok && back.error === 'invalid_transition');
    print(
      !back.ok && back.error === 'invalid_transition'
        ? `   [ok] abgelehnt: „invalid_transition" (von ${back.from} nach ${back.to}) — Endzustand bleibt.`
        : '   [FEHLER] Rückwärts-Übergang hätte abgelehnt werden müssen!',
    );

    // --- 3) Doppelklick ---
    print('\n3) Doppelklick auf „geliefert" (dieselbe Bestellung erneut):');
    const again = await withTenant(restaurant.id, (tx) => advanceOrder(tx, toDelivered, deps));
    mark(again.ok && again.changed === false);
    print(
      again.ok && again.changed === false
        ? '   [ok] wirkungslos: changed:false, kein zweites Ereignis.'
        : '   [FEHLER] Doppelklick hätte wirkungslos sein müssen!',
    );

    // --- 4) Schwund und Storno getrennt ---
    const counts = await countByType(restaurant.id);
    print('\n4) Getrennte Zählung am Ende:');
    print(`   Schwund (order.ended_unpaid): ${counts['order.ended_unpaid'] ?? 0}`);
    print(`   Storno  (order.cancelled):    ${counts['order.cancelled'] ?? 0}`);
    print(`   Lieferungen (order.delivered): ${counts['order.delivered'] ?? 0}`);
    // Die Zählung ist die eigentliche Zusage dieser Scheibe — nicht nur drucken, sondern prüfen
    // (Prüfrunde 2): genau 1 Schwund, 1 Storno, 1 Lieferung; der Doppelklick hat kein zweites
    // `order.delivered` erzeugt.
    mark((counts['order.ended_unpaid'] ?? 0) === 1);
    mark((counts['order.cancelled'] ?? 0) === 1);
    mark((counts['order.delivered'] ?? 0) === 1);
    if (demoFailed) print('   [FEHLER] Zählung weicht von 1/1/1 ab!');

    // Ein unerwarteter Schritt (oben mit [FEHLER] markiert) macht die ganze Vorführung ungültig.
    if (demoFailed) throw new Error('Mindestens ein Schritt der Vorführung ist fehlgeschlagen');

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
