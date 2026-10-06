import { randomUUID } from 'node:crypto';
import { readFile, readdir } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sql } from 'drizzle-orm';
import { Client } from 'pg';
import { appendOrderEvent, withTenant } from '../src/index.js';
import { assertLocalTestDatabase } from '../test/helpers/assert-local-db.js';

// Vorfuehrung zu AP-017 (Mandanten-Wände und unveränderliches Event-Log). Zeigt auf der Konsole,
// in einfachen Worten: zwei Restaurants in EINER Datenbank sehen sich nicht; das Ereignisprotokoll
// lässt sich nicht ändern oder löschen; die laufende Nummer je Bestellung ist lückenlos.
//
// Nur erfundene Daten, keine echten Namen/Adressen/Telefonnummern. Lesen/Schreiben laufen über den
// einzigen Datenbank-Zugang `withTenant` (Laufzeitrolle fluvo_app, mit aktiver Zeilen-Sicherheit).
// Das Anlegen der Restaurants und der Tabellen übernimmt die Eigentümer-Rolle (fluvo_migrator) —
// im echten Betrieb macht das der Betreiber beim Einrichten; `pg` ist hier erlaubt (Teil von packages/db).

// Ausgabe über die stdout-Schnittstelle (kein strukturierter Logger — dies ist ein Konsolen-Demo).
const print = (text: string): void => {
  process.stdout.write(`${text}\n`);
};

// Der Name der Protokolltabelle steht in einer Variablen: die Änder-/Lösch-Versuche unten sollen
// nachweislich scheitern (Append-only-Regel), nicht die Regel brechen.
const EVENTS_TABLE = 'order_events';

const MIGRATIONS_DIR = fileURLToPath(new URL('../migrations', import.meta.url));

interface Restaurant {
  readonly id: string;
  readonly name: string;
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

async function resetAndMigrate(migrator: Client): Promise<void> {
  // Alle fluvo-Tabellen (inkl. der Karten-Tabellen ab AP-018) und das Migrations-Ledger verwerfen,
  // damit die Vorführung deterministisch von vorn aufbaut — auch nach einem Lauf von demo:ap018.
  const tables = [
    'menu_item_variants',
    'menu_items',
    'menu_categories',
    'menus',
    'event_dispatch',
    'order_events',
    'tenants',
  ]
    .map((t) => `"${t}"`)
    .join(', ');
  await migrator.query(`drop table if exists ${tables} cascade`);
  await migrator.query(`drop schema if exists drizzle cascade`);
  const files = (await readdir(MIGRATIONS_DIR)).filter((f) => f.endsWith('.sql')).sort();
  for (const file of files) {
    const text = await readFile(path.join(MIGRATIONS_DIR, file), 'utf8');
    await migrator.query(text);
  }
}

async function seedRestaurant(migrator: Client, name: string): Promise<Restaurant> {
  const id = randomUUID();
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [id]);
    await migrator.query(
      `insert into tenants (id, name, timezone) values ($1, $2, 'Europe/Berlin')`,
      [id, name],
    );
    await migrator.query('commit');
  } catch (error) {
    await migrator.query('rollback').catch(() => {});
    throw error;
  }
  return { id, name };
}

async function countEvents(tenantId: string): Promise<number> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ n: string }>(sql`select count(*)::text as n from order_events`);
    return Number(res.rows[0]?.n ?? '0');
  });
}

async function main(): Promise<void> {
  // Schutz: Die Vorführung droppt/legt Tabellen neu an — nur auf lokaler Entwicklungs-/Test-DB.
  assertLocalTestDatabase({ PGHOST: process.env['PGHOST'], PGDATABASE: process.env['PGDATABASE'] });
  const migrator = migratorClient();
  await migrator.connect();
  try {
    print('fluvo — Vorführung AP-017: Mandanten-Wände und unveränderliches Ereignisprotokoll');
    print('='.repeat(78));

    await resetAndMigrate(migrator);
    print('\nTabellen frisch angelegt (mit Zeilen-Sicherheit und genauen Rechten).');

    const a = await seedRestaurant(migrator, 'Restaurant Nord (erfunden)');
    const b = await seedRestaurant(migrator, 'Restaurant Süd (erfunden)');
    print(`\nZwei Restaurants angelegt:\n  A = ${a.name}\n  B = ${b.name}`);

    // Jedes Restaurant bekommt genau ein Ereignis (eine neue Bestellung).
    const orderA = randomUUID();
    const orderB = randomUUID();
    await withTenant(a.id, (tx) =>
      appendOrderEvent(tx, { order_id: orderA, type: 'order.created', actor: 'system' }),
    );
    await withTenant(b.id, (tx) =>
      appendOrderEvent(tx, { order_id: orderB, type: 'order.created', actor: 'system' }),
    );
    print('\nJedes Restaurant hat je ein Ereignis "Bestellung eingegangen" geschrieben.');

    // 1) Trennung: A sieht nur sein eigenes Ereignis, nichts von B.
    print('\n1) Trennung der Restaurants (Zeilen-Sicherheit)');
    const seenByA = await countEvents(a.id);
    const seenByB = await countEvents(b.id);
    print(`   Restaurant A sieht ${seenByA} Ereignis(se) — nur die eigenen.`);
    print(`   Restaurant B sieht ${seenByB} Ereignis(se) — nur die eigenen.`);
    print(
      seenByA === 1 && seenByB === 1
        ? '   [ok] Keiner sieht die Daten des anderen.'
        : '   [FEHLER] Unerwartet: die Trennung greift nicht!',
    );

    // 2) Das Protokoll lässt sich nicht ändern oder löschen.
    print('\n2) Das Ereignisprotokoll ist unveränderlich (nur Anfügen erlaubt)');
    try {
      await withTenant(a.id, (tx) =>
        tx.execute(
          sql`update ${sql.raw(EVENTS_TABLE)} set actor = 'system' where order_id = ${orderA}`,
        ),
      );
      print('   [FEHLER] Unerwartet: das Ändern war erlaubt!');
    } catch {
      print('   [ok] Ein Änderungs-Versuch am Protokoll wurde von der Datenbank abgelehnt.');
    }
    try {
      await withTenant(a.id, (tx) =>
        tx.execute(sql`delete from ${sql.raw(EVENTS_TABLE)} where order_id = ${orderA}`),
      );
      print('   [FEHLER] Unerwartet: das Löschen war erlaubt!');
    } catch {
      print('   [ok] Ein Lösch-Versuch am Protokoll wurde von der Datenbank abgelehnt.');
    }

    // 3) Lückenlose laufende Nummer je Bestellung.
    print('\n3) Lückenlose laufende Nummer (seq) je Bestellung');
    const orderC = randomUUID();
    await withTenant(a.id, async (tx) => {
      for (let i = 0; i < 3; i += 1) {
        await appendOrderEvent(tx, { order_id: orderC, type: 'order.created', actor: 'system' });
      }
    });
    const seqs = await withTenant(a.id, async (tx) => {
      const res = await tx.execute<{ seq: string }>(
        sql`select seq from order_events where order_id = ${orderC} order by seq`,
      );
      return res.rows.map((r) => Number(r.seq));
    });
    print(`   Drei Ereignisse einer Bestellung → laufende Nummern: ${seqs.join(', ')}`);
    print(
      seqs.join(',') === '1,2,3'
        ? '   [ok] Lückenlos 1, 2, 3.'
        : '   [FEHLER] Unerwartet: die laufende Nummer ist nicht lückenlos!',
    );

    print(`\n${'='.repeat(78)}\nVorführung abgeschlossen.`);
  } finally {
    await migrator.end().catch(() => {});
  }
}

main()
  .then(() => process.exit(0))
  .catch((error: unknown) => {
    // Ohne Personendaten: nur eine knappe Meldung, keine Nutzlast/Token.
    process.stderr.write(
      `Vorführung fehlgeschlagen: ${error instanceof Error ? error.message : 'unbekannt'}\n`,
    );
    process.exit(1);
  });
