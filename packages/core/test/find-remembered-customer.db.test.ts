import { findRememberedCustomerByPhone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedTenant,
} from '@fluvo/db/testing';

// Gemerkter Kunde bei der Uebernahme (ADR 0066 Abschnitt 3a): nur ein genauer Treffer auf die ganze Rufnummer,
// ueber denselben Schluessel `phoneKeyOf` wie beim Merken; keine Teilnummer, keine laengere Nummer, hoechstens ein
// Eintrag. Gelesen wird ueber `withTenant` als `fluvo_app` unter RLS; ein fremdes Restaurant sieht den Eintrag nie.
// Das Lesen schreibt nichts. Erfundene Daten.

const PHONE_KEY = '493023125017';
const LAST_ORDER_AT = new Date('2026-10-01T10:00:00.000Z');

interface SeededCustomer {
  readonly id: string;
  readonly name: string;
}

describe('findRememberedCustomerByPhone', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function seedCustomer(tenantId: string, name: string): Promise<SeededCustomer> {
    const id = randomUUID();
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into customers
           (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
            city_district, floor, consent_logged_at, last_order_at)
         values ($1, $2, '+49 30 23125 017', $3, $4, 'Merkweg (erfunden)', '17Z', '99Z17',
                 'Testviertel (erfunden)', '2. OG', $5, $5)`,
        [id, tenantId, PHONE_KEY, name, LAST_ORDER_AT],
      );
    });
    return { id, name };
  }

  function find(tenantId: string, phone: string) {
    return withTenant(tenantId, (tx) => findRememberedCustomerByPhone(tx, phone));
  }

  it('finds the entry by the whole number in every spelling', async () => {
    const tenant = await seedTenant(migrator);
    const customer = await seedCustomer(tenant.id, 'Testkunde Gemerkt (erfunden)');
    const expected = {
      customer: {
        id: customer.id,
        name: customer.name,
        phone_display: '+49 30 23125 017',
        street: 'Merkweg (erfunden)',
        house_number: '17Z',
        postal_code: '99Z17',
        city_district: 'Testviertel (erfunden)',
        floor: '2. OG',
      },
    };
    for (const spelling of ['030 23125 017', '+49 30 23125 017', '0049 30 23125 017']) {
      expect(await find(tenant.id, spelling), spelling).toEqual(expected);
    }
  });

  it('finds nothing for a part of the number or a longer number', async () => {
    const tenant = await seedTenant(migrator);
    await seedCustomer(tenant.id, 'Testkunde Teilnummer (erfunden)');
    for (const other of [
      '23125 017',
      '017',
      '30 23125 01',
      '030 23125 0170',
      '+49 30 23125 0171',
    ]) {
      expect(await find(tenant.id, other), other).toEqual({ customer: null });
    }
  });

  it('answers without an entry when the input gives no key', async () => {
    const tenant = await seedTenant(migrator);
    await seedCustomer(tenant.id, 'Testkunde Ohne Schluessel (erfunden)');
    for (const keyless of ['+', '0', '-- / --', '0'.repeat(30)]) {
      expect(await find(tenant.id, keyless), keyless).toEqual({ customer: null });
    }
  });

  it('shows each restaurant only its own entry for the same number', async () => {
    const a = await seedTenant(migrator, { name: 'Restaurant A (erfunden)' });
    const b = await seedTenant(migrator, { name: 'Restaurant B (erfunden)' });
    const c = await seedTenant(migrator, { name: 'Restaurant C (erfunden)' });
    const customerA = await seedCustomer(a.id, 'Testkunde bei A (erfunden)');
    const customerB = await seedCustomer(b.id, 'Testkunde bei B (erfunden)');

    const seenByA = await find(a.id, '030 23125 017');
    const seenByB = await find(b.id, '030 23125 017');
    expect(seenByA.customer?.id).toBe(customerA.id);
    expect(seenByA.customer?.name).toBe(customerA.name);
    expect(seenByB.customer?.id).toBe(customerB.id);
    expect(seenByB.customer?.name).toBe(customerB.name);
    expect(await find(c.id, '030 23125 017')).toEqual({ customer: null });
  });

  it('writes nothing while reading', async () => {
    const tenant = await seedTenant(migrator);
    const customer = await seedCustomer(tenant.id, 'Testkunde Nur Lesen (erfunden)');
    await find(tenant.id, '+49 30 23125 017');

    const rows = await runAsTenant(migrator, tenant.id, async () => {
      const res = await migrator.query<{
        last_taken_over_at: Date | null;
        last_order_at: Date | null;
      }>(`select last_taken_over_at, last_order_at from customers where id = $1`, [customer.id]);
      return res.rows;
    });
    expect(rows).toEqual([{ last_taken_over_at: null, last_order_at: LAST_ORDER_AT }]);
  });
});
