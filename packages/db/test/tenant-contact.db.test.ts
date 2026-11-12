import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Adresse und Telefon des Restaurants an `tenants` (Bon-Inhalte E10): vier optionale Textspalten. NULL heisst nicht
// gesetzt; ein leerer oder nur aus Leerraum bestehender Text wird nie gespeichert, und die Laengen sind dieselben wie im
// Schema — zweites Netz hinter der Pruefung im Kern. Die Laufzeitrolle aendert die Spalten nur am eigenen Restaurant
// (RLS). 23514 = check_violation. Erfundene Testdaten.

type Column = 'street_line' | 'postal_code' | 'city' | 'phone';

const COLUMNS: ReadonlyArray<readonly [Column, number]> = [
  ['street_line', 200],
  ['postal_code', 20],
  ['city', 100],
  ['phone', 50],
];

// Je Spalte eine feste Abfrage statt eines zusammengesetzten SQL-Strings.
const UPDATE: Readonly<Record<Column, string>> = {
  street_line: `update tenants set street_line = $1 where id = $2`,
  postal_code: `update tenants set postal_code = $1 where id = $2`,
  city: `update tenants set city = $1 where id = $2`,
  phone: `update tenants set phone = $1 where id = $2`,
};

async function updateErrorCode(
  client: Client,
  tenantId: string,
  column: Column,
  value: string | null,
): Promise<string | undefined> {
  return runAsTenant(client, tenantId, () => client.query(UPDATE[column], [value, tenantId])).then(
    () => undefined,
    (e: unknown) => (e as { code?: string }).code,
  );
}

describe('tenant contact columns', () => {
  let migrator: Client;
  let app: Client;
  let tenant: SeededTenant;
  let other: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Pizzeria Kontakt (erfunden)' });
    other = await seedTenant(migrator, { name: 'Pizzeria Fremd (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('starts every new restaurant without contact data (NULL)', async () => {
    const row = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<Record<string, string | null>>(
        `select street_line, postal_code, city, phone from tenants where id = $1`,
        [tenant.id],
      );
      return res.rows[0];
    });
    expect(row).toEqual({ street_line: null, postal_code: null, city: null, phone: null });
  });

  describe.each(COLUMNS)('tenants.%s', (column, max) => {
    it.each([
      ['empty', ''],
      ['blanks only', '   '],
      ['a tab only', '\t'],
      ['a no-break space only', ' '],
    ])('rejects %s', async (_label, value) => {
      expect(await updateErrorCode(migrator, tenant.id, column, value)).toBe('23514');
    });

    it(`rejects more than ${max} characters and accepts exactly ${max}`, async () => {
      expect(await updateErrorCode(migrator, tenant.id, column, '9'.repeat(max + 1))).toBe('23514');
      expect(await updateErrorCode(migrator, tenant.id, column, '9'.repeat(max))).toBeUndefined();
    });

    it('accepts NULL', async () => {
      expect(await updateErrorCode(migrator, tenant.id, column, null)).toBeUndefined();
    });

    it('lets fluvo_app change it on the own restaurant', async () => {
      expect(await updateErrorCode(app, tenant.id, column, '12')).toBeUndefined();
    });
  });

  it('lets fluvo_app never change the contact data of another restaurant', async () => {
    const res = await runAsTenant(app, tenant.id, () =>
      app.query(`update tenants set phone = '+49 30 23125 126' where id = $1`, [other.id]),
    );
    expect(res.rowCount).toBe(0);
    const phone = await runAsTenant(migrator, other.id, async () => {
      const read = await migrator.query<{ phone: string | null }>(
        `select phone from tenants where id = $1`,
        [other.id],
      );
      return read.rows[0]?.phone;
    });
    expect(phone).toBeNull();
  });
});
