import { randomUUID } from 'node:crypto';
import { createMenuItem, createOrder, type CreateOrderInput } from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-020 (createOrder — Lieferung mit Zone, Mindestbestellwert und Öffnungszeit).
// Zeigt auf der Konsole, in einfachen Worten, die vier Fälle der AP-Vorführung:
//  1) Lieferung in der Zone: Zone, Liefergebühr in der Gesamtsumme, Lieferzeit der Zone;
//  2) Adresse außerhalb jeder Zone → Ablehnung „outside_delivery_area";
//  3) Warenwert unter dem Mindestbestellwert → Ablehnung „below_minimum_order" — die Gebühr zählt
//     NICHT mit (7,95 + 2,50 läge über 10,00, der Warenwert 7,95 nicht);
//  4) Anruf vor der Öffnung → Ablehnung „closed".
// Die Uhr wird hereingereicht (fester Dienstag 2026-10-06, 12:00 bzw. 08:00 Europe/Berlin) — keine
// echte Wartezeit, kein Abhängen von der Systemzeit.
//
// Nur erfundene Daten (Teststraße, erfundene PLZ). Der einzige DB-Zugang der Bestellung ist
// `withTenant` (Laufzeitrolle fluvo_app, Zeilen-Sicherheit aktiv; Stammdaten nur lesbar).
// Reset/Anlegen des Restaurants samt Zone und Öffnungszeiten übernimmt die Eigentümer-Rolle
// (fluvo_migrator) — im echten Betrieb der Betreiber/Inhaber beim Einrichten.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

const OWNER = `user:${randomUUID()}`;
// Dienstag 2026-10-06, 12:00 Europe/Berlin (CEST) — im Fenster 11:00–22:00.
const NOON = new Date('2026-10-06T10:00:00.000Z');
// Dienstag 2026-10-06, 08:00 Europe/Berlin — vor der Öffnung.
const EARLY = new Date('2026-10-06T06:00:00.000Z');
const depsNoon = { now: () => NOON, newId: () => randomUUID() };
const depsEarly = { now: () => EARLY, newId: () => randomUUID() };

const ZONE_POSTAL = '99901';
const OUTSIDE_POSTAL = '99999';

const RESET_TABLES = [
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

async function seedRestaurant(
  migrator: Client,
): Promise<{ id: string; categoryId: string; zoneId: string }> {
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
      `insert into menu_categories (id, tenant_id, menu_id, name) values ($1, $2, $3, 'Pizza')`,
      [categoryId, id, menuId],
    );
    // Zone „Testviertel-Nord": 30 Minuten, Gebühr 2,50 €, Mindestbestellwert 10,00 € — nur PLZ 99901.
    await migrator.query(
      `insert into delivery_zones (id, tenant_id, name, delivery_time_minutes, delivery_fee_cents, min_order_cents)
         values ($1, $2, 'Testviertel-Nord (erfunden)', 30, 250, 1000)`,
      [zoneId, id],
    );
    await migrator.query(
      `insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code, district)
         values ($1, $2, $3, $4, null)`,
      [randomUUID(), id, zoneId, ZONE_POSTAL],
    );
    // Dienstag (weekday 2): 11:00–22:00.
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
  return { id, categoryId, zoneId };
}

type OrderRow = {
  order_number: string;
  status: string;
  order_type: string;
  business_date: string;
  subtotal_cents: number;
  delivery_fee_cents: number | null;
  total_cents: number;
  zone_name: string | null;
  delivery_time_minutes: number | null;
};
type DetailsRow = {
  delivery_street: string | null;
  delivery_house_number: string | null;
  delivery_postal_code: string | null;
};
type EventRow = { seq: string | number; type: string; payload: unknown };
type CountRow = { n: string };

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print(
      'fluvo — Vorführung AP-020: createOrder (Lieferung mit Zone, Mindestbestellwert, Öffnungszeit)',
    );
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (dazu: Lieferzonen, PLZ-Sätze, Öffnungszeiten, Ausnahmen).');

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
          variants: [
            { name: 'klein', price_cents: 795 },
            { name: 'groß', price_cents: 995 },
          ],
        },
        depsNoon,
      ),
    );
    if (!pizza.ok) throw new Error('Testkarte konnte nicht angelegt werden');
    const klein = pizza.variantIds[0];
    const gross = pizza.variantIds[1];
    if (klein === undefined || gross === undefined) throw new Error('Varianten fehlen');
    print('Testkarte: Pizza Margherita (klein 7,95 € / groß 9,95 €).');
    print(
      `Zone „Testviertel-Nord" (PLZ ${ZONE_POSTAL}): Lieferzeit 30 Min, Gebühr 2,50 €, Mindestbestellwert 10,00 €.`,
    );
    print('Öffnungszeit: Dienstag 11:00–22:00. Uhr der Vorführung: Dienstag 2026-10-06.');

    const deliveryInput = (
      postalCode: string,
      variantId: string,
      quantity: number,
    ): CreateOrderInput => ({
      order_type: 'delivery',
      channel: 'voice',
      actor: 'voice',
      idempotency_key: `call-${randomUUID()}`,
      items: [{ item_id: pizza.itemId, variant_id: variantId, quantity }],
      contact_name: 'Testkunde (erfunden)',
      contact_phone: '+49 30 23125 111',
      delivery_address: { street: 'Teststraße', house_number: '7a', postal_code: postalCode },
    });

    // --- 1) Lieferung in der Zone ---
    print('\n1) Lieferung in der Zone, 12:00 Uhr: 2 × Pizza klein (Warenwert 15,90 €)');
    const inZone = await withTenant(restaurant.id, (tx) =>
      createOrder(tx, deliveryInput(ZONE_POSTAL, klein, 2), depsNoon),
    );
    if (!inZone.ok) throw new Error(`Lieferung nicht angelegt: ${inZone.error}`);
    print(`   [ok] Bestellnummer ${inZone.order_number}, Status ${inZone.status}`);
    await withTenant(restaurant.id, async (tx) => {
      const order = await tx.execute<OrderRow>(
        sql`select o.order_number, o.status, o.order_type, o.business_date::text as business_date,
                   o.subtotal_cents, o.delivery_fee_cents, o.total_cents,
                   z.name as zone_name, z.delivery_time_minutes
              from orders o
              left join delivery_zones z on z.id = o.delivery_zone_id and z.tenant_id = o.tenant_id
             where o.id = ${inZone.order_id}`,
      );
      const o = order.rows[0];
      if (o === undefined) throw new Error('Bestellung nicht lesbar');
      print(
        `   Zone „${o.zone_name ?? '—'}", Lieferzeit ca. ${o.delivery_time_minutes ?? '—'} Min, Geschäftstag ${o.business_date}`,
      );
      print(
        `   Warenwert ${euro(Number(o.subtotal_cents))} + Liefergebühr ${euro(Number(o.delivery_fee_cents ?? 0))} ` +
          `= Gesamt ${euro(Number(o.total_cents))}`,
      );
      const details = await tx.execute<DetailsRow>(
        sql`select delivery_street, delivery_house_number, delivery_postal_code
              from order_customer_details where order_id = ${inZone.order_id}`,
      );
      const d = details.rows[0];
      print(
        d === undefined
          ? '   [FEHLER] Unerwartet: keine Adresse gespeichert!'
          : `   Adresse eingefroren (nur in den Personendaten): ${d.delivery_street} ${d.delivery_house_number}, ${d.delivery_postal_code}`,
      );
      const events = await tx.execute<EventRow>(
        sql`select seq, type, payload from order_events where order_id = ${inZone.order_id} order by seq`,
      );
      for (const e of events.rows) {
        const payload = JSON.stringify(e.payload);
        const clean =
          !payload.includes('Teststraße') &&
          !payload.includes(ZONE_POSTAL) &&
          !payload.includes('Testkunde');
        print(`   Ereignis seq ${e.seq} · ${e.type} · payload ${payload}`);
        print(
          clean
            ? '   [ok] Keine Adresse, keine PLZ, kein Name im Ereignis.'
            : '   [FEHLER] Unerwartet: Personendaten im Ereignis!',
        );
      }
    });

    // --- 2) Außerhalb ---
    print(`\n2) Adresse außerhalb jeder Zone (PLZ ${OUTSIDE_POSTAL}), 12:00 Uhr`);
    const outside = await withTenant(restaurant.id, (tx) =>
      createOrder(tx, deliveryInput(OUTSIDE_POSTAL, klein, 2), depsNoon),
    );
    print(
      !outside.ok && outside.error === 'outside_delivery_area'
        ? '   [ok] Antwort „outside_delivery_area" — kein Fehler geworfen, nichts geschrieben.'
        : '   [FEHLER] Unerwartet: Bestellung außerhalb der Zone angelegt!',
    );

    // --- 3) Unter Mindestbestellwert ---
    print('\n3) In der Zone, aber nur 1 × Pizza klein (Warenwert 7,95 € < 10,00 €), 12:00 Uhr');
    const belowMin = await withTenant(restaurant.id, (tx) =>
      createOrder(tx, deliveryInput(ZONE_POSTAL, klein, 1), depsNoon),
    );
    print(
      !belowMin.ok && belowMin.error === 'below_minimum_order'
        ? '   [ok] Antwort „below_minimum_order" — die Gebühr (2,50 €) zählt nicht mit: 7,95 + 2,50 wäre über 10,00, der Warenwert nicht.'
        : '   [FEHLER] Unerwartet: Bestellung unter Mindestbestellwert angelegt!',
    );

    // --- 4) Außerhalb der Öffnungszeit ---
    print('\n4) In der Zone, 2 × Pizza klein, aber um 08:00 Uhr (Öffnung 11:00)');
    const closed = await withTenant(restaurant.id, (tx) =>
      createOrder(tx, deliveryInput(ZONE_POSTAL, klein, 2), depsEarly),
    );
    print(
      !closed.ok && closed.error === 'closed'
        ? '   [ok] Antwort „closed" — Zeit in der Zeitzone des Restaurants geprüft, Uhr hereingereicht.'
        : '   [FEHLER] Unerwartet: Bestellung außerhalb der Öffnungszeit angelegt!',
    );

    const count = await withTenant(restaurant.id, async (tx) => {
      const res = await tx.execute<CountRow>(sql`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
    print(
      count === 1
        ? `\nEs gibt genau ${count} Bestellung — die drei Ablehnungen haben nichts geschrieben.`
        : `\n[FEHLER] Unerwartet: ${count} Bestellungen statt 1.`,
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
