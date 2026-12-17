import { readTenantProfile, setTenantContact } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { SetTenantContactInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Hauptnummer und zweite Nummer zum Durchstellen (Nachtrag ADR 0013) bleiben verschieden, auch wenn die Hauptnummer
// spaeter geaendert wird: Stellte die KI auf die Nummer durch, unter der der Anruf gerade ankommt, waere niemand
// erreicht. Die Ablehnung ist ein typisiertes Ergebnis ohne Nummer; verglichen wird ueber den Suchschluessel, damit
// Leerzeichen oder die Inlandsform sie nicht verstecken. Erfundene Rufnummern aus dem Bereich +49 30 23125 xxx.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000521';
const TRANSFER = '+493023125521';

const CONTACT = {
  street_line: 'Musterweg 21 (erfunden)',
  postal_code: '99921',
  city: 'Neudorf (erfunden)',
  phone: '+49 30 23125 520',
} as const;

describe('setTenantContact with a transfer phone', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenant(transferPhone: string | null): Promise<string> {
    const { id } = await seedTenant(migrator, { name: 'Pizzeria Hauptnummer (erfunden)' });
    if (transferPhone !== null) {
      await runAsTenant(migrator, id, () =>
        migrator.query(`update tenants set transfer_phone = $1 where id = $2`, [transferPhone, id]),
      );
    }
    return id;
  }

  function set(tenantId: string, input: SetTenantContactInput) {
    return withTenant(tenantId, (tx) => setTenantContact(tx, input));
  }

  async function contactEvents(tenantId: string): Promise<unknown[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query(
        `select id from order_events where type = 'tenant.contact_changed'`,
      );
      return res.rows;
    });
  }

  it.each([
    ['the same digits', '+493023125521'],
    ['other spacing', '+49 30 23125 521'],
    ['the national form', '030 23125 521'],
  ])(
    'refuses the transfer phone written as %s as main number and changes nothing',
    async (_label, phone) => {
      const t = await tenant(TRANSFER);
      const result = await set(t, { role: 'owner', actor: OWNER, ...CONTACT, phone });
      expect(result).toEqual({ ok: false, error: 'same_as_main_phone' });
      expect(JSON.stringify(result)).not.toContain('23125');
      expect((await withTenant(t, (tx) => readTenantProfile(tx))).phone).toBeNull();
      expect(await contactEvents(t)).toEqual([]);
    },
  );

  it('accepts a main number that differs from the transfer phone', async () => {
    const t = await tenant(TRANSFER);
    expect(await set(t, { role: 'owner', actor: OWNER, ...CONTACT })).toEqual({
      ok: true,
      changed: true,
    });
  });

  it('accepts any main number when the restaurant has no transfer phone yet', async () => {
    const t = await tenant(null);
    expect(
      await set(t, { role: 'owner', actor: OWNER, ...CONTACT, phone: '+49 30 23125 521' }),
    ).toEqual({ ok: true, changed: true });
  });

  it('lets the owner clear the main number', async () => {
    const t = await tenant(TRANSFER);
    await set(t, { role: 'owner', actor: OWNER, ...CONTACT });
    expect(await set(t, { role: 'owner', actor: OWNER, ...CONTACT, phone: null })).toEqual({
      ok: true,
      changed: true,
    });
  });

  async function stored(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ phone: string | null; transfer_phone: string | null }>(
        `select phone, transfer_phone from tenants where id = $1`,
        [tenantId],
      );
      return res.rows[0];
    });
  }

  it('recognises the transfer phone written as a local number under the area code of the restaurant', async () => {
    const t = await tenant('+493023125531');
    await runAsTenant(migrator, t, () =>
      migrator.query(`update tenants set area_code = '30' where id = $1`, [t]),
    );
    expect(await set(t, { role: 'owner', actor: OWNER, ...CONTACT, phone: '23125 531' })).toEqual({
      ok: false,
      error: 'same_as_main_phone',
    });
    expect((await stored(t))?.phone).toBeNull();
  });

  it('checks only when the phone changes, so the address stays changeable', async () => {
    // Ein Stand von vor der Pruefung: Hauptnummer und zweite Nummer gleich.
    const t = await tenant('+493023125532');
    await runAsTenant(migrator, t, () =>
      migrator.query(`update tenants set phone = '+49 30 23125 532' where id = $1`, [t]),
    );
    expect(
      await set(t, { role: 'owner', actor: OWNER, ...CONTACT, phone: '+49 30 23125 532' }),
    ).toEqual({ ok: true, changed: true });
  });

  describe('two tenants', () => {
    it('lets A use as main number what is the transfer phone of B, and leaves B alone', async () => {
      const tenantA = await tenant('+493023125533');
      const tenantB = await tenant('+493023125534');
      const beforeB = await stored(tenantB);
      expect(
        await set(tenantA, { role: 'owner', actor: OWNER, ...CONTACT, phone: '+49 30 23125 534' }),
      ).toEqual({ ok: true, changed: true });
      expect(await stored(tenantA)).toEqual({
        phone: '+49 30 23125 534',
        transfer_phone: '+493023125533',
      });
      expect(await stored(tenantB)).toEqual(beforeB);
      expect(await contactEvents(tenantB)).toEqual([]);
    });
  });
});
