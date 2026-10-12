import { randomUUID } from 'node:crypto';
import {
  amendOrder,
  beginShift,
  createMenuItem,
  createOrder,
  recordCollection,
  type AmendOrderInput,
  type BeginShiftResult,
  type CreateOrderInput,
} from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-023 (Bestellung ändern — Positionen, Bestellart, Fassungen). Zeigt auf der Konsole:
//  1) eine Lieferung wird angelegt (Fassung 1: 2 Pizzen, Liefergebühr im Gesamt);
//  2) eine Änderung wechselt Lieferung → Abholung UND tauscht eine Position (jetzt 3 Pizzen):
//     Fassung 2 entsteht, der Server rechnet neu — die Liefergebühr entfällt, Fassung 1 bleibt erhalten;
//  3) Fassung 1 und Fassung 2 stehen nebeneinander (order_revisions, append-only);
//  4) genau ein Ereignis order.amended trägt alte/neue Summe und alte/neue Fassung (personenfrei);
//  5) eine Änderung NACH erfasster Zahlung wird abgelehnt (not_amendable).
// Die Uhr wird hereingereicht (fester Dienstag 2026-10-06, 12:00 Europe/Berlin) — keine echte Wartezeit.
//
// Nur erfundene Daten, keine Personendaten in Ereignissen. Der Zugang ist `withTenant` (Laufzeitrolle
// fluvo_app). Restaurant, Karte und Liefergebiet legt die Eigentümer-Rolle an.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

let demoFailed = false;
const mark = (ok: boolean): void => {
  if (!ok) demoFailed = true;
};

const OWNER = `user:${randomUUID()}`;
const ANNAHME = `user:${randomUUID()}`;
// Dienstag 2026-10-06, 12:00 Europe/Berlin (CEST) — innerhalb der Öffnungszeit 11:00–22:00.
const NOON = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => NOON, newId: () => randomUUID() };
const PRICE = 850;
const POSTAL = '99901';

const RESET_TABLES = [
  'business_day_closings',
  'order_revisions',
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

// Restaurant + Karte + Liefergebiet (eine Zone, ein PLZ-Gebiet) + Öffnungszeit (Dienstag 11–22).
async function seedRestaurant(migrator: Client): Promise<{ id: string; categoryId: string }> {
  const id = randomUUID();
  const menuId = randomUUID();
  const categoryId = randomUUID();
  const zoneId = randomUUID();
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
    await migrator.query(
      `insert into delivery_zones (id, tenant_id, name, delivery_time_minutes, delivery_fee_cents, min_order_cents)
       values ($1, $2, 'Testviertel-Nord (erfunden)', 30, 250, 1500)`,
      [zoneId, id],
    );
    await migrator.query(
      `insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code, district)
       values ($1, $2, $3, $4, null)`,
      [randomUUID(), id, zoneId, POSTAL],
    );
    await migrator.query(
      `insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
       values ($1, $2, 2, '11:00', '22:00')`,
      [randomUUID(), id],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return { id, categoryId };
}

type RevisionRow = {
  revision: number;
  order_type: string;
  subtotal_cents: number;
  delivery_fee_cents: number | null;
  total_cents: number;
};

async function revisionsOf(tenantId: string, orderId: string): Promise<readonly RevisionRow[]> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{
      revision: string | number;
      order_type: string;
      subtotal_cents: string | number;
      delivery_fee_cents: string | number | null;
      total_cents: string | number;
    }>(sql`
      select revision, order_type, subtotal_cents, delivery_fee_cents, total_cents
        from order_revisions where order_id = ${orderId} order by revision
    `);
    return res.rows.map((r) => ({
      revision: Number(r.revision),
      order_type: r.order_type,
      subtotal_cents: Number(r.subtotal_cents),
      delivery_fee_cents: r.delivery_fee_cents === null ? null : Number(r.delivery_fee_cents),
      total_cents: Number(r.total_cents),
    }));
  });
}

async function positionsByRevision(
  tenantId: string,
  orderId: string,
): Promise<Map<number, number>> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ revision: string | number; n: string }>(sql`
      select revision, count(*)::text as n from order_items where order_id = ${orderId}
       group by revision order by revision
    `);
    return new Map(res.rows.map((r) => [Number(r.revision), Number(r.n)]));
  });
}

async function amendedEvent(
  tenantId: string,
  orderId: string,
): Promise<Record<string, unknown> | undefined> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ payload: Record<string, unknown> | null }>(sql`
      select payload from order_events where order_id = ${orderId} and type = 'order.amended'
      order by seq
    `);
    return res.rows[0]?.payload ?? undefined;
  });
}

function euro(cents: number | null): string {
  return cents === null ? '—' : `${(cents / 100).toFixed(2)} €`;
}

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-023: Bestellung ändern (Positionen, Bestellart, Fassungen)');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (dazu: order_revisions, erweiterte Spalten-Grants).');

    const restaurant = await seedRestaurant(migrator);
    const pizza = await withTenant(restaurant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: restaurant.categoryId,
          name: 'Pizza Margherita',
          tax_rate: 'standard',
          variants: [{ name: 'normal', price_cents: PRICE }],
        },
        deps,
      ),
    );
    if (!pizza.ok) throw new Error('Pizza konnte nicht angelegt werden');
    const variantId = pizza.variantIds[0];
    if (variantId === undefined) throw new Error('Pizza-Variante fehlt');

    // --- 1) Lieferung anlegen (Fassung 1) ---
    print('\n1) Lieferung anlegen (2 Pizzen, Adresse in Zone-Nord):');
    const createInput: CreateOrderInput = {
      order_type: 'delivery',
      channel: 'manual',
      actor: ANNAHME,
      idempotency_key: `demo-create-${randomUUID()}`,
      items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 2 }],
      contact_name: 'Testkunde (erfunden)',
      delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: POSTAL },
    };
    const created = await withTenant(restaurant.id, (tx) => createOrder(tx, createInput, deps));
    if (!created.ok) throw new Error(`Bestellung nicht angelegt: ${created.error}`);
    const orderId = created.order_id;
    print(`   angelegt: Bestellnummer ${created.order_number}, Status ${created.status}`);

    // --- 2) Ändern: Lieferung → Abholung UND Position tauschen (jetzt 3 Pizzen) ---
    print('\n2) Ändern: Lieferung → Abholung und eine Position mehr (3 Pizzen):');
    const amendInput: AmendOrderInput = {
      order_id: orderId,
      role: 'annahme',
      actor: ANNAHME,
      idempotency_key: `demo-amend-${randomUUID()}`,
      order_type: 'pickup',
      items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 3 }],
    };
    const amended = await withTenant(restaurant.id, (tx) => amendOrder(tx, amendInput, deps));
    mark(amended.ok && amended.revision === 2 && amended.status === 'received' && amended.changed);
    print(
      amended.ok
        ? `   [ok] Fassung ${amended.revision}, Status ${amended.status}, geändert: ${amended.changed}`
        : `   [FEHLER] ${amended.error}`,
    );

    // --- 3) Fassung 1 und Fassung 2 nebeneinander ---
    const revisions = await revisionsOf(restaurant.id, orderId);
    const positions = await positionsByRevision(restaurant.id, orderId);
    print('\n3) Fassungen nebeneinander (order_revisions, append-only):');
    for (const r of revisions) {
      print(
        `   Fassung ${r.revision}: ${r.order_type}, ${positions.get(r.revision) ?? 0} Position(en), ` +
          `Warenwert ${euro(r.subtotal_cents)}, Gebühr ${euro(r.delivery_fee_cents)}, Gesamt ${euro(r.total_cents)}`,
      );
    }
    const rev1 = revisions.find((r) => r.revision === 1);
    const rev2 = revisions.find((r) => r.revision === 2);
    // Fassung 1 bleibt (Lieferung, mit Gebühr); Fassung 2 ist Abholung OHNE Gebühr, Gesamt == Warenwert.
    mark(rev1?.order_type === 'delivery' && rev1?.delivery_fee_cents === 250);
    mark(rev1?.total_cents === 2 * PRICE + 250);
    mark(rev2?.order_type === 'pickup' && rev2?.delivery_fee_cents === null);
    mark(rev2?.total_cents === 3 * PRICE && rev2?.subtotal_cents === 3 * PRICE);
    mark((positions.get(1) ?? 0) === 1 && (positions.get(2) ?? 0) === 1);

    // --- 4) Ereignis order.amended mit alter/neuer Summe und Fassung (personenfrei) ---
    const payload = await amendedEvent(restaurant.id, orderId);
    print('\n4) Ereignis order.amended (personenfrei: nur Fassungen und Summen):');
    print(`   ${JSON.stringify(payload ?? {})}`);
    mark(
      payload !== undefined &&
        payload['from_revision'] === 1 &&
        payload['to_revision'] === 2 &&
        payload['from_total_cents'] === 2 * PRICE + 250 &&
        payload['to_total_cents'] === 3 * PRICE,
    );
    // Keine Personendaten im Ereignis.
    mark(
      payload !== undefined &&
        !('delivery_street' in payload) &&
        !('contact_name' in payload) &&
        !('note' in payload),
    );

    // --- 5) Unter den Mindestbestellwert ändern: Warnung, aber gespeichert ---
    print('\n5) Lieferung unter den Mindestbestellwert ändern (2 → 1 Pizza, Mindestwert 15,00 €):');
    const minOrder = await withTenant(restaurant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'delivery',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `demo-min-${randomUUID()}`,
          items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 2 }],
          contact_name: 'Testkunde (erfunden)',
          delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: POSTAL },
        },
        deps,
      ),
    );
    if (!minOrder.ok) throw new Error(`Bestellung nicht angelegt: ${minOrder.error}`);
    const belowMin = await withTenant(restaurant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: minOrder.order_id,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `demo-min-op-${randomUUID()}`,
          // Eine Pizza (8,50 €) liegt unter dem Mindestbestellwert der Zone (15,00 €).
          items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    const belowMinWarned =
      belowMin.ok && belowMin.changed && belowMin.warnings.includes('below_minimum_order');
    mark(belowMinWarned);
    print(
      belowMin.ok
        ? `   [ok] gespeichert (Fassung ${belowMin.revision}), Warnungen: [${belowMin.warnings.join(', ')}] — nicht abgelehnt.`
        : `   [FEHLER] ${belowMin.error}`,
    );
    if (!belowMinWarned && belowMin.ok) {
      print('   [FEHLER] Warnung below_minimum_order hätte erscheinen müssen!');
    }

    // --- 6) Änderung nach erfasster Zahlung wird abgelehnt ---
    print('\n6) Änderung NACH erfasster Zahlung (bezahltes Mitnehmen) — wird abgelehnt:');
    const paidOrder = await withTenant(restaurant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `demo-paid-${randomUUID()}`,
          items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!paidOrder.ok) throw new Error(`Bestellung nicht angelegt: ${paidOrder.error}`);
    // B3 (ADR 0023): „bezahlt" = „kassiert". Eine Kassierung führt die Bestellung nach handed_over;
    // der Zahlungsstand wird aus order_collections abgeleitet (kein Client-Flag mehr).
    const demoCollector = randomUUID();
    const demoShift = await withTenant<BeginShiftResult>(restaurant.id, (tx) =>
      beginShift(tx, { user_id: demoCollector, device_id: null, actor: ANNAHME }, deps),
    );
    if (!demoShift.ok) throw new Error(`Schicht nicht eröffnet: ${demoShift.error}`);
    const paidCollection = await withTenant(restaurant.id, (tx) =>
      recordCollection(
        tx,
        {
          order_id: paidOrder.order_id,
          shift_id: demoShift.shift_id,
          collected_by: demoCollector,
          cash_cents: 1000,
          voucher_cents: 0,
          actor: ANNAHME,
        },
        deps,
      ),
    );
    if (!paidCollection.ok) throw new Error(`Kassierung fehlgeschlagen: ${paidCollection.error}`);
    const afterPay = await withTenant(restaurant.id, (tx) =>
      amendOrder(
        tx,
        {
          order_id: paidOrder.order_id,
          role: 'annahme',
          actor: ANNAHME,
          idempotency_key: `demo-afterpay-${randomUUID()}`,
          items: [{ item_id: pizza.itemId, variant_id: variantId, quantity: 2 }],
        },
        deps,
      ),
    );
    mark(!afterPay.ok && afterPay.error === 'not_amendable');
    print(
      !afterPay.ok && afterPay.error === 'not_amendable'
        ? '   [ok] abgelehnt: „not_amendable" — nach erfasster Zahlung geht nur Storno + Neuanlage.'
        : '   [FEHLER] Änderung nach Zahlung hätte abgelehnt werden müssen!',
    );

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
