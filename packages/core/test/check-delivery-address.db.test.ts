import { checkDeliveryAddress, checkDeliveryZone } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  closeQuietly,
  connectMigrator,
  seedDeliveryZone,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { AddressCheck, ValidateAddressArgs } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Adresse und Zone pruefen fuer eine KI: mit PLZ ueber die Zuordnung der Zone, ohne PLZ ueber die Strassenliste des
// eigenen Liefergebiets. Anders als die Rechnung unterscheidet die Pruefung „keine Zone", „mehrdeutig" und „Zone
// liefert nicht", damit die KI richtig nachfragt. Die Hausnummer wird nicht geprueft (kein Geocoder). Als Laufzeitrolle
// gegen echtes PostgreSQL. Erfundene Strassen, Orte und PLZ, keine Personendaten.

const CENTRE = 'Prüfviertel-Mitte (erfunden)';
const NORTH = 'Prüfviertel-Nord (erfunden)';
const SOUTH = 'Prüfviertel-Süd (erfunden)';

const POSTAL = {
  centre: '99171',
  shared: '99172',
  noFee: '99173',
  outside: '99179',
} as const;

const STREETS = [
  { street: 'Prüfgasse (erfunden)', district: CENTRE, postalCode: POSTAL.centre },
  { street: 'Doppelweg (erfunden)', district: CENTRE, postalCode: POSTAL.centre },
  { street: 'Doppelweg (erfunden)', district: NORTH, postalCode: POSTAL.shared },
  { street: 'Fremdweg (erfunden)', district: null, postalCode: POSTAL.outside },
  // Auch in der PLZ zweier Zonen, ohne Ortsteil: dort ist die Zone nicht bestimmt.
  { street: 'Zwiegasse (erfunden)', district: CENTRE, postalCode: POSTAL.centre },
  { street: 'Zwiegasse (erfunden)', district: null, postalCode: POSTAL.shared },
  // Auch in der PLZ einer Zone, die nicht liefert.
  { street: 'Sperrgasse (erfunden)', district: CENTRE, postalCode: POSTAL.centre },
  { street: 'Sperrgasse (erfunden)', district: null, postalCode: POSTAL.noFee },
];

let migrator: DbClient;
let tenantId: string;
let centreZone: string;
let northZone: string;

beforeAll(async () => {
  migrator = await connectMigrator();
  // `streets` ist die gemeinsame Liste aller Restaurants; einmal fuer diese Datei.
  await importStreets(migrator, buildStreetCsv(STREETS));
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Adressprüfung (erfunden)' });
  tenantId = tenant.id;
  centreZone = await seedDeliveryZone(migrator, tenantId, {
    name: CENTRE,
    postalCode: POSTAL.centre,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
    deliveryTimeMinutes: 35,
  });
  northZone = await seedDeliveryZone(migrator, tenantId, {
    name: NORTH,
    postalCode: POSTAL.shared,
    deliveryFeeCents: 300,
    minOrderCents: 2000,
    deliveryTimeMinutes: null,
  });
  await seedDeliveryZone(migrator, tenantId, { name: SOUTH, postalCode: POSTAL.shared });
  await seedDeliveryZone(migrator, tenantId, {
    name: 'Prüfviertel-Ohne-Gebühr (erfunden)',
    postalCode: POSTAL.noFee,
    deliveryFeeCents: null,
  });
});

const MANY = {
  postal: '99176',
  names: [
    'Vielort-F (erfunden)',
    'Vielort-C (erfunden)',
    'Vielort-E (erfunden)',
    'Vielort-A (erfunden)',
    'Vielort-D (erfunden)',
    'Vielort-B (erfunden)',
  ],
} as const;

// Sechs Zonen einer PLZ, von denen eine nach dem Klang dem genannten Ortsteil gleicht; nach dem Namen stuende sie hinten.
const SOUNDS = {
  postal: '99177',
  names: [
    'Ahornfeld (erfunden)',
    'Buchenrain (erfunden)',
    'Eschenhag (erfunden)',
    'Lindenmoos (erfunden)',
    'Ulmenbach (erfunden)',
    'Zederngrund (erfunden)',
  ],
} as const;

// Zwei Zonen einer PLZ, deren Namen sich nur in der Unicode-Form unterscheiden: fuer die Zuordnung derselbe Name.
const TWINS = {
  lonely: { postal: '99174', twin: 'Prüfecke-Eins (erfunden)', other: 'Prüfhof-Eins (erfunden)' },
  pair: {
    postal: '99175',
    twin: 'Prüfecke-Zwei (erfunden)',
    others: ['Prüfhof-Zwei (erfunden)', 'Prüftor-Zwei (erfunden)'],
  },
} as const;

beforeAll(async () => {
  for (const { postal, twin } of [TWINS.lonely, TWINS.pair]) {
    await seedDeliveryZone(migrator, tenantId, { name: twin, postalCode: postal });
    await seedDeliveryZone(migrator, tenantId, { name: twin.normalize('NFD'), postalCode: postal });
  }
  await seedDeliveryZone(migrator, tenantId, {
    name: TWINS.lonely.other,
    postalCode: TWINS.lonely.postal,
  });
  for (const name of TWINS.pair.others) {
    await seedDeliveryZone(migrator, tenantId, { name, postalCode: TWINS.pair.postal });
  }
  // Sechs Zonen einer PLZ, absichtlich nicht nach Namen angelegt.
  for (const name of MANY.names) {
    await seedDeliveryZone(migrator, tenantId, { name, postalCode: MANY.postal });
  }
  for (const name of SOUNDS.names) {
    await seedDeliveryZone(migrator, tenantId, { name, postalCode: SOUNDS.postal });
  }
});

afterAll(async () => {
  await closeQuietly(migrator);
});

function check(args: ValidateAddressArgs): Promise<AddressCheck> {
  return withTenant(tenantId, (tx) => checkDeliveryAddress(tx, args));
}

const IN_CENTRE = {
  outcome: 'in_area',
  next_step: 'proceed',
  zone_name: CENTRE,
  delivery_fee_cents: 250,
  min_order_cents: 1500,
  delivery_time_minutes: 35,
  postal_code: POSTAL.centre,
  city_district: CENTRE,
} as const;

describe('checkDeliveryAddress with a postal code', () => {
  it('names zone, fee, minimum order and delivery time as stored', async () => {
    expect(await check({ postal_code: POSTAL.centre })).toEqual({
      ...IN_CENTRE,
      zone_id: centreZone,
    });
  });

  it('picks the zone of a shared postal code by its district, in any spelling', async () => {
    for (const district of [NORTH, 'prüfviertel-nord (erfunden)', `  ${NORTH} `]) {
      expect(
        await check({ postal_code: POSTAL.shared, city_district: district }),
        district,
      ).toEqual({
        outcome: 'in_area',
        next_step: 'proceed',
        zone_id: northZone,
        zone_name: NORTH,
        delivery_fee_cents: 300,
        min_order_cents: 2000,
        delivery_time_minutes: null,
        postal_code: POSTAL.shared,
        city_district: NORTH,
      });
    }
  });

  it('asks for the district when several zones share the postal code', async () => {
    const result = await check({ postal_code: POSTAL.shared });
    expect(result.outcome).toBe('ambiguous');
    if (result.outcome !== 'ambiguous') return;
    expect(result.next_step).toBe('ask_district');
    // Kein Ortsteil genannt: Es gibt nichts, das unbekannt waere.
    expect(result).not.toHaveProperty('reason');
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { postal_code: POSTAL.shared, city_district: NORTH },
        { postal_code: POSTAL.shared, city_district: SOUTH },
      ]),
    );
  });

  it('says outside the delivery area for a postal code without a zone', async () => {
    expect(await check({ postal_code: '99999' })).toEqual({
      outcome: 'outside_area',
      next_step: 'offer_alternative',
    });
  });

  it('says the zone does not deliver when its fee is not maintained', async () => {
    expect(await check({ postal_code: POSTAL.noFee })).toEqual({
      outcome: 'zone_unavailable',
      next_step: 'hand_to_human',
      reason: 'zone_incomplete',
    });
  });

  // Die Strassenliste kann Luecken haben: Eine unbekannte Strasse lehnt nichts ab.
  it('decides by postal code alone when the own area does not know the street', async () => {
    expect(await check({ street: 'Fremdweg (erfunden)', postal_code: POSTAL.centre })).toEqual({
      ...IN_CENTRE,
      zone_id: centreZone,
    });
  });
});

// Eine falsch verstandene PLZ schickt den Fahrer in den falschen Ort. Die Strassenliste des eigenen Gebiets zeigt sie.
describe('checkDeliveryAddress with a street that does not belong to the postal code', () => {
  const ELSEWHERE = { outcome: 'street_elsewhere', next_step: 'ask_postal_code' } as const;

  it('asks about the postal code when the own area knows the street only under another one', async () => {
    expect(
      await check({
        street: 'Prüfgasse (erfunden)',
        postal_code: POSTAL.shared,
        city_district: NORTH,
      }),
    ).toEqual({ ...ELSEWHERE, postal_codes: [POSTAL.centre] });
  });

  it.each([
    ['asks for a district', POSTAL.shared],
    ['refuses the address', POSTAL.outside],
    ['hands over to a person', POSTAL.noFee],
  ])('asks about it before it %s', async (_label, postalCode) => {
    expect(await check({ street: 'Prüfgasse (erfunden)', postal_code: postalCode })).toEqual({
      ...ELSEWHERE,
      postal_codes: [POSTAL.centre],
    });
  });

  it('names every other postal code of the street once', async () => {
    expect(
      await check({ street: 'doppelweg (ERFUNDEN)', postal_code: TWINS.lonely.postal }),
    ).toEqual({ ...ELSEWHERE, postal_codes: [POSTAL.centre, POSTAL.shared] });
  });

  it('is content when the street lies under this postal code, too', async () => {
    expect(
      await check({ street: 'Doppelweg (erfunden)', postal_code: ` ${POSTAL.centre} ` }),
    ).toEqual({ ...IN_CENTRE, zone_id: centreZone });
  });

  // Bleibt der Gast dabei, gilt sein Wort; die Liste entscheidet nie allein.
  it('takes the postal code the caller has confirmed', async () => {
    const args = {
      street: 'Doppelweg (erfunden)',
      postal_code: POSTAL.outside,
    };
    const confirmed = await withTenant(tenantId, (tx) =>
      checkDeliveryAddress(tx, args, { postalCodeConfirmed: true }),
    );
    expect(confirmed).toEqual({ outcome: 'outside_area', next_step: 'offer_alternative' });
  });

  it('never learns from the area of another restaurant', async () => {
    const other = await seedTenant(migrator, { name: 'Pizzeria Nachbar-Adresse (erfunden)' });
    await seedDeliveryZone(migrator, other.id, { name: NORTH, postalCode: POSTAL.shared });
    const args = { street: 'Prüfgasse (erfunden)', postal_code: POSTAL.shared };
    const answer = await withTenant(other.id, (tx) => checkDeliveryAddress(tx, args));
    expect(answer.outcome).toBe('in_area');
  });
});

describe('checkDeliveryAddress with two zones of the same name', () => {
  it('offers only districts that the choice can resolve', async () => {
    const result = await check({ postal_code: TWINS.pair.postal });
    expect(result.outcome).toBe('ambiguous');
    if (result.outcome !== 'ambiguous') return;
    expect(new Set(result.candidates)).toEqual(
      new Set(
        TWINS.pair.others.map((city_district) => ({
          postal_code: TWINS.pair.postal,
          city_district,
        })),
      ),
    );
    for (const candidate of result.candidates) {
      expect(await check(candidate), candidate.city_district).toMatchObject({ outcome: 'in_area' });
    }
  });

  it('hands over to a person when the named district fits both twins', async () => {
    expect(await check({ postal_code: TWINS.pair.postal, city_district: TWINS.pair.twin })).toEqual(
      { outcome: 'zone_unavailable', next_step: 'hand_to_human', reason: 'name_not_unique' },
    );
  });

  it('hands over to a person when no district is left to choose', async () => {
    expect(await check({ postal_code: TWINS.lonely.postal })).toEqual({
      outcome: 'zone_unavailable',
      next_step: 'hand_to_human',
      reason: 'name_not_unique',
    });
  });

  // Eine Rueckfrage mit nur einem Ort zur Wahl waere keine Wahl.
  it('hands over to a person for an unknown district when no two places are left to choose', async () => {
    expect(
      await check({
        postal_code: TWINS.lonely.postal,
        city_district: 'Gibtsnichtviertel (erfunden)',
      }),
    ).toEqual({
      outcome: 'zone_unavailable',
      next_step: 'hand_to_human',
      reason: 'name_not_unique',
    });
  });
});

// FA-01 7b: einmal nachfragen und die Orte nennen. Wie oft schon gefragt wurde, weiss nur das Gespraech; der Kern sagt
// nur, dass der genannte Ortsteil unbekannt ist.
describe('checkDeliveryAddress with a district that fits no zone', () => {
  it('asks for the district, names the places of the postal code and says the named one is unknown', async () => {
    for (const city_district of [
      'Gibtsnichtviertel (erfunden)',
      'Prüfviertel Nordd (erfunden)',
      'Nord',
    ]) {
      const result = await check({ postal_code: POSTAL.shared, city_district });
      expect(result, city_district).toMatchObject({
        outcome: 'ambiguous',
        next_step: 'ask_district',
        reason: 'district_unknown',
      });
      if (result.outcome !== 'ambiguous') return;
      expect(new Set(result.candidates), city_district).toEqual(
        new Set([
          { postal_code: POSTAL.shared, city_district: NORTH },
          { postal_code: POSTAL.shared, city_district: SOUTH },
        ]),
      );
    }
  });

  it('names a place that sounds like the named district first, even beyond the first five', async () => {
    const result = await check({ postal_code: SOUNDS.postal, city_district: 'Zedernngrund' });
    expect(result).toMatchObject({
      outcome: 'ambiguous',
      next_step: 'ask_district',
      reason: 'district_unknown',
    });
    if (result.outcome !== 'ambiguous') return;
    expect(result.candidates).toHaveLength(5);
    expect(result.candidates[0]).toEqual({
      postal_code: SOUNDS.postal,
      city_district: 'Zederngrund (erfunden)',
    });
  });

  it('asks for the postal code when a district named with the street fits none of its places', async () => {
    for (const args of [
      { street: 'Doppelweg (erfunden)', city_district: 'Gibtsnichtviertel (erfunden)' },
      { street: 'Prüfgasse (erfunden)', city_district: NORTH },
    ]) {
      expect(await check(args), JSON.stringify(args)).toEqual({
        outcome: 'street_not_found',
        next_step: 'ask_postal_code',
      });
    }
    expect(await check({ street: 'Prüfgasse (erfunden)', city_district: CENTRE })).toMatchObject({
      outcome: 'in_area',
      zone_id: centreZone,
    });
  });
});

describe('checkDeliveryAddress with many zones on one postal code', () => {
  it('offers the first five by name, the same on every call', async () => {
    const result = await check({ postal_code: MANY.postal });
    expect(result).toEqual({
      outcome: 'ambiguous',
      next_step: 'ask_district',
      candidates: [...MANY.names]
        .sort()
        .slice(0, 5)
        .map((city_district) => ({ postal_code: MANY.postal, city_district })),
    });
  });
});

describe('checkDeliveryAddress without a postal code', () => {
  it('resolves postal code and district from a street of the own area', async () => {
    for (const street of ['Prüfgasse (erfunden)', 'prüfgasse (erfunden)']) {
      expect(await check({ street }), street).toEqual({ ...IN_CENTRE, zone_id: centreZone });
    }
  });

  it('asks for the district when the street lies in several places', async () => {
    const result = await check({ street: 'Doppelweg (erfunden)' });
    expect(result.outcome).toBe('ambiguous');
    if (result.outcome !== 'ambiguous') return;
    expect(result.next_step).toBe('ask_district');
    expect(result).not.toHaveProperty('reason');
    expect(new Set(result.candidates)).toEqual(
      new Set([
        { postal_code: POSTAL.centre, city_district: CENTRE },
        { postal_code: POSTAL.shared, city_district: NORTH },
      ]),
    );
  });

  it('takes the district named after the question and then finds the zone', async () => {
    const asked = await check({ street: 'Doppelweg (erfunden)' });
    expect(asked).toMatchObject({ outcome: 'ambiguous', next_step: 'ask_district' });
    for (const city_district of [NORTH, '  prüfviertel-nord (erfunden) ']) {
      expect(await check({ street: 'Doppelweg (erfunden)', city_district }), city_district).toEqual(
        {
          outcome: 'in_area',
          next_step: 'proceed',
          zone_id: northZone,
          zone_name: NORTH,
          delivery_fee_cents: 300,
          min_order_cents: 2000,
          delivery_time_minutes: null,
          postal_code: POSTAL.shared,
          city_district: NORTH,
        },
      );
    }
  });

  it('never guesses a zone when the same street also lies where no zone is certain', async () => {
    for (const street of ['Zwiegasse (erfunden)', 'Sperrgasse (erfunden)']) {
      expect(await check({ street }), street).toEqual({
        outcome: 'street_not_found',
        next_step: 'ask_postal_code',
      });
    }
  });

  it('asks for the postal code when the street is unknown or outside the own area', async () => {
    for (const street of ['Fremdweg (erfunden)', 'Gibtsnichtweg (erfunden)']) {
      expect(await check({ street }), street).toEqual({
        outcome: 'street_not_found',
        next_step: 'ask_postal_code',
      });
    }
  });
});

describe('checkDeliveryAddress and the house number', () => {
  it('gives the same answer for any house number', async () => {
    const withoutNumber = await check({ street: 'Prüfgasse (erfunden)' });
    for (const house_number of ['1', '9999', '17b']) {
      expect(await check({ street: 'Prüfgasse (erfunden)', house_number }), house_number).toEqual(
        withoutNumber,
      );
      expect(await check({ postal_code: POSTAL.centre, house_number }), house_number).toEqual(
        withoutNumber,
      );
    }
  });
});

describe('checkDeliveryZone', () => {
  function zone(postal_code: string, city_district?: string) {
    return withTenant(tenantId, (tx) =>
      checkDeliveryZone(
        tx,
        city_district === undefined ? { postal_code } : { postal_code, city_district },
      ),
    );
  }

  it('tells no zone, an ambiguous zone and a zone that does not deliver apart', async () => {
    expect(await zone('99999')).toEqual({ kind: 'none' });
    expect(await zone(POSTAL.noFee)).toEqual({ kind: 'unavailable', reason: 'zone_incomplete' });
    const ambiguous = await zone(POSTAL.shared);
    expect(ambiguous.kind).toBe('ambiguous');
    if (ambiguous.kind === 'ambiguous') {
      expect(new Set(ambiguous.places)).toEqual(
        new Set([
          { postal_code: POSTAL.shared, city_district: NORTH },
          { postal_code: POSTAL.shared, city_district: SOUTH },
        ]),
      );
    }
  });

  it('names the terms of the zone it finds', async () => {
    expect(await zone(POSTAL.shared, NORTH)).toEqual({
      kind: 'zone',
      postal_code: POSTAL.shared,
      terms: {
        zone_id: northZone,
        zone_name: NORTH,
        delivery_fee_cents: 300,
        min_order_cents: 2000,
        delivery_time_minutes: null,
      },
    });
  });
});
