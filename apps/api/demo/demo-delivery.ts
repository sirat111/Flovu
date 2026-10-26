import { importStreets } from '@fluvo/db/maintenance';
import {
  buildStreetCsv,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedTenant,
} from '@fluvo/db/testing';
import { DeliveryPlacesResponseSchema, StreetSearchResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Orte und Strassen" der Vorfuehrung: die Orte des Liefergebiets mit abgeleitetem Namen und
// Strassenvorschlaege mit ihrem Ort. Erfundene PLZ 9879x, erkennbar unechte Strassen; keine
// Personendaten — der Praefix steht nur im Body.

const NORTH = 'Demoort-Nord (erfunden)';
// Zwei ganze PLZ im selben Ort: beide Namen bekommen die PLZ dazu.
const TWIN_TOWN = 'Demostadt (erfunden)';

async function seedDemoStreets(migrator: Migrator): Promise<void> {
  await importStreets(
    migrator,
    buildStreetCsv([
      {
        street: 'Kastanienallee (erfunden)',
        city: 'Demoort (erfunden)',
        district: NORTH,
        postalCode: '98791',
      },
      {
        street: 'Kastanienweg (erfunden)',
        city: 'Demoort (erfunden)',
        district: null,
        postalCode: '98791',
      },
      {
        street: 'Kastanienplatz (erfunden)',
        city: 'Demodorf (erfunden)',
        district: null,
        postalCode: '98792',
      },
      {
        street: 'Kastanienring (erfunden)',
        city: 'Erstdorf (erfunden)',
        district: null,
        postalCode: '98793',
      },
      {
        street: 'Kastaniengasse (erfunden)',
        city: 'Zweitdorf (erfunden)',
        district: null,
        postalCode: '98793',
      },
      {
        street: 'Kastanienstieg (erfunden)',
        city: TWIN_TOWN,
        district: null,
        postalCode: '98794',
      },
      {
        street: 'Kastanienpfad (erfunden)',
        city: TWIN_TOWN,
        district: null,
        postalCode: '98795',
      },
      {
        street: 'Kastanienhof (erfunden)',
        city: 'Fremdstadt (erfunden)',
        district: null,
        postalCode: '98799',
      },
    ]),
  );
}

export async function demoDelivery(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    26,
    'Orte des Liefergebiets und Straßenvorschläge',
    'Die Annahme sieht die Orte, in die das Restaurant liefert — benannt nach dem Ortsteil, eine ganze PLZ nach ihrem einzigen Ort, sonst „PLZ …"; kommt ein Name mehrfach vor, steht die PLZ dabei. Orte einer Zone, die nicht liefert, werden nicht angeboten. Straßen werden nur aus diesen PLZ vorgeschlagen, jeweils mit dem Ort, zu dem sie eindeutig gehören. Der Ort ist nur eine Hilfe: welche Zone gilt, entscheidet beim Anlegen weiter PLZ und Ortsteil.',
  );
  const now = new Date();
  await seedDemoStreets(migrator);
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Orte Demo (erfunden)' });
  const zone = await seedDeliveryZone(migrator, tenant.id, { name: 'Zone Demo (erfunden)' });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '98791', district: NORTH });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '98792' });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '98793' });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '98794' });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '98795' });
  // Eine Zone ohne Gebühr liefert nicht: ihr Ort wird nicht angeboten.
  const noFee = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone ohne Gebühr (erfunden)',
    deliveryFeeCents: null,
  });
  await seedDeliveryZoneArea(migrator, tenant.id, noFee, { postalCode: '98796' });
  const foreign = await seedTenant(migrator, { name: 'Pizzeria Orte Fremd (erfunden)' });
  const foreignZone = await seedDeliveryZone(migrator, foreign.id, {
    name: 'Zone Fremd (erfunden)',
  });
  await seedDeliveryZoneArea(migrator, foreign.id, foreignZone, { postalCode: '98799' });
  const cookie = await seedAnnahmeCookie(migrator, tenant.id, now);

  const app = buildApp({ deps: clockAt(now) });
  try {
    ui.print('\n   (1) Orte des Liefergebiets:');
    const placesRes = await ui.expectStatus('GET /api/delivery-places', 200, () =>
      app.inject({ method: 'GET', url: '/api/delivery-places', headers: { cookie } }),
    );
    const { places } = DeliveryPlacesResponseSchema.parse(placesRes.json());
    for (const place of places) {
      ui.print(
        `       • ${place.display_name} — PLZ ${place.postal_code}${place.district === null ? ', ganze PLZ' : ''}`,
      );
    }
    const names = places.map((p) => p.display_name);
    ui.check(names.includes(NORTH), 'Ein Gebiet mit Ortsteil heißt nach dem Ortsteil');
    ui.check(
      names.includes('Demodorf (erfunden)'),
      'Eine ganze PLZ mit einem einzigen Ort in der Straßenliste heißt nach diesem Ort',
    );
    ui.check(names.includes('PLZ 98793'), 'Eine PLZ mit mehreren Orten heißt „PLZ …"');
    ui.check(
      names.includes(`${TWIN_TOWN} (98794)`) && names.includes(`${TWIN_TOWN} (98795)`),
      'Zwei ganze PLZ im selben Ort: der Name bekommt die PLZ dazu, jeder Name bleibt eindeutig',
    );
    const { incomplete } = DeliveryPlacesResponseSchema.parse(placesRes.json());
    for (const entry of incomplete) ui.print(`       Pflege-Hinweis (${entry.problem})`);
    ui.check(
      !places.some((p) => p.postal_code === '98796') &&
        incomplete.some((e) => e.problem === 'zone_incomplete'),
      'Der Ort einer Zone ohne Gebühr wird nicht angeboten, sondern als Pflege-Hinweis gemeldet',
    );
    ui.check(!placesRes.body.includes('98799'), 'Kein Ort des anderen Restaurants');

    ui.print('\n   (2) Straßenvorschläge für „Kastan":');
    const searchRes = await ui.expectStatus('POST /api/streets/search', 200, () =>
      app.inject({
        method: 'POST',
        url: '/api/streets/search',
        headers: { cookie },
        payload: { prefix: 'Kastan' },
      }),
    );
    const { suggestions } = StreetSearchResponseSchema.parse(searchRes.json());
    const nameOf = new Map(places.map((p) => [p.place_id, p.display_name]));
    for (const s of suggestions) {
      const place =
        s.place_id === null ? 'Ort selbst wählen' : `Ort ${nameOf.get(s.place_id) ?? '—'}`;
      ui.print(`       • ${s.street}, ${s.postal_code} ${s.city ?? ''} → ${place}`);
    }
    const northPlace = places.find((p) => p.district === NORTH)?.place_id;
    const avenue = suggestions.find((s) => s.street === 'Kastanienallee (erfunden)');
    ui.check(
      avenue !== undefined && northPlace !== undefined && avenue.place_id === northPlace,
      'Eine Straße im Ortsteil bekommt genau diesen Ort',
    );
    const lane = suggestions.find((s) => s.street === 'Kastanienweg (erfunden)');
    ui.check(
      lane !== undefined && lane.place_id === null,
      'Eine Straße ohne Ortsteil in einer PLZ, die nur Ortsteil-Gebiete hat, bekommt keinen Ort',
    );
    ui.check(
      !searchRes.body.includes('Kastanienhof') && !searchRes.body.includes('98799'),
      'Straßen aus der PLZ des anderen Restaurants erscheinen nie',
    );

    ui.print('\n   (3) Kurzer Präfix:');
    const short = await ui.expectStatus('POST /api/streets/search mit einem Zeichen', 200, () =>
      app.inject({
        method: 'POST',
        url: '/api/streets/search',
        headers: { cookie },
        payload: { prefix: 'K' },
      }),
    );
    ui.check(short.body === '{"suggestions":[]}', 'Unter zwei Zeichen: leere Liste, kein Fehler');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
