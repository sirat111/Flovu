import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectMigrator, connectApp, closeQuietly } from './helpers/db-clients.js';
import { buildStreetCsv } from './helpers/street-csv.js';
// Import CSV → `streets`, als Migrator-Rolle (ADR 0029: Pflege nur ueber den
// Import; fluvo_app schreibt nie). Jede Zeile wird mit Zod geprueft, die Normalisierung ist dieselbe
// wie in der Suche; idempotent (ON CONFLICT DO NOTHING ueber den Dubletten-Anker).
//
// Vertrag fuer die Bau-Phase (Datei `packages/db/src/maintenance/import-streets.ts`, GETRENNT vom
// Laufzeit-Eingang `withTenant`, weil der Import als Migrator laeuft und keine tenant_id kennt; nach
// aussen spaeter ueber den Unterpfad `@fluvo/db/maintenance` fuer Aufrufer ausserhalb von db, hier
// paket-intern per relativem Pfad, damit kein Selbstimport ueber den Paketnamen die Modulgrenze
// (`db-allowed-deps`) anfasst):
//   importStreets(client: Client, csv: string): Promise<{ inserted: number; skipped: number }>
//     — `client` ist eine Migrator-/Importer-Verbindung; `skipped` zaehlt die per Anker uebersprungenen
//       Dubletten; eine kaputte Zeile (z. B. leere PLZ) wird LAUT abgewiesen (throw), nicht still
//       eingefuegt.
// Oeffentliche, erfundene Strassennamen/Orte/PLZ — keine Personendaten, keine Hausnummern.
import { importStreets } from '../src/maintenance/import-streets.js';

describe('streets import (migrator role)', () => {
  let migrator: Client;
  let app: Client;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
    await closeQuietly(app);
  });

  async function countByCity(city: string): Promise<number> {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from streets where city = $1`,
      [city],
    );
    return res.rows[0]?.n ?? -1;
  }

  it('is idempotent: importing the same CSV twice yields the same row count', async () => {
    const city = `Idem-${randomUUID().slice(0, 8)} (erfunden)`;
    const csv = buildStreetCsv([
      { street: 'Hauptstraße', city, postalCode: '10115' },
      { street: 'Gartenweg (erfunden)', city, postalCode: '10115' },
      { street: 'Lindenstraße (erfunden)', city, postalCode: '10115' },
    ]);
    await importStreets(migrator, csv);
    expect(await countByCity(city)).toBe(3);
    await importStreets(migrator, csv);
    expect(await countByCity(city)).toBe(3);
  });

  it('keeps same-named streets in different cities/districts of one postal code separate', async () => {
    const tag = `Sep-${randomUUID().slice(0, 8)}`;
    const csv = buildStreetCsv([
      { street: 'Dorfstraße (erfunden)', city: `Dahmen ${tag} (erfunden)`, postalCode: '17166' },
      {
        street: 'Dorfstraße (erfunden)',
        city: `Groß Wokern ${tag} (erfunden)`,
        postalCode: '17166',
      },
    ]);
    await importStreets(migrator, csv);
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from streets
        where street = 'Dorfstraße (erfunden)' and postal_code = '17166' and city like $1`,
      [`%${tag}%`],
    );
    expect(res.rows[0]?.n ?? -1).toBe(2);
  });

  it('rejects a broken row (empty postal code) loudly and inserts it nowhere', async () => {
    const marker = `Kaputt-${randomUUID().slice(0, 8)} (erfunden)`;
    // Bewusst roh gebaut: die zweite Zeile hat eine leere PLZ (ungueltig nach Zod).
    const csv = [
      'street,city,district,postal_code',
      `${marker},Testort (erfunden),,10115`,
      `${marker},Testort (erfunden),,`,
    ].join('\n');
    await expect(importStreets(migrator, csv)).rejects.toThrow();
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from streets where street = $1`,
      [marker],
    );
    // Nicht STILL eingefuegt: der kaputte Datensatz darf nirgends gelandet sein.
    expect(res.rows[0]?.n ?? -1).toBe(0);
  });

  it('is all or nothing across batches: a refused second batch leaves no row of the first', async () => {
    const city = `Stapel-${randomUUID().slice(0, 8)} (erfunden)`;
    // Mehr Zeilen als ein Stapel (1000), damit der erste Stapel schon in der Datenbank steht, wenn der zweite scheitert.
    const csv = buildStreetCsv(
      Array.from({ length: 1500 }, (_, i) => ({
        street: `Stapelweg ${i} (erfunden)`,
        city,
        // Eigener PLZ-Bereich: Kein anderer Test spielt Strassen fuer 9864x ein.
        postalCode: '98641',
      })),
    );
    let inserts = 0;
    let firstBatchRows: number | null = null;
    // Die echte Verbindung; nur beim zweiten Stapel schickt sie statt des INSERT eine Abfrage, die der Server selbst
    // ablehnt (Division durch null, SQLSTATE 22012). Kein Eingriff ins Schema der gemeinsamen Test-Datenbank.
    const secondBatchRefused = {
      async query(text: string, values?: unknown[]): Promise<unknown> {
        if (!text.trimStart().startsWith('insert')) return migrator.query(text, values);
        inserts += 1;
        if (inserts === 2) return migrator.query('select 1 / 0');
        const res = await migrator.query(text, values);
        firstBatchRows = res.rowCount;
        return res;
      },
    };

    await expect(importStreets(secondBatchRefused, csv)).rejects.toMatchObject({ code: '22012' });
    expect(inserts).toBe(2);
    expect(firstBatchRows).toBe(1000);
    expect(await countByCity(city)).toBe(0);
  });

  it('cannot be written by fluvo_app (SQLSTATE 42501)', async () => {
    await expect(
      app.query(
        `insert into streets (street, city, postal_code) values ('Schmuggel (erfunden)', 'X (erfunden)', '99999')`,
      ),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
