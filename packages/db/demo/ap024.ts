import { randomUUID } from 'node:crypto';
import {
  advanceOrder,
  beginShift,
  cancelOrder,
  closeBusinessDay,
  confirmSettlement,
  countEndReasonsByActor,
  createMenuItem,
  createOrder,
  recordCollection,
  settleShift,
  type BeginShiftResult,
  type CreateOrderResult,
} from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-024 (Abschluss je Mitarbeiter und Tagesabschluss, Tresen). Zeigt auf der Konsole:
//  1) zwei Mitarbeiter-Abschlüsse: M1 (Bargeld + Gutschein-Zeile + Anzahl ohne Bezahlung/Storno),
//     M2 (Bargeld); der Inhaber bestätigt jeden einzeln;
//  2) ein Tagesabschluss wird zuerst abgelehnt, weil noch eine fällige Bestellung offen ist
//     (Blocker-Liste sichtbar), danach — nach bewusstem Beenden — gelingt er;
//  3) ein Storno aus einem Endzustand NACH dem Tagesabschluss wird abgelehnt (day_closed).
// Die Uhr wird hereingereicht (fester Dienstag 2026-10-06, 12:00 Europe/Berlin) — keine echte Wartezeit.
//
// Nur erfundene Daten, keine Personendaten in Ereignissen (nur Actor-/IDs). Der Zugang ist `withTenant`
// (Laufzeitrolle fluvo_app). Restaurant und Karte legt die Eigentümer-Rolle an.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

let demoFailed = false;
const mark = (ok: boolean): void => {
  if (!ok) demoFailed = true;
};

const OWNER_ID = randomUUID();
const OWNER = `user:${OWNER_ID}`;
const M1_ID = randomUUID();
const M1 = `user:${M1_ID}`;
const M2_ID = randomUUID();
const M2 = `user:${M2_ID}`;
// Dienstag 2026-10-06, 12:00 Europe/Berlin (CEST) — innerhalb der Öffnungszeit 11:00–22:00.
const NOON = new Date('2026-10-06T10:00:00.000Z');
const deps = { now: () => NOON, newId: () => randomUUID() };
// Stückpreis 0,50 € — so lassen sich glatte Beträge über die Menge darstellen (kassiert = Bestellwert).
const PRICE = 50;

const RESET_TABLES = [
  'cash_settlement_confirmations',
  'cash_settlements',
  'order_collections',
  'staff_shifts',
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
      `insert into menu_categories (id, tenant_id, menu_id, name) values ($1, $2, $3, 'Karte')`,
      [categoryId, id, menuId],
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

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2)} €`;
}

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-024: Abschluss je Mitarbeiter und Tagesabschluss (Tresen)');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (dazu: staff_shifts, order_collections, cash_settlements,');
    print('cash_settlement_confirmations; business_day_closings jetzt mit INSERT-Grant).');

    const restaurant = await seedRestaurant(migrator);
    const item = await withTenant(restaurant.id, (tx) =>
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
    if (!item.ok) throw new Error(`Artikel nicht angelegt: ${item.error}`);
    const variantId = item.variantIds[0];
    if (variantId === undefined) throw new Error('Variante fehlt');

    // Legt eine Mitnehmen-Bestellung mit `quantity` Stück an (Bestellwert = quantity * 0,50 €).
    const makeOrder = async (quantity: number): Promise<string> => {
      const result = await withTenant<CreateOrderResult>(restaurant.id, (tx) =>
        createOrder(
          tx,
          {
            order_type: 'takeaway',
            channel: 'manual',
            actor: M1,
            idempotency_key: `demo-${randomUUID()}`,
            items: [{ item_id: item.itemId, variant_id: variantId, quantity }],
          },
          deps,
        ),
      );
      if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
      return result.order_id;
    };

    const openShift = async (userId: string, actor: string): Promise<string> => {
      const result = await withTenant<BeginShiftResult>(restaurant.id, (tx) =>
        beginShift(tx, { user_id: userId, device_id: null, actor }, deps),
      );
      if (!result.ok) throw new Error(`Schicht nicht eröffnet: ${result.error}`);
      return result.shift_id;
    };

    const collect = async (
      orderId: string,
      shiftId: string,
      userId: string,
      actor: string,
      cash: number,
      voucher: number,
    ): Promise<void> => {
      const result = await withTenant(restaurant.id, (tx) =>
        recordCollection(
          tx,
          {
            order_id: orderId,
            shift_id: shiftId,
            collected_by: userId,
            cash_cents: cash,
            voucher_cents: voucher,
            actor,
          },
          deps,
        ),
      );
      if (!result.ok) throw new Error(`Kassierung fehlgeschlagen: ${result.error}`);
    };

    // --- Schicht M1: zwei Kassierungen (bar + Gutschein), ein Ende ohne Bezahlung, ein Storno ---
    print(`\n${'-'.repeat(78)}\n1) Abschluss je Mitarbeiter`);
    const shiftM1 = await openShift(M1_ID, M1);
    await collect(await makeOrder(44), shiftM1, M1_ID, M1, 2200, 0); // bar 22,00 €
    await collect(await makeOrder(40), shiftM1, M1_ID, M1, 0, 2000); // Gutschein 20,00 €
    // Ein Ende ohne Bezahlung (nie abgeholt) und ein Storno — beide actor = M1.
    const endedByM1 = await makeOrder(1);
    await withTenant(restaurant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: endedByM1,
          role: 'annahme',
          actor: M1,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    const cancelledByM1 = await makeOrder(1);
    await withTenant(restaurant.id, (tx) =>
      cancelOrder(
        tx,
        { order_id: cancelledByM1, role: 'annahme', actor: M1, reason: 'kunde_abgesagt' },
        deps,
      ),
    );

    const settleM1 = await withTenant(restaurant.id, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftM1, reported_cash_cents: 2200, reported_by: M1_ID, actor: M1 },
        deps,
      ),
    );
    if (!settleM1.ok) throw new Error(`Abschluss M1 fehlgeschlagen: ${settleM1.error}`);
    const countsM1 = (
      await withTenant(restaurant.id, (tx) => countEndReasonsByActor(tx, '2026-10-06'))
    ).find((c) => c.actor === M1);
    mark(
      settleM1.expected_cash_cents === 2200 &&
        settleM1.expected_voucher_cents === 2000 &&
        settleM1.voucher_count === 1 &&
        countsM1?.ended_unpaid === 1 &&
        countsM1?.cancelled === 1,
    );
    print(
      `   M1: Bargeld-Soll ${euro(settleM1.expected_cash_cents)}, Gutschein-Zeile ` +
        `${settleM1.voucher_count} / ${euro(settleM1.expected_voucher_cents)}, ` +
        `ohne Bezahlung ${countsM1?.ended_unpaid ?? 0}, Storno ${countsM1?.cancelled ?? 0}.`,
    );

    // --- Schicht M2: eine Barkassierung ---
    const shiftM2 = await openShift(M2_ID, M2);
    await collect(await makeOrder(29), shiftM2, M2_ID, M2, 1450, 0); // bar 14,50 €
    const settleM2 = await withTenant(restaurant.id, (tx) =>
      settleShift(
        tx,
        { shift_id: shiftM2, reported_cash_cents: 1450, reported_by: M2_ID, actor: M2 },
        deps,
      ),
    );
    if (!settleM2.ok) throw new Error(`Abschluss M2 fehlgeschlagen: ${settleM2.error}`);
    mark(settleM2.expected_cash_cents === 1450 && settleM2.expected_voucher_cents === 0);
    print(`   M2: Bargeld-Soll ${euro(settleM2.expected_cash_cents)}.`);

    // --- Inhaber bestätigt jeden Abschluss einzeln ---
    for (const [label, settlementId] of [
      ['M1', settleM1.settlement_id],
      ['M2', settleM2.settlement_id],
    ] as const) {
      const confirmed = await withTenant(restaurant.id, (tx) =>
        confirmSettlement(
          tx,
          { settlement_id: settlementId, role: 'owner', actor: OWNER, confirmed_by: OWNER_ID },
          deps,
        ),
      );
      mark(confirmed.ok && confirmed.changed && !confirmed.self_confirmed);
      print(`   Inhaber bestätigt Abschluss ${label}: ${confirmed.ok ? 'bestätigt' : 'FEHLER'}.`);
    }

    // --- Tagesabschluss: zuerst abgelehnt (fällige Bestellung offen), dann erfolgreich ---
    print(`\n${'-'.repeat(78)}\n2) Tagesabschluss`);
    const stillOpen = await makeOrder(1); // heute fällig, bleibt in `received`
    const blocked = await withTenant(restaurant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: '2026-10-06', role: 'owner', actor: OWNER, closed_by: OWNER_ID },
        deps,
      ),
    );
    mark(!blocked.ok && blocked.error === 'day_not_closable');
    if (!blocked.ok && blocked.error === 'day_not_closable') {
      print(
        `   [ok] abgelehnt: „day_not_closable" — ${blocked.open_due_orders.length} fällige offene ` +
          `Bestellung(en), ${blocked.unsettled_shifts.length} offene Schicht(en), ` +
          `${blocked.unconfirmed_settlements.length} unbestätigte Abschlüsse.`,
      );
    } else {
      print('   [FEHLER] Tagesabschluss hätte abgelehnt werden müssen!');
    }

    // Aufräumen: die offene Bestellung bewusst beenden.
    await withTenant(restaurant.id, (tx) =>
      advanceOrder(
        tx,
        {
          order_id: stillOpen,
          role: 'annahme',
          actor: M1,
          to: 'ended_unpaid',
          reason: 'nicht_abgeholt',
        },
        deps,
      ),
    );
    const closed = await withTenant(restaurant.id, (tx) =>
      closeBusinessDay(
        tx,
        { business_date: '2026-10-06', role: 'owner', actor: OWNER, closed_by: OWNER_ID },
        deps,
      ),
    );
    mark(closed.ok && closed.changed);
    print(
      closed.ok
        ? `   [ok] Tag 2026-10-06 geschlossen (business_day_closings + Ereignis business_day.closed).`
        : '   [FEHLER] Tagesabschluss hätte gelingen müssen!',
    );

    // --- Storno aus einem Endzustand NACH dem Tagesabschluss: abgelehnt ---
    print(`\n${'-'.repeat(78)}\n3) Storno nach Tagesabschluss`);
    const handedOver = await withTenant(restaurant.id, async (tx) => {
      const res = await tx.execute<{ id: string }>(sql`
        select id from orders where status = 'handed_over' order by order_number limit 1
      `);
      return res.rows[0]?.id;
    });
    if (handedOver === undefined) throw new Error('keine handed_over-Bestellung gefunden');
    const afterClose = await withTenant(restaurant.id, (tx) =>
      cancelOrder(
        tx,
        { order_id: handedOver, role: 'owner', actor: OWNER, reason: 'reklamation' },
        deps,
      ),
    );
    mark(!afterClose.ok && afterClose.error === 'day_closed');
    print(
      !afterClose.ok && afterClose.error === 'day_closed'
        ? '   [ok] abgelehnt: „day_closed" — der Tag ist zu, spätere Kulanz läuft außerhalb des Systems.'
        : '   [FEHLER] Storno nach Tagesabschluss hätte abgelehnt werden müssen!',
    );

    if (demoFailed) throw new Error('Mindestens ein Schritt der Vorführung ist fehlgeschlagen');
    print(`\n${'='.repeat(78)}\nVorführung abgeschlossen.`);
  } finally {
    await migrator.end().catch(() => {});
  }
}

main().catch((error: unknown) => {
  print(`\n[FEHLER] ${error instanceof Error ? error.message : String(error)}`);
  process.exitCode = 1;
});
