import { setTenantAreaCode } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Die Ortsvorwahl geht in den Schluessel jeder Ortsnummer ein. Wird sie gesetzt, kann eine als Ortsnummer gespeicherte
// Hauptnummer zur zweiten Nummer zum Durchstellen werden (Nachtrag ADR 0013). Das Setzen lehnt dann mit
// `same_as_main_phone` ab und aendert nichts. Erfundene Rufnummern aus dem Bereich +49 30 23125 xxx.

const OWNER = 'user:0a11ce00-0000-4000-8000-000000000551';
const NOW = new Date('2026-12-17T12:00:00.000Z');

describe('setTenantAreaCode with a transfer phone', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function tenant(phone: string, transferPhone: string): Promise<string> {
    const { id } = await seedTenant(migrator, { name: 'Pizzeria Vorwahl (erfunden)' });
    await runAsTenant(migrator, id, () =>
      migrator.query(`update tenants set phone = $1, transfer_phone = $2 where id = $3`, [
        phone,
        transferPhone,
        id,
      ]),
    );
    return id;
  }

  function setAreaCode(tenantId: string, areaCode: string | null) {
    return withTenant(tenantId, (tx) =>
      setTenantAreaCode(
        tx,
        { role_of_caller: 'owner', actor: OWNER, area_code: areaCode },
        { now: () => NOW },
      ),
    );
  }

  async function state(tenantId: string) {
    return runAsTenant(migrator, tenantId, async () => {
      const tenantRow = await migrator.query<{ area_code: string | null }>(
        `select area_code from tenants where id = $1`,
        [tenantId],
      );
      const changes = await migrator.query(
        `select id from order_events where type = 'tenant.area_code_changed'`,
      );
      return { area_code: tenantRow.rows[0]?.area_code, events: changes.rowCount };
    });
  }

  it('refuses an area code that turns the local main number into the transfer phone', async () => {
    const t = await tenant('23125 550', '+493023125550');
    expect(await setAreaCode(t, '30')).toEqual({ ok: false, error: 'same_as_main_phone' });
    expect(await state(t)).toEqual({ area_code: null, events: 0 });
  });

  describe('two tenants', () => {
    it('lets A set an area code under which its phone equals the transfer phone of B, and leaves B alone', async () => {
      const tenantA = await tenant('23125 552', '+493023125553');
      const tenantB = await tenant('+49 30 23125 554', '+493023125552');
      const beforeB = await state(tenantB);
      expect(await setAreaCode(tenantA, '30')).toMatchObject({ ok: true, changed: true });
      expect(await state(tenantA)).toEqual({ area_code: '30', events: 1 });
      expect(await state(tenantB)).toEqual(beforeB);
      const transferB = await runAsTenant(migrator, tenantB, () =>
        migrator.query<{ transfer_phone: string | null }>(
          `select transfer_phone from tenants where id = $1`,
          [tenantB],
        ),
      );
      expect(transferB.rows).toEqual([{ transfer_phone: '+493023125552' }]);
    });
  });

  it('sets an area code under which both numbers stay different', async () => {
    const t = await tenant('23125 551', '+493023125550');
    expect(await setAreaCode(t, '30')).toMatchObject({ ok: true, changed: true });
    expect(await state(t)).toEqual({ area_code: '30', events: 1 });
  });
});
