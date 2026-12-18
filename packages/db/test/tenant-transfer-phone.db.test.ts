import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';

// Die zweite Nummer zum Durchstellen an `tenants` (Nachtrag ADR 0013): eine Textspalte, die bei bestehenden
// Restaurants leer bleiben darf (NULL). Gesetzt ist sie deutsches E.164 (`+49`, keine 0 danach) — zweites Netz hinter
// der Pruefung im Kern; welche Bloecke erlaubt sind, entscheidet allein der Kern. Die Laufzeitrolle liest und aendert sie nur am eigenen
// Restaurant (RLS); dass nur der Inhaber sie aendert, prueft der Kern. 23514 = check_violation. Erfundene Testdaten.

const NUMBER_A = '+493023125311';
const NUMBER_B = '+493023125312';

async function updateErrorCode(
  client: Client,
  tenantId: string,
  value: string | null,
): Promise<string | undefined> {
  return runAsTenant(client, tenantId, () =>
    client.query(`update tenants set transfer_phone = $1 where id = $2`, [value, tenantId]),
  ).then(
    () => undefined,
    (e: unknown) =>
      typeof e === 'object' && e !== null && 'code' in e && typeof e.code === 'string'
        ? e.code
        : undefined,
  );
}

describe('tenants.transfer_phone', () => {
  let migrator: Client;
  let app: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Pizzeria Durchstellen A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Pizzeria Durchstellen B (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function numberOf(tenantId: string): Promise<string | null | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ transfer_phone: string | null }>(
        `select transfer_phone from tenants where id = $1`,
        [tenantId],
      );
      return res.rows[0]?.transfer_phone;
    });
  }

  it('leaves the number of a restaurant created without it empty (NULL)', async () => {
    const fresh = await seedTenant(migrator, { name: 'Pizzeria Bestand (erfunden)' });
    expect(await numberOf(fresh.id)).toBeNull();
  });

  it.each([
    ['empty', ''],
    ['blanks only', '   '],
    ['a tab only', '\t'],
    ['a no-break space only', ' '],
  ])('rejects %s', async (_label, value) => {
    expect(await updateErrorCode(migrator, tenantA.id, value)).toBe('23514');
  });

  it('rejects more than 50 characters', async () => {
    expect(await updateErrorCode(migrator, tenantA.id, '9'.repeat(51))).toBe('23514');
  });

  it.each([
    ['an Austrian number', '+4312312533'],
    ['the national form', '03012312533'],
    ['a trunk 0 after +49', '+4903012312533'],
    ['separators', '+49 30 23125 313'],
    ['too short', '+493012'],
    ['too long', '+49301234567890123'],
  ])('rejects %s as fluvo_app', async (_label, value) => {
    expect(await updateErrorCode(app, tenantA.id, value)).toBe('23514');
  });

  it('accepts German E.164 at both length limits', async () => {
    expect(await updateErrorCode(app, tenantA.id, '+4930123')).toBeUndefined();
    expect(await updateErrorCode(app, tenantA.id, '+4930123456789012')).toBeUndefined();
  });

  it('accepts NULL', async () => {
    expect(await updateErrorCode(migrator, tenantA.id, null)).toBeUndefined();
  });

  it('lets fluvo_app change it on the own restaurant', async () => {
    expect(await updateErrorCode(app, tenantA.id, NUMBER_A)).toBeUndefined();
    expect(await numberOf(tenantA.id)).toBe(NUMBER_A);
  });

  describe('two tenants as fluvo_app', () => {
    beforeAll(async () => {
      await runAsTenant(migrator, tenantA.id, () =>
        migrator.query(`update tenants set transfer_phone = $1 where id = $2`, [
          NUMBER_A,
          tenantA.id,
        ]),
      );
      await runAsTenant(migrator, tenantB.id, () =>
        migrator.query(`update tenants set transfer_phone = $1 where id = $2`, [
          NUMBER_B,
          tenantB.id,
        ]),
      );
    });

    it('B reads only its own number, never the one of A', async () => {
      const seen = await runAsTenant(app, tenantB.id, async () => {
        const all = await app.query<{ transfer_phone: string | null }>(
          `select transfer_phone from tenants`,
        );
        const byId = await app.query(`select transfer_phone from tenants where id = $1`, [
          tenantA.id,
        ]);
        return { all: all.rows, byId: byId.rows };
      });
      expect(seen.all).toEqual([{ transfer_phone: NUMBER_B }]);
      expect(seen.byId).toEqual([]);
    });

    it('B never changes the number of A', async () => {
      const res = await runAsTenant(app, tenantB.id, () =>
        app.query(`update tenants set transfer_phone = $1 where id = $2`, [
          '+493023125319',
          tenantA.id,
        ]),
      );
      expect(res.rowCount).toBe(0);
      expect(await numberOf(tenantA.id)).toBe(NUMBER_A);
    });

    it('an update without a filter under one tenant touches only that tenant', async () => {
      const other = await seedTenant(migrator, { name: 'Pizzeria Durchstellen C (erfunden)' });
      const res = await runAsTenant(app, other.id, () =>
        app.query(`update tenants set transfer_phone = $1`, ['+493023125318']),
      );
      expect(res.rowCount).toBe(1);
      expect(await numberOf(other.id)).toBe('+493023125318');
      expect(await numberOf(tenantA.id)).toBe(NUMBER_A);
      expect(await numberOf(tenantB.id)).toBe(NUMBER_B);
    });
  });
});
