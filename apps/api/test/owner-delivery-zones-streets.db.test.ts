import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  type DbClient,
} from '@fluvo/db/testing';
import { DeliveryZonesResponseSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { seedSignedInSession, type SessionFixture } from './helpers/auth-fixture.js';

// `GET /delivery-zones` traegt je Zone das Merkmal `has_streets` (ADR 0029): Die Pflege-Seite zeigt damit einen
// Hinweis bei einer Zone, fuer deren PLZ die gemeinsame Strassenliste nichts kennt — dort gaebe es in der Annahme
// keine Vorschlaege. Nach dem Einspielen der Strassen kippt das Merkmal ohne weiteres Zutun. Die Antwort nennt nie
// eine Strasse. Zwei Restaurants: Jedes sieht nur die eigenen Zonen samt Merkmal.
//
// Die Strassenliste ist fuer alle Tests gemeinsam: eigene PLZ 9867x, die kein anderer Test einspielt. Erfundene
// Strassen, Orte und Restaurants.
//
// Setzt eine je Lauf neu aufgebaute Test-Datenbank voraus (`pnpm check:throwaway`, CI): Die Strassenliste kennt kein
// Loeschen, und nach einem Lauf hat 98673 schon Strassen, die ein zweiter Lauf zuerst als fehlend erwartet.

const COVERED = '98671';
const UNCOVERED = '98672';
const LATER_C = '98673';
const STREET = 'Teststraße Zonenseite (erfunden)';
const CITY = 'Testort Zonenseite (erfunden)';

describe('GET /delivery-zones: has_streets', () => {
  let migrator: DbClient;
  let app: ReturnType<typeof buildApp>;
  let ownerA: SessionFixture;
  let ownerB: SessionFixture;
  let zoneA: string;
  let zoneB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    await importStreets(
      migrator,
      buildStreetCsv([{ street: STREET, city: CITY, postalCode: COVERED }]),
    );
    ownerA = await seedSignedInSession(migrator, { role: 'owner' });
    ownerB = await seedSignedInSession(migrator, { role: 'owner' });
    zoneA = await seedDeliveryZone(migrator, ownerA.tenantId, {
      name: 'Zone Strassen A (erfunden)',
      postalCode: COVERED,
    });
    zoneB = await seedDeliveryZone(migrator, ownerB.tenantId, {
      name: 'Zone Strassen B (erfunden)',
      postalCode: UNCOVERED,
    });
    app = buildApp();
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function read(cookie: string) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/delivery-zones',
      headers: { cookie },
    });
    expect(res.statusCode).toBe(200);
    return { body: DeliveryZonesResponseSchema.parse(res.json()), text: res.body };
  }

  it('two tenants: each sees its own zones with the flag, never the other one', async () => {
    const a = await read(ownerA.cookie);
    expect(a.body.zones.map((z) => z.id)).toEqual([zoneA]);
    expect(a.body.zones[0]?.has_streets).toBe(true);
    expect(a.text).not.toContain(zoneB);

    const b = await read(ownerB.cookie);
    expect(b.body.zones.map((z) => z.id)).toEqual([zoneB]);
    expect(b.body.zones[0]?.has_streets).toBe(false);
    expect(b.text).not.toContain(zoneA);
  });

  it('names no street and no place of the street list', async () => {
    const a = await read(ownerA.cookie);
    expect(a.text).not.toContain('Teststraße');
    expect(a.text).not.toContain('Testort Zonenseite');
  });

  it('turns true once streets for the postal code are imported', async () => {
    const ownerC = await seedSignedInSession(migrator, { role: 'owner' });
    await seedDeliveryZone(migrator, ownerC.tenantId, {
      name: 'Zone Strassen C (erfunden)',
      postalCode: LATER_C,
    });
    expect((await read(ownerC.cookie)).body.zones[0]?.has_streets).toBe(false);
    await importStreets(
      migrator,
      buildStreetCsv([{ street: STREET, city: CITY, postalCode: LATER_C }]),
    );
    expect((await read(ownerC.cookie)).body.zones[0]?.has_streets).toBe(true);
  });
});
