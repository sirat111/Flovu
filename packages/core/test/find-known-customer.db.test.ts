import { findKnownCustomer, rememberedAddressOf } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Gemerkter Kunde fuer eine KI: Die Rufnummer reicht der Server herein, sie kommt nie aus den Argumenten. Ohne Nummer
// ist das Ergebnis ein normaler Fall, kein Fehler (Q1). Gesucht wird ueber denselben Schluessel wie beim Merken; die
// angezeigte Nummer geht nie zurueck. Als Laufzeitrolle gegen echtes PostgreSQL. Erfundene Daten.

const PHONE_KEY = '493023125043';
const NAME = 'Testkunde Stamm (erfunden)';

let migrator: DbClient;
let tenantId: string;
let customerId: string;
let addresslessId: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Stammkunde (erfunden)' });
  tenantId = tenant.id;
  customerId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, '+49 30 23125 043', $3, $4, 'Teststraße (erfunden)', '43Z', '99Z43',
               'Testviertel (erfunden)', 'bei Testmann klingeln (erfunden)', now(), now())`,
      [customerId, tenantId, PHONE_KEY, NAME],
    );
  });
  // Gemerkt nur mit Name und Nummer, ohne Adresse.
  addresslessId = randomUUID();
  await runAsTenant(migrator, tenantId, async () => {
    await migrator.query(
      `insert into customers
         (id, tenant_id, phone_display, phone_key, name, street, house_number, postal_code,
          city_district, floor, consent_logged_at, last_order_at)
       values ($1, $2, '+49 30 23125 044', '493023125044', 'Testkunde Ohne Adresse (erfunden)',
               null, null, null, null, null, now(), now())`,
      [addresslessId, tenantId],
    );
  });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

function find(callerPhone: string | null) {
  return withTenant(tenantId, (tx) => findKnownCustomer(tx, { callerPhone }));
}

function remembered(callerPhone: string | null) {
  return withTenant(tenantId, (tx) => rememberedAddressOf(tx, { callerPhone }));
}

describe('findKnownCustomer', () => {
  it('answers „no number" as a normal case when the caller sent none', async () => {
    expect(await find(null)).toEqual({ outcome: 'no_number', next_step: 'proceed' });
  });

  it('answers „not found" for a number without an entry', async () => {
    expect(await find('+49 30 23125 099')).toEqual({ outcome: 'not_found', next_step: 'proceed' });
  });

  it('finds the entry by the whole number in every spelling, without the displayed number', async () => {
    for (const spelling of ['+49 30 23125 043', '030 23125 043', '0049 30 23125 043']) {
      const result = await find(spelling);
      expect(result, spelling).toEqual({
        outcome: 'found',
        next_step: 'proceed',
        street: 'Teststraße (erfunden)',
      });
    }
  });

  it('hands the server the whole address, with the floor, in every spelling', async () => {
    for (const spelling of ['+49 30 23125 043', '030 23125 043', '0049 30 23125 043']) {
      expect(await remembered(spelling), spelling).toEqual({
        street: 'Teststraße (erfunden)',
        house_number: '43Z',
        postal_code: '99Z43',
        city_district: 'Testviertel (erfunden)',
        floor: 'bei Testmann klingeln (erfunden)',
      });
    }
  });

  it.each([
    ['no number', null],
    ['a number without an entry', '+49 30 23125 099'],
    ['a number that yields no key', 'anonymous'],
    ['an entry without an address', '+49 30 23125 044'],
  ])('hands the server no address for %s', async (_label, phone) => {
    expect(await remembered(phone)).toBeUndefined();
  });

  it('finds nothing for a number that yields no key, without throwing', async () => {
    expect(await find('anonymous')).toEqual({ outcome: 'not_found', next_step: 'proceed' });
  });

  // Dass es die Nummer gibt, braucht der Anrufer nicht zu erfahren; gefragt wird ohnehin nach der Adresse.
  it('a customer without an address counts as not found', async () => {
    const result = await find('+49 30 23125 044');
    expect(result).toEqual({ outcome: 'not_found', next_step: 'proceed' });
  });

  it('finds nothing for a part of the number', async () => {
    expect(await find('23125 043')).toEqual({ outcome: 'not_found', next_step: 'proceed' });
  });
});
