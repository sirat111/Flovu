import { randomUUID } from 'node:crypto';
import { createMenuItem, createOrder } from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-019 (createOrder — Abholbestellung als dünnster Durchstich). Zeigt auf der
// Konsole, in einfachen Worten: eine Abholbestellung wird über den EINEN Kern-Befehl angelegt;
// Bestellnummer, Status „received", die eingefrorene Position (Text, Preis, Steuer) und genau ein
// Ereignis `order.created`, dessen Inhalt KEINEN Namen und KEINE Notiz trägt; ein zweiter Aufruf mit
// demselben Schlüssel liefert dieselbe Bestellung (keine doppelte); eine Mitnehmen-Bestellung ohne
// Angaben erzeugt keine Personendaten-Zeile; „momentan aus" wird als Ergebnis gemeldet, nicht geworfen.
//
// Nur erfundene Daten. Der einzige DB-Zugang der Bestellung ist `withTenant` (Laufzeitrolle fluvo_app,
// Zeilen-Sicherheit aktiv). Reset/Anlegen des Restaurants übernimmt die Eigentümer-Rolle
// (fluvo_migrator) — im echten Betrieb der Betreiber beim Einrichten.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};
const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

const OWNER = `user:${randomUUID()}`;
const ANNAHME = `user:${randomUUID()}`;
const deps = { now: () => new Date(), newId: () => randomUUID() };

const RESET_TABLES = [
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

async function seedRestaurant(migrator: Client): Promise<{ id: string; categoryId: string }> {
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
      `insert into menu_categories (id, tenant_id, menu_id, name) values ($1, $2, $3, 'Pizza')`,
      [categoryId, id, menuId],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return { id, categoryId };
}

type OrderRow = {
  order_number: string;
  status: string;
  order_type: string;
  channel: string;
  business_date: string;
  subtotal_cents: number;
  total_cents: number;
};
type ItemRow = {
  position_no: number;
  item_name_snapshot: string;
  variant_name_snapshot: string | null;
  quantity: number;
  unit_price_cents: number;
  tax_rate: string;
  tax_cents: number;
  line_total_cents: number;
};
type EventRow = { seq: string | number; type: string; actor: string; payload: unknown };
type CountRow = { n: string };

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-019: createOrder (Abholbestellung)');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (Bestellung, Positionen, Personendaten getrennt, Zähler).');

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
        deps,
      ),
    );
    const aus = await withTenant(restaurant.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: restaurant.categoryId,
          name: 'Tagesgericht (momentan aus)',
          tax_rate: 'standard',
          variants: [],
          default_price_cents: 1090,
        },
        deps,
      ),
    );
    if (!pizza.ok || !aus.ok) throw new Error('Testkarte konnte nicht angelegt werden');
    await withTenant(restaurant.id, (tx) =>
      tx.execute(sql`update menu_items set available = false where id = ${aus.itemId}`),
    );
    const klein = pizza.variantIds[0];
    if (klein === undefined) throw new Error('Variante klein fehlt');
    print('Testkarte: Pizza Margherita (klein 7,95 € / groß 9,95 €), Tagesgericht „momentan aus".');

    // --- 1) Abholbestellung über den einen Kern-Befehl ---
    print('\n1) Abholbestellung nach Anruf (Kanal voice) über createOrder');
    const key = `call-${randomUUID()}`;
    const first = await withTenant(restaurant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: key,
          items: [{ item_id: pizza.itemId, variant_id: klein, quantity: 2 }],
          contact_name: 'Testkunde (erfunden)',
          contact_phone: '+49 30 23125 111',
          note: 'Bitte an Tor 2 klingeln (erfunden)',
        },
        deps,
      ),
    );
    if (!first.ok) throw new Error(`Bestellung nicht angelegt: ${first.error}`);
    print(`   [ok] Bestellnummer ${first.order_number}, Status ${first.status}`);

    await withTenant(restaurant.id, async (tx) => {
      const order = await tx.execute<OrderRow>(
        sql`select order_number, status, order_type, channel, business_date::text as business_date,
                   subtotal_cents, total_cents from orders where id = ${first.order_id}`,
      );
      const o = order.rows[0];
      if (o === undefined) throw new Error('Bestellung nicht lesbar');
      print(
        `   Bestellung: Art ${o.order_type}, Kanal ${o.channel}, Geschäftstag ${o.business_date}, ` +
          `Warenwert ${euro(Number(o.subtotal_cents))}, Gesamt ${euro(Number(o.total_cents))} (keine Liefergebühr)`,
      );
      const items = await tx.execute<ItemRow>(
        sql`select position_no, item_name_snapshot, variant_name_snapshot, quantity, unit_price_cents,
                   tax_rate, tax_cents, line_total_cents
              from order_items where order_id = ${first.order_id} order by position_no`,
      );
      for (const i of items.rows) {
        print(
          `   Position ${i.position_no}: ${i.quantity} × ${i.item_name_snapshot} (${i.variant_name_snapshot ?? '—'}) ` +
            `à ${euro(Number(i.unit_price_cents))} = ${euro(Number(i.line_total_cents))}, ` +
            `Steuersatz ${i.tax_rate}, enthaltene USt ${euro(Number(i.tax_cents))} — eingefroren`,
        );
      }
      const events = await tx.execute<EventRow>(
        sql`select seq, type, actor, payload from order_events where order_id = ${first.order_id} order by seq`,
      );
      print(`   Ereignisse zur Bestellung: ${events.rows.length}`);
      for (const e of events.rows) {
        const payload = JSON.stringify(e.payload);
        const clean =
          !payload.includes('Testkunde') &&
          !payload.includes('Tor 2') &&
          !payload.includes('23125');
        print(`   seq ${e.seq} · ${e.type} · actor ${e.actor} · payload ${payload}`);
        print(
          clean
            ? '   [ok] Kein Name, keine Telefonnummer, keine Notiz im Ereignis.'
            : '   [FEHLER] Unerwartet: Personendaten im Ereignis!',
        );
      }
    });

    // --- 2) Zweiter Aufruf mit gleichem Schlüssel ---
    print('\n2) Zweiter Aufruf mit DEMSELBEN Schlüssel (z. B. Wiederholung nach Netzwechsel)');
    const second = await withTenant(restaurant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: key,
          items: [{ item_id: pizza.itemId, variant_id: klein, quantity: 2 }],
          contact_name: 'Testkunde (erfunden)',
        },
        deps,
      ),
    );
    const count = await withTenant(restaurant.id, async (tx) => {
      const res = await tx.execute<CountRow>(sql`select count(*)::text as n from orders`);
      return Number(res.rows[0]?.n ?? '0');
    });
    print(
      second.ok && second.order_id === first.order_id && count === 1
        ? `   [ok] Dieselbe Bestellung Nr. ${second.order_number} zurück — es gibt weiterhin genau ${count} Bestellung.`
        : '   [FEHLER] Unerwartet: zweite Bestellung oder andere Nummer!',
    );

    // --- 3) Mitnehmen ohne Angaben ---
    print('\n3) Mitnehmen am Tresen ohne Namen (Standard: Name freiwillig)');
    const takeaway = await withTenant(restaurant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'takeaway',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `tresen-${randomUUID()}`,
          items: [{ item_id: pizza.itemId, variant_id: klein, quantity: 1 }],
        },
        deps,
      ),
    );
    if (!takeaway.ok) throw new Error(`Mitnehmen nicht angelegt: ${takeaway.error}`);
    const details = await withTenant(restaurant.id, async (tx) => {
      const res = await tx.execute<CountRow>(
        sql`select count(*)::text as n from order_customer_details where order_id = ${takeaway.order_id}`,
      );
      return Number(res.rows[0]?.n ?? '0');
    });
    print(
      details === 0
        ? `   [ok] Bestellnummer ${takeaway.order_number} (fortlaufend), KEINE Personendaten-Zeile angelegt.`
        : '   [FEHLER] Unerwartet: Personendaten-Zeile ohne Angaben!',
    );

    // --- 4) Momentan aus ---
    print('\n4) Artikel „momentan aus" bestellen');
    const unavailable = await withTenant(restaurant.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'manual',
          actor: ANNAHME,
          idempotency_key: `aus-${randomUUID()}`,
          items: [{ item_id: aus.itemId, variant_id: aus.variantIds[0] ?? '', quantity: 1 }],
          contact_name: 'Testkunde (erfunden)',
        },
        deps,
      ),
    );
    print(
      !unavailable.ok && unavailable.error === 'item_unavailable'
        ? '   [ok] Antwort „item_unavailable" — kein Fehler geworfen, nichts geschrieben.'
        : '   [FEHLER] Unerwartet: Bestellung mit ausverkauftem Artikel angelegt!',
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
