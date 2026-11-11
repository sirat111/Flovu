import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';

// Migration 0028 (ADR 0053) auf einem Altbestand: Die Zone uebernimmt die PLZ ihres einzigen aktiven Ortes nur, wenn
// der Ort keinen Ortsteil hat — jeder Ortsteil, auch einer gleich dem Zonennamen, machte aus der Zone sonst die ganze
// PLZ. Die PLZ kommt ohne Rand-Leerraum und nur, wenn sie die Pruefung der Spalte erfuellt; sonst bleibt die Zone ohne
// PLZ (Pflege-Hinweis).
// Doppelte aktive Namen lassen die Migration mit Meldung abbrechen. Danach gilt FORCE ROW LEVEL SECURITY wieder.
//
// Eigener Aufbau, damit die gemeinsame Test-Datenbank unberuehrt bleibt: je Fall ein eigenes Schema, in das die
// Migrationen bis 0027 laufen (ihre Verweise auf `public` zeigen dort auf das eigene Schema), dann die Faelle als
// Eigentuemer unter Tenant-Kontext, dann 0028 in einer Transaktion wie beim Runner. Erfundene Testdaten.

const MIGRATIONS = join(dirname(fileURLToPath(import.meta.url)), '..', 'migrations');
const TARGET = '0028_';

function statementsOf(file: string, schema: string): string[] {
  return readFileSync(join(MIGRATIONS, file), 'utf8')
    .replaceAll('"public".', `"${schema}".`)
    .split('--> statement-breakpoint')
    .map((statement) => statement.trim())
    .filter((statement) => statement !== '');
}

function migrationFiles(): string[] {
  return readdirSync(MIGRATIONS)
    .filter((file) => /^\d{4}_.*\.sql$/.test(file))
    .sort();
}

async function inTransaction(client: Client, statements: readonly string[]): Promise<void> {
  await client.query('begin');
  try {
    for (const statement of statements) await client.query(statement);
    await client.query('commit');
  } catch (error) {
    await client.query('rollback');
    throw error;
  }
}

interface Legacy {
  readonly client: Client;
  readonly schema: string;
  asTenant(tenantId: string, run: () => Promise<unknown>): Promise<void>;
  tenant(): Promise<string>;
  zone(tenantId: string, name: string, archived?: boolean): Promise<string>;
  area(
    tenantId: string,
    zoneId: string,
    postalCode: string,
    district?: string | null,
    archived?: boolean,
  ): Promise<void>;
  migrate0028(): Promise<unknown>;
  postalCodeOf(tenantId: string, zoneId: string): Promise<string | null | undefined>;
  forced(): Promise<Record<string, boolean>>;
}

// Ein Schema mit dem Stand vor 0028.
async function legacySchema(client: Client): Promise<Legacy> {
  const schema = `mig0028_${randomUUID().slice(0, 8)}`;
  await client.query(`create schema "${schema}"`);
  await client.query(`set search_path to "${schema}"`);
  const files = migrationFiles();
  for (const file of files.filter((f) => f < TARGET)) {
    await inTransaction(client, statementsOf(file, schema));
  }
  const target = files.find((f) => f.startsWith(TARGET));
  if (target === undefined) throw new Error('Migration 0028 fehlt');

  const asTenant = async (tenantId: string, run: () => Promise<unknown>) => {
    await client.query('begin');
    try {
      await client.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      await run();
      await client.query('commit');
    } catch (error) {
      await client.query('rollback');
      throw error;
    }
  };
  return {
    client,
    schema,
    asTenant,
    async tenant() {
      const id = randomUUID();
      await asTenant(id, () =>
        client.query(
          `insert into tenants (id, name, timezone) values ($1, 'Pizzeria Altbestand (erfunden)', 'Europe/Berlin')`,
          [id],
        ),
      );
      return id;
    },
    async zone(tenantId, name, archived = false) {
      const id = randomUUID();
      await asTenant(tenantId, () =>
        client.query(
          `insert into delivery_zones
             (id, tenant_id, name, delivery_fee_cents, min_order_cents, archived_at)
           values ($1, $2, $3, 250, 1500, $4)`,
          [id, tenantId, name, archived ? new Date() : null],
        ),
      );
      return id;
    },
    async area(tenantId, zoneId, postalCode, district = null, archived = false) {
      await asTenant(tenantId, () =>
        client.query(
          `insert into delivery_zone_areas (id, tenant_id, zone_id, postal_code, district, archived_at)
           values ($1, $2, $3, $4, $5, $6)`,
          [randomUUID(), tenantId, zoneId, postalCode, district, archived ? new Date() : null],
        ),
      );
    },
    async migrate0028() {
      try {
        await inTransaction(client, statementsOf(target, schema));
        return null;
      } catch (error) {
        return error;
      }
    },
    async postalCodeOf(tenantId, zoneId) {
      let value: string | null | undefined;
      await asTenant(tenantId, async () => {
        const res = await client.query<{ postal_code: string | null }>(
          `select postal_code from delivery_zones where id = $1`,
          [zoneId],
        );
        value = res.rows[0]?.postal_code;
      });
      return value;
    },
    async forced() {
      const res = await client.query<{ relname: string; relforcerowsecurity: boolean }>(
        `select relname, relforcerowsecurity from pg_class
          where relnamespace = $1::regnamespace and relname in ('delivery_zones', 'delivery_zone_areas')`,
        [schema],
      );
      return Object.fromEntries(res.rows.map((r) => [r.relname, r.relforcerowsecurity]));
    },
  };
}

describe('migration 0028 on an old stock of delivery zones', () => {
  let client: Client;
  const schemas: string[] = [];

  beforeAll(async () => {
    client = await connectMigrator();
  });

  afterAll(async () => {
    for (const schema of schemas) {
      await client.query(`drop schema if exists "${schema}" cascade`);
    }
    await closeQuietly(client);
  });

  async function legacy(): Promise<Legacy> {
    const built = await legacySchema(client);
    schemas.push(built.schema);
    return built;
  }

  it('takes the postal code over only where the zone does not grow, and restores FORCE', async () => {
    const db = await legacy();
    const a = await db.tenant();
    const b = await db.tenant();
    const zone: Record<string, string> = {};
    zone.noDistrict = await db.zone(a, 'Eins (erfunden)');
    await db.area(a, zone.noDistrict, '99901');
    zone.districtIsName = await db.zone(a, 'Nord (erfunden)');
    await db.area(a, zone.districtIsName, '99902', ' nord (ERFUNDEN) ');
    zone.otherDistrict = await db.zone(a, 'Zone Süd (erfunden)');
    await db.area(a, zone.otherDistrict, '99903', 'Mitte (erfunden)');
    zone.twoPlaces = await db.zone(a, 'Zwei (erfunden)');
    await db.area(a, zone.twoPlaces, '99904');
    await db.area(a, zone.twoPlaces, '99905');
    zone.oneActive = await db.zone(a, 'Ein Aktiver (erfunden)');
    await db.area(a, zone.oneActive, '99906');
    await db.area(a, zone.oneActive, '99907', null, true);
    zone.onlyArchivedPlace = await db.zone(a, 'Nur Archiv (erfunden)');
    await db.area(a, zone.onlyArchivedPlace, '99909', null, true);
    zone.archivedZone = await db.zone(a, 'Entfernt (erfunden)', true);
    await db.area(a, zone.archivedZone, '99910');
    zone.blankPostal = await db.zone(a, 'Leere PLZ (erfunden)');
    await db.area(a, zone.blankPostal, '   ');
    zone.emptyDistrict = await db.zone(a, 'Leerer Ortsteil (erfunden)');
    await db.area(a, zone.emptyDistrict, '99912', '');
    zone.blankDistrict = await db.zone(a, 'Ortsteil aus Leerzeichen (erfunden)');
    await db.area(a, zone.blankDistrict, '99913', '   ');
    zone.paddedPostal = await db.zone(a, 'PLZ mit Rand (erfunden)');
    await db.area(a, zone.paddedPostal, ' 99914 ');
    zone.tabPostal = await db.zone(a, 'PLZ nur Tabulator (erfunden)');
    await db.area(a, zone.tabPostal, '\t\t');
    zone.longPostal = await db.zone(a, 'PLZ zu lang (erfunden)');
    await db.area(a, zone.longPostal, '9'.repeat(21));
    // Eine archivierte Zone mit demselben Namen bricht nichts ab.
    zone.archivedTwin = await db.zone(a, ' eins (ERFUNDEN)', true);
    // Ein anderes Restaurant mit demselben Namen und eigener PLZ.
    const otherTenantZone = await db.zone(b, 'Eins (erfunden)');
    await db.area(b, otherTenantZone, '99911');

    expect(await db.migrate0028()).toBeNull();

    const expected: Record<string, string | null> = {
      noDistrict: '99901',
      // Auch ein Ortsteil gleich dem Zonennamen vergroesserte das Gebiet: keine Uebernahme.
      districtIsName: null,
      otherDistrict: null,
      twoPlaces: null,
      oneActive: '99906',
      onlyArchivedPlace: null,
      archivedZone: null,
      blankPostal: null,
      emptyDistrict: '99912',
      blankDistrict: '99913',
      paddedPostal: '99914',
      tabPostal: null,
      longPostal: null,
      archivedTwin: null,
    };
    for (const [key, postal] of Object.entries(expected)) {
      expect(await db.postalCodeOf(a, zone[key] ?? ''), key).toBe(postal);
    }
    expect(await db.postalCodeOf(b, otherTenantZone)).toBe('99911');
    // Kein Tenant sieht die Zone des anderen.
    expect(await db.postalCodeOf(a, otherTenantZone)).toBeUndefined();
    expect(await db.forced()).toEqual({ delivery_zones: true, delivery_zone_areas: true });

    const rights = await client.query<{ areas: boolean; postal: boolean }>(
      `select has_table_privilege('fluvo_app', $1, 'SELECT') as areas,
              has_column_privilege('fluvo_app', $2, 'postal_code', 'UPDATE') as postal`,
      [`"${db.schema}".delivery_zone_areas`, `"${db.schema}".delivery_zones`],
    );
    expect(rights.rows[0]).toEqual({ areas: false, postal: true });

    // Danach haelt der Unique-Index doppelte aktive Namen ab.
    let violation: unknown = null;
    await db
      .asTenant(a, () =>
        client.query(
          `insert into delivery_zones (id, tenant_id, name, delivery_fee_cents, min_order_cents)
           values ($1, $2, ' EINS (erfunden) ', 250, 1500)`,
          [randomUUID(), a],
        ),
      )
      .catch((error: unknown) => {
        violation = error;
      });
    expect(violation).toMatchObject({ code: '23505', constraint: 'delivery_zones_tenant_name_uq' });
  });

  it('stops on duplicate active names with ids only, changes nothing, and keeps FORCE', async () => {
    const db = await legacy();
    const a = await db.tenant();
    const north = await db.zone(a, 'Nord (erfunden)');
    await db.area(a, north, '99901');
    const twin = await db.zone(a, ' nord (ERFUNDEN)');
    await db.area(a, twin, '99902');

    const error = await db.migrate0028();
    expect(error).toBeInstanceOf(Error);
    const message = error instanceof Error ? error.message : '';
    expect(message).toContain('doppelte Zonennamen');
    expect(message).toContain(a);
    expect(message.toLowerCase()).not.toContain('nord');

    const column = await client.query<{ n: string }>(
      `select count(*)::text as n from information_schema.columns
        where table_schema = $1 and table_name = 'delivery_zones' and column_name = 'postal_code'`,
      [db.schema],
    );
    expect(column.rows[0]?.n).toBe('0');
    expect(await db.forced()).toEqual({ delivery_zones: true, delivery_zone_areas: true });
  });
});
