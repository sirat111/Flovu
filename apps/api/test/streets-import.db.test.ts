import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertDatabaseEnv } from '@fluvo/db';
import {
  importStreetRows,
  isDatabaseRejection,
  openMaintenanceConnection,
} from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { MAX_STREET_CSV_BYTES } from '@fluvo/schemas';
import { readStreetSource } from '../ops/read-street-source.js';
import { runStreetsImport, type StreetsImportPorts } from '../ops/run-streets-import.js';
import { findPostalCodesWithoutZone } from '../ops/streets-import-zones.js';

// `pnpm streets:import` gegen echtes PostgreSQL. Eingespielt wird ueber die Wartungsverbindung der Import-Rolle
// (ADR 0029: nur sie darf in `streets` schreiben, Policy `streets_import`); die Pruefung der Lieferzonen laeuft als
// Laufzeitrolle `fluvo_app` unter `withTenant`, sodass Zonen eines anderen Restaurants nie zaehlen. Ersetzt ist nur
// die Ausgabe; die Datei liegt im Temp-Verzeichnis.
//
// Die Strassenliste ist fuer alle Tests gemeinsam: eigene PLZ 9865x, die kein anderer Test einspielt, und je Fall ein
// eigener Ort, ueber den gezaehlt wird. Erfundene Strassen, Orte und Restaurants.

// Unter VITEST lehnt `--apply` ab, weil der Laufzeit-Pool dann Test-Vorgaben naehme. Hier ist genau das gewollt:
// Pool und Import-Verbindung zeigen beide auf die Test-Datenbank. Die Ports lesen die echte Prozess-Umgebung.
const RUN_ENV = { PGHOST: 'localhost' };

const NORTH = '98651';
const SOUTH = '98652';

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

// Diese Tests lesen nur aus Dateien.
async function* noStdin(): AsyncGenerator<Uint8Array> {
  yield* [];
}

describe('pnpm streets:import against the database', () => {
  let migrator: DbClient;
  let dir: string;
  let tenantA: string;
  let tenantB: string;
  let opened = 0;

  beforeAll(async () => {
    migrator = await connectMigrator();
    dir = await mkdtemp(join(tmpdir(), 'fluvo-streets-db-'));
    tenantA = (await seedTenant(migrator, { name: 'Strassen-Import A (erfunden)' })).id;
    tenantB = (await seedTenant(migrator, { name: 'Strassen-Import B (erfunden)' })).id;
    await seedDeliveryZone(migrator, tenantA, { name: 'Nord (erfunden)', postalCode: NORTH });
    await seedDeliveryZone(migrator, tenantB, { name: 'Sued (erfunden)', postalCode: SOUTH });
  });

  afterAll(async () => {
    await rm(dir, { recursive: true, force: true });
    await closeQuietly(migrator);
  });

  async function fileWith(csv: string): Promise<string> {
    const path = join(dir, `${randomUUID()}.csv`);
    await writeFile(path, csv);
    return path;
  }

  function ports(connectionEnv: NodeJS.ProcessEnv = process.env): StreetsImportPorts {
    return {
      readSource: (file) =>
        readStreetSource(file, { maxBytes: MAX_STREET_CSV_BYTES, stdin: noStdin() }),
      assertRuntimeEnv: () => {
        assertDatabaseEnv(process.env);
      },
      checkZones: findPostalCodesWithoutZone,
      openConnection: async () => {
        opened += 1;
        return openMaintenanceConnection(connectionEnv);
      },
      importStreetRows,
      isDatabaseRejection,
      stdinIsInteractive: () => false,
    };
  }

  async function streetsImport(
    argv: readonly string[],
    connectionEnv?: NodeJS.ProcessEnv,
  ): Promise<Run> {
    opened = 0;
    const out: string[] = [];
    const err: string[] = [];
    const code = await runStreetsImport(argv, RUN_ENV, ports(connectionEnv), {
      out: (text) => {
        out.push(text);
      },
      err: (text) => {
        err.push(text);
      },
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  // Je Fall ein eigener Ort: So zaehlt der Test nur die eigenen Zeilen der gemeinsamen Liste.
  function placeCsv(city: string): string {
    return buildStreetCsv([
      { street: 'Teststraße Nord (erfunden)', city, postalCode: NORTH },
      { street: 'Ringweg Nord (erfunden)', city, postalCode: NORTH },
      { street: 'Teststraße Sued (erfunden)', city, postalCode: SOUTH },
    ]);
  }

  async function countIn(city: string): Promise<number> {
    const res = await migrator.query<{ n: number }>(
      `select count(*)::int as n from streets where city = $1`,
      [city],
    );
    return res.rows[0]?.n ?? -1;
  }

  const newPlace = (label: string) => `${label} ${randomUUID().slice(0, 8)} (erfunden)`;

  it('a dry run opens no connection and writes nothing', async () => {
    const city = newPlace('Probelauf');
    const r = await streetsImport(['--file', await fileWith(placeCsv(city))]);
    expect(r.code).toBe(0);
    expect(opened).toBe(0);
    expect(await countIn(city)).toBe(0);
    expect(r.out).toMatch(/^Zeilen\s+3$/m);
    expect(r.out).toMatch(/^PLZ\s+2\b/m);
  });

  it('--apply imports all rows; a second run adds nothing and says so', async () => {
    const city = newPlace('Wiederholung');
    const file = await fileWith(placeCsv(city));

    const first = await streetsImport(['--file', file, '--apply']);
    expect(first.err).toBe('');
    expect(first.code).toBe(0);
    expect(first.out).toMatch(/\b3 neu\b/);
    expect(first.out).toContain('Lieferzonen nicht geprüft');
    expect(await countIn(city)).toBe(3);

    const second = await streetsImport(['--file', file, '--apply']);
    expect(second.code).toBe(0);
    expect(second.out).toContain('0 neu, alle schon vorhanden');
    expect(await countIn(city)).toBe(3);
  });

  it('the dry run counts the same duplicates that --apply skips', async () => {
    const city = newPlace('Schreibweisen');
    const file = await fileWith(
      [
        'street,city,district,postal_code',
        `Teststraße Doppelt (erfunden),${city},,${NORTH}`,
        `Teststr. Doppelt (erfunden),${city},,${NORTH.slice(0, 2)} ${NORTH.slice(2)}`,
        `TESTSTRASSE DOPPELT (erfunden),${city},,${NORTH}`,
        `Ringweg Einmal (erfunden),${city},,${NORTH}`,
      ].join('\n'),
    );

    const dry = await streetsImport(['--file', file]);
    expect(dry.out).toMatch(/^Dubletten\s+2$/m);

    const applied = await streetsImport(['--file', file, '--apply']);
    expect(applied.code).toBe(0);
    expect(applied.out).toMatch(/\b2 neu, 2 schon vorhanden oder doppelt\b/);
    expect(await countIn(city)).toBe(2);
  });

  it('a broken file with --apply writes nothing, not even its valid rows', async () => {
    const city = newPlace('Kaputt');
    const csv = `${placeCsv(city)}Teststraße Ohne PLZ (erfunden),${city},,\n`;
    const r = await streetsImport(['--file', await fileWith(csv), '--apply']);
    expect(r.code).not.toBe(0);
    expect(opened).toBe(0);
    expect(await countIn(city)).toBe(0);
  });

  it('with the runtime role as import access the database refuses (42501) and nothing is written', async () => {
    const city = newPlace('Falsche Rolle');
    const asApp = {
      ...process.env,
      FLOVU_MIGRATOR_USER: process.env['FLOVU_APP_USER'],
      FLOVU_MIGRATOR_PASSWORD: process.env['FLOVU_APP_PASSWORD'],
    };
    const r = await streetsImport(['--file', await fileWith(placeCsv(city)), '--apply'], asApp);
    expect(r.code).toBe(1);
    expect(r.err).toContain('42501');
    expect(r.err).toContain('ADR 0029');
    expect(r.err).not.toContain('permission denied');
    expect(await countIn(city)).toBe(0);
  });

  it('two tenants: each gets only the postal codes without its own zone', async () => {
    const city = newPlace('Zonen');
    const file = await fileWith(placeCsv(city));

    const forA = await streetsImport(['--file', file, '--apply', '--tenant', tenantA]);
    expect(forA.err).toBe('');
    expect(forA.code).toBe(0);
    expect(forA.out).toMatch(new RegExp(`^Ohne Lieferzone\\s+${SOUTH}\\b`, 'm'));
    expect(forA.out).not.toMatch(new RegExp(`^Ohne Lieferzone.*${NORTH}`, 'm'));

    const forB = await streetsImport(['--file', file, '--apply', '--tenant', tenantB]);
    expect(forB.code).toBe(0);
    expect(forB.out).toMatch(new RegExp(`^Ohne Lieferzone\\s+${NORTH}\\b`, 'm'));
    expect(forB.out).not.toMatch(new RegExp(`^Ohne Lieferzone.*${SOUTH}`, 'm'));
    expect(forB.out).toContain('0 neu, alle schon vorhanden');
  });

  it('a tenant id without a restaurant writes nothing', async () => {
    const city = newPlace('Ohne Restaurant');
    const r = await streetsImport([
      '--file',
      await fileWith(placeCsv(city)),
      '--apply',
      '--tenant',
      randomUUID(),
    ]);
    expect(r.code).toBe(1);
    expect(r.err).toMatch(/kein Restaurant/);
    expect(opened).toBe(0);
    expect(await countIn(city)).toBe(0);
  });

  it('never names a street or a place', async () => {
    const city = newPlace('Unsichtbar');
    const r = await streetsImport([
      '--file',
      await fileWith(placeCsv(city)),
      '--apply',
      '--tenant',
      tenantA,
    ]);
    for (const text of [r.out, r.err]) {
      expect(text).not.toContain('Teststraße');
      expect(text).not.toContain('Ringweg');
      expect(text).not.toContain(city);
    }
  });
});
