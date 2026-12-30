import { withConfirmedPlace } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDeliveryZone,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Der am Telefon bestaetigte Ort (ADR 0053, Nachtrag 2026-12-30): Hat die Adresspruefung im Gespraech eine Zone
// bestaetigt, gilt sie beim Angebot, wenn die Angaben dort selbst keine Zone bestimmen, Postleitzahl und Zone
// zusammenpassen und der genannte Ortsteil ihr nicht widerspricht. Sonst bleibt die Adresse, wie sie ist, und das
// Gespraech fragt nach; geraten wird nie. Die Zone liest der Kern frisch unter dem Restaurant. Als Laufzeitrolle gegen
// echtes PostgreSQL.
//
// Die Zonennamen tragen hier kein „(erfunden)“: Der Zusatz waere selbst ein Wort des Namens und verwischte die Faelle
// „halber Name“ und „Zusatz“. Alle Namen, Strassen und Postleitzahlen sind erfunden.

const NORTH = 'Musterdorf/Nord';
const SOUTH = 'Musterdorf/Süd';
const WEST = 'Beispielheim-West';
const MIDDLE = 'Beispielheim-Mitte';
const AU_NORTH = 'Musterau Nord';
const AU_NORTH_EAST = 'Musterau Nord/Ost';
const BARE = 'Musterdorf';

const POSTAL = {
  musterdorf: '99171',
  beispielheim: '99172',
  musterau: '99173',
  // Eine Zone allein auf ihrer Postleitzahl.
  solo: '99174',
  moved: '99175',
  none: '99179',
} as const;

// Strasse, Hausnummer und Etage bleiben immer, wie der Gast sie nannte.
const SPOKEN = {
  street: 'Musterweg (erfunden)',
  house_number: '7',
  floor: '2. OG (erfunden)',
} as const;

type SpokenAddress = typeof SPOKEN & {
  readonly postal_code: string;
  readonly city_district?: string;
};

function at(postal_code: string, city_district?: string): SpokenAddress {
  return { ...SPOKEN, postal_code, ...(city_district === undefined ? {} : { city_district }) };
}

let migrator: DbClient;
let tenantA: string;
let tenantB: string;
const zones = {
  north: '',
  south: '',
  west: '',
  auNorth: '',
  northOfB: '',
};

beforeAll(async () => {
  migrator = await connectMigrator();
  tenantA = (await seedTenant(migrator, { name: 'Pizzeria Ortsbestätigung A (erfunden)' })).id;
  tenantB = (await seedTenant(migrator, { name: 'Pizzeria Ortsbestätigung B (erfunden)' })).id;
  zones.north = await seedDeliveryZone(migrator, tenantA, {
    name: NORTH,
    postalCode: POSTAL.musterdorf,
  });
  zones.south = await seedDeliveryZone(migrator, tenantA, {
    name: SOUTH,
    postalCode: POSTAL.musterdorf,
  });
  zones.west = await seedDeliveryZone(migrator, tenantA, {
    name: WEST,
    postalCode: POSTAL.beispielheim,
  });
  await seedDeliveryZone(migrator, tenantA, { name: MIDDLE, postalCode: POSTAL.beispielheim });
  zones.auNorth = await seedDeliveryZone(migrator, tenantA, {
    name: AU_NORTH,
    postalCode: POSTAL.musterau,
  });
  await seedDeliveryZone(migrator, tenantA, { name: AU_NORTH_EAST, postalCode: POSTAL.musterau });
  await seedDeliveryZone(migrator, tenantA, { name: BARE, postalCode: POSTAL.solo });
  // Restaurant B hat dieselben Namen auf derselben Postleitzahl: Verwechslungsgefahr.
  zones.northOfB = await seedDeliveryZone(migrator, tenantB, {
    name: NORTH,
    postalCode: POSTAL.musterdorf,
  });
  await seedDeliveryZone(migrator, tenantB, { name: SOUTH, postalCode: POSTAL.musterdorf });
});

afterAll(async () => {
  await closeQuietly(migrator);
});

function placeOf(
  tenantId: string,
  address: SpokenAddress,
  confirmedZoneId: string,
): Promise<unknown> {
  return withTenant(tenantId, (tx) => withConfirmedPlace(tx, address, confirmedZoneId));
}

// Pflege nach der Bestaetigung, als Eigentuemer unter dem Tenant (wie die Seeds).
async function changeZone(
  tenantId: string,
  zoneId: string,
  change: { readonly name?: string; readonly postalCode?: string; readonly archived?: true },
): Promise<void> {
  await runAsTenant(migrator, tenantId, () =>
    migrator.query(
      `update delivery_zones
          set name = coalesce($2, name),
              postal_code = coalesce($3, postal_code),
              archived_at = case when $4 then now() else archived_at end
        where id = $1`,
      [zoneId, change.name ?? null, change.postalCode ?? null, change.archived === true],
    ),
  );
}

describe('withConfirmedPlace takes the confirmed zone', () => {
  it.each<[string, string | undefined]>([
    ['no district is named', undefined],
    ['half the name is named', 'Nord'],
    ['the name comes with an addition', 'Musterdorf-Nord Ortskern'],
    ['the name is written as one word', 'Musterdorfnord'],
    ['the name is written in more words', 'Muster Dorf Nord'],
    ['one sound is off', 'Musterdorf Nort'],
    ['only case differs', 'musterdorf nord'],
    ['only punctuation differs', 'Musterdorf Nord'],
    ['case and punctuation differ', 'MUSTERDORF, NORD.'],
  ])('when %s', async (_label, district) => {
    expect(await placeOf(tenantA, at(POSTAL.musterdorf, district), zones.north)).toEqual({
      ...SPOKEN,
      postal_code: POSTAL.musterdorf,
      city_district: NORTH,
    });
  });

  it('takes it also for a postal code written with spaces, in the form of the zone', async () => {
    expect(await placeOf(tenantA, at(' 99 171 ', 'Nord'), zones.north)).toEqual({
      ...SPOKEN,
      postal_code: POSTAL.musterdorf,
      city_district: NORTH,
    });
  });

  it('takes the other side of a name the same way', async () => {
    expect(await placeOf(tenantA, at(POSTAL.beispielheim, 'West'), zones.west)).toEqual({
      ...SPOKEN,
      postal_code: POSTAL.beispielheim,
      city_district: WEST,
    });
  });

  it('reads the name of the zone afresh', async () => {
    const zone = await seedDeliveryZone(migrator, tenantA, {
      name: 'Probedorf-Alt',
      postalCode: POSTAL.moved,
    });
    await seedDeliveryZone(migrator, tenantA, { name: 'Probedorf-Neu', postalCode: POSTAL.moved });
    await changeZone(tenantA, zone, { name: 'Probedorf-Mitte' });
    expect(await placeOf(tenantA, at(POSTAL.moved), zone)).toEqual({
      ...SPOKEN,
      postal_code: POSTAL.moved,
      city_district: 'Probedorf-Mitte',
    });
  });
});

describe('withConfirmedPlace leaves the address as it is', () => {
  // Die Zone wird erst beim Aufruf gelesen; die Tabelle traegt deshalb Funktionen.
  it.each<[string, () => SpokenAddress, () => string]>([
    [
      'when the district is the exact name of another zone of the postal code',
      () => at(POSTAL.musterdorf, SOUTH),
      () => zones.north,
    ],
    [
      'when the district is the name of another zone in another spelling',
      () => at(POSTAL.musterdorf, ' musterdorf/süd '),
      () => zones.north,
    ],
    [
      'when the district is clearly another one',
      () => at(POSTAL.beispielheim, 'Beispielheim Ost'),
      () => zones.west,
    ],
    [
      'when only the other part of the name is named',
      () => at(POSTAL.beispielheim, 'Ost'),
      () => zones.west,
    ],
    [
      'when the district fits a zone of another postal code better',
      () => at(POSTAL.musterdorf, 'Musterdorf'),
      () => zones.north,
    ],
    [
      'when the district fits another zone of the same postal code better',
      () => at(POSTAL.musterau, 'Musterau-Nord-Ost'),
      () => zones.auNorth,
    ],
    ['when the postal code is another one', () => at(POSTAL.beispielheim), () => zones.north],
    ['when the postal code has only one zone', () => at(POSTAL.solo, 'Nord'), () => zones.north],
    ['when the postal code has no zone', () => at(POSTAL.none), () => zones.north],
    [
      'when the zone does not exist',
      () => at(POSTAL.musterdorf),
      () => '00000000-0000-4000-8000-000000000000',
    ],
  ])('%s', async (_label, address, confirmed) => {
    const spoken = address();
    expect(await placeOf(tenantA, spoken, confirmed())).toEqual(spoken);
  });

  it('when the confirmed zone was archived since', async () => {
    const zone = await seedDeliveryZone(migrator, tenantA, {
      name: 'Musterdorf/Alt',
      postalCode: POSTAL.musterdorf,
    });
    await changeZone(tenantA, zone, { archived: true });
    expect(await placeOf(tenantA, at(POSTAL.musterdorf), zone)).toEqual(at(POSTAL.musterdorf));
  });

  it('when the confirmed zone moved to another postal code since', async () => {
    const zone = await seedDeliveryZone(migrator, tenantA, {
      name: 'Musterdorf/Umzug',
      postalCode: POSTAL.musterdorf,
    });
    await changeZone(tenantA, zone, { postalCode: POSTAL.none });
    expect(await placeOf(tenantA, at(POSTAL.musterdorf), zone)).toEqual(at(POSTAL.musterdorf));
  });
});

describe('withConfirmedPlace and two restaurants', () => {
  it('never sees the zone of another restaurant, even with the same name and postal code', async () => {
    expect(await placeOf(tenantB, at(POSTAL.musterdorf), zones.north)).toEqual(
      at(POSTAL.musterdorf),
    );
    expect(await placeOf(tenantB, at(POSTAL.musterdorf, 'Nord'), zones.north)).toEqual(
      at(POSTAL.musterdorf, 'Nord'),
    );
  });

  it('takes the own zone of the other restaurant', async () => {
    expect(await placeOf(tenantB, at(POSTAL.musterdorf), zones.northOfB)).toEqual({
      ...SPOKEN,
      postal_code: POSTAL.musterdorf,
      city_district: NORTH,
    });
  });

  it('never takes a zone of the other restaurant into the own one', async () => {
    expect(await placeOf(tenantA, at(POSTAL.musterdorf), zones.northOfB)).toEqual(
      at(POSTAL.musterdorf),
    );
  });
});
