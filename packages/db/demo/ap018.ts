import { randomUUID } from 'node:crypto';
import {
  archiveMenuItem,
  createMenuItem,
  includedTax,
  listMenuForOrdering,
  priceLine,
  restoreMenuItem,
  updateMenuItem,
} from '@fluvo/core';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';
import { applyMigrations } from '../test/helpers/migrate.js';

// Vorführung zu AP-018 (Speisekarte und Preisrechnung). Zeigt auf der Konsole, in einfachen Worten:
// eine Testkarte wird angelegt; die Rechnung „2× Pizza klein" wird Zeile für Zeile in Cent UND Euro
// mit enthaltener Steuer gerechnet (nur vom Code, nie von Hand/KI); ein Preis wird geändert
// (protokolliert); eine fremde/unbekannte ID führt zu „not_found" (kein stiller Erfolg);
// Archivieren blendet aus, Wiederherstellen holt zurück, die Annahme darf NICHT wiederherstellen;
// Restaurant A sieht die Karte von B nicht.
//
// Nur erfundene Daten, keine echten Namen/Adressen/Telefonnummern. Preise/Archivieren laufen über die
// Kern-Befehle (@fluvo/core) mit hereingereichtem tx/Uhr/ID-Erzeuger; der einzige DB-Zugang ist
// `withTenant` (Laufzeitrolle fluvo_app, mit aktiver Zeilen-Sicherheit). Reset/Anlegen übernimmt die
// Eigentümer-Rolle (fluvo_migrator) — im echten Betrieb der Betreiber beim Einrichten.

const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

// Cent → „12,34 €" (deutsche Schreibweise). Reine Anzeige; gerechnet wird in ganzen Cent.
const euro = (cents: number): string => `${(cents / 100).toFixed(2).replace('.', ',')} €`;

const OWNER = `user:${randomUUID()}`;
const ANNAHME = `user:${randomUUID()}`;
const deps = { now: () => new Date(), newId: () => randomUUID() };

const RESET_TABLES = [
  'menu_item_variants',
  'menu_items',
  'menu_categories',
  'menus',
  'event_dispatch',
  'order_events',
  'tenants',
];

interface Restaurant {
  readonly id: string;
  readonly name: string;
  readonly categoryId: string;
}

function migratorClient(): Client {
  return new Client({
    host: process.env['PGHOST'] ?? 'localhost',
    port: Number(process.env['PGPORT'] ?? '5432'),
    database: process.env['PGDATABASE'] ?? 'fluvo_test',
    user: process.env['FLUVO_MIGRATOR_USER'] ?? 'fluvo_migrator',
    password: process.env['FLUVO_MIGRATOR_PASSWORD'] ?? '',
  });
}

async function asOwnerTenant(
  migrator: Client,
  tenantId: string,
  fn: () => Promise<void>,
): Promise<void> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    await fn();
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
}

async function resetAndMigrate(migrator: Client): Promise<void> {
  const tables = RESET_TABLES.map((t) => `"${t}"`).join(', ');
  await migrator.query(`drop table if exists ${tables} cascade`);
  await migrator.query(`drop schema if exists drizzle cascade`);
  await applyMigrations(migrator);
}

async function seedRestaurant(migrator: Client, name: string): Promise<Restaurant> {
  const id = randomUUID();
  const menuId = randomUUID();
  const categoryId = randomUUID();
  await asOwnerTenant(migrator, id, async () => {
    await migrator.query(
      `insert into tenants (id, name, timezone) values ($1, $2, 'Europe/Berlin')`,
      [id, name],
    );
    await migrator.query(`insert into menus (id, tenant_id) values ($1, $2)`, [menuId, id]);
    await migrator.query(
      `insert into menu_categories (id, tenant_id, menu_id, name) values ($1, $2, $3, 'Pizza')`,
      [categoryId, id, menuId],
    );
  });
  return { id, name, categoryId };
}

interface DisplayVariant {
  readonly id: string;
  readonly name: string;
  readonly price_cents: number;
}

async function variantsOf(tenantId: string, itemId: string): Promise<readonly DisplayVariant[]> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ id: string; name: string; price_cents: number }>(
      sql`select id, name, price_cents from menu_item_variants where item_id = ${itemId} order by sort_order`,
    );
    return res.rows.map((r) => ({ id: r.id, name: r.name, price_cents: Number(r.price_cents) }));
  });
}

async function main(): Promise<void> {
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-018: Speisekarte und Preisrechnung');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (mit Zeilen-Sicherheit und genauen Rechten).');

    const a = await seedRestaurant(migrator, 'Restaurant Nord (erfunden)');
    const b = await seedRestaurant(migrator, 'Restaurant Süd (erfunden)');
    print(`\nZwei Restaurants mit je eigener Karte angelegt:\n  A = ${a.name}\n  B = ${b.name}`);

    // --- A: Testkarte über die Kern-Befehle anlegen (nur der Inhaber darf das) ---
    const pizza = await withTenant(a.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: a.categoryId,
          name: 'Pizza Margherita',
          tax_rate: 'standard',
          allergens: ['gluten', 'milk'],
          variants: [
            { name: 'klein', price_cents: 795 },
            { name: 'groß', price_cents: 995 },
          ],
        },
        deps,
      ),
    );
    const cola = await withTenant(a.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: a.categoryId,
          name: 'Cola 0,33 l',
          tax_rate: 'reduced',
          variants: [],
          default_price_cents: 250,
        },
        deps,
      ),
    );
    if (!pizza.ok || !cola.ok) throw new Error('Testkarte konnte nicht angelegt werden');

    await withTenant(b.id, (tx) =>
      createMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          category_id: b.categoryId,
          name: 'Pizza Salami',
          tax_rate: 'standard',
          variants: [{ name: 'normal', price_cents: 890 }],
        },
        deps,
      ),
    );

    print('\n1) Testkarte von Restaurant A');
    await withTenant(a.id, async (tx) => {
      const items = await listMenuForOrdering(tx);
      for (const item of items) {
        const variants = await variantsOf(a.id, item.id);
        const sizes = variants.map((v) => `${v.name} ${euro(v.price_cents)}`).join(', ');
        print(`   - ${item.name}: ${sizes}`);
      }
    });

    // --- Rechnung „2× Pizza klein" Zeile für Zeile ---
    print('\n2) Rechnung „2× Pizza Margherita (klein)" — gerechnet nur vom Code');
    const kleinVariant = (await variantsOf(a.id, pizza.itemId)).find((v) => v.name === 'klein');
    if (kleinVariant === undefined) throw new Error('Variante klein fehlt');
    const quantity = 2;
    const lineTotal = priceLine(kleinVariant.price_cents, quantity);
    const lineTax = includedTax(lineTotal, 'standard');
    print(
      `   Pizza Margherita (klein)  ${quantity} × ${euro(kleinVariant.price_cents)}  =  ` +
        `${lineTotal} Cent  (${euro(lineTotal)})`,
    );
    print(`   davon enthaltene USt (19 %):  ${lineTax} Cent  (${euro(lineTax)})`);
    print(`   Warenwert gesamt:             ${lineTotal} Cent  (${euro(lineTotal)})`);

    // --- Preis ändern (nur Inhaber, protokolliert) ---
    print('\n3) Preis ändern (nur der Inhaber; jede Änderung wird protokolliert)');
    const update = await withTenant(a.id, (tx) =>
      updateMenuItem(
        tx,
        {
          role: 'owner',
          actor: OWNER,
          item_id: pizza.itemId,
          variant_prices: [{ variant_id: kleinVariant.id, price_cents: 850 }],
        },
        deps,
      ),
    );
    const neuerPreis = (await variantsOf(a.id, pizza.itemId)).find((v) => v.name === 'klein');
    print(
      update.ok && update.changed
        ? `   [ok] „klein" von ${euro(795)} auf ${euro(neuerPreis?.price_cents ?? 0)} geändert — Ereignis menu_item.price_changed geschrieben.`
        : '   [FEHLER] Unerwartet: die Preisänderung griff nicht!',
    );

    // --- Fremde/unbekannte ID: kein stiller Erfolg ---
    print('\n4) Unbekannte/fremde ID führt zu „not_found" (kein stiller Erfolg)');
    const fremd = await withTenant(a.id, (tx) =>
      archiveMenuItem(tx, { item_id: randomUUID(), role: 'owner', actor: OWNER }, deps),
    );
    print(
      !fremd.ok && fremd.error === 'not_found'
        ? '   [ok] Archivieren einer unbekannten ID → not_found, kein Ereignis.'
        : '   [FEHLER] Unerwartet: unbekannte ID lieferte keinen not_found!',
    );

    // --- Archivieren / Wiederherstellen ---
    print('\n5) „Entfernen" = Archivieren (Daten bleiben), Wiederherstellen nur durch den Inhaber');
    await withTenant(a.id, (tx) =>
      archiveMenuItem(tx, { item_id: cola.itemId, role: 'owner', actor: OWNER }, deps),
    );
    const afterArchive = await withTenant(a.id, (tx) => listMenuForOrdering(tx));
    print(
      `   Nach dem Archivieren von „Cola 0,33 l": Karte zeigt ${afterArchive.length} Artikel ` +
        `(${afterArchive.map((i) => i.name).join(', ')}).`,
    );

    const annahmeTry = await withTenant(a.id, (tx) =>
      restoreMenuItem(tx, { item_id: cola.itemId, role: 'annahme', actor: ANNAHME }, deps),
    );
    print(
      annahmeTry.ok
        ? '   [FEHLER] Unerwartet: die Annahme durfte wiederherstellen!'
        : '   [ok] Die Annahme darf NICHT wiederherstellen — abgelehnt (forbidden).',
    );

    await withTenant(a.id, (tx) =>
      restoreMenuItem(tx, { item_id: cola.itemId, role: 'owner', actor: OWNER }, deps),
    );
    const afterRestore = await withTenant(a.id, (tx) => listMenuForOrdering(tx));
    print(
      `   Nach dem Wiederherstellen durch den Inhaber: Karte zeigt ${afterRestore.length} Artikel ` +
        `(${afterRestore.map((i) => i.name).join(', ')}).`,
    );

    // --- Trennung der Restaurants ---
    print('\n6) Trennung der Restaurants (Zeilen-Sicherheit)');
    const seenByA = await withTenant(a.id, (tx) => listMenuForOrdering(tx));
    const seenByB = await withTenant(b.id, (tx) => listMenuForOrdering(tx));
    const aSeesSalami = seenByA.some((i) => i.name === 'Pizza Salami');
    print(`   A sieht: ${seenByA.map((i) => i.name).join(', ')}`);
    print(`   B sieht: ${seenByB.map((i) => i.name).join(', ')}`);
    print(
      !aSeesSalami
        ? '   [ok] Restaurant A sieht die Karte von B nicht.'
        : '   [FEHLER] Unerwartet: A sieht einen Artikel von B!',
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
