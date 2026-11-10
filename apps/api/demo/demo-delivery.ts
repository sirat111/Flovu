import { importStreets } from '@fluvo/db/maintenance';
import { buildStreetCsv, seedDeliveryZone, seedTenant } from '@fluvo/db/testing';
import { DeliveryPlacesResponseSchema, StreetSearchResponseSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Orte und Strassen" der Vorfuehrung: je Lieferzone ein Ort unter dem Namen der Zone (ADR 0053) und
// Strassenvorschlaege mit ihrem Ort. Erfundene PLZ 9879x, erkennbar unechte Strassen; keine Personendaten — der
// Praefix steht nur im Body.

// Zwei Zonen auf derselben PLZ, der Name unterscheidet sie.
const NORTH = 'Demoort/Nord (erfunden)';
const SOUTH = 'Demoort/Süd (erfunden)';
// Allein auf ihrer PLZ: gilt fuer die ganze PLZ.
const VILLAGE = 'Demodorf (erfunden)';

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
    'Die Annahme sieht je Lieferzone einen Ort, benannt wie die Zone. Zwei Zonen dürfen dieselbe PLZ haben, der Name unterscheidet sie; steht eine Zone allein auf ihrer PLZ, gilt sie für die ganze PLZ. Eine Zone, die nicht liefert, wird nicht angeboten. Straßen werden nur aus diesen PLZ vorgeschlagen, jeweils mit der Zone, zu der sie eindeutig gehören. Welche Zone gilt, entscheidet beim Anlegen weiter der Server aus PLZ und Ortsteil.',
  );
  const now = new Date();
  await seedDemoStreets(migrator);
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Orte Demo (erfunden)' });
  await seedDeliveryZone(migrator, tenant.id, { name: NORTH, postalCode: '98791' });
  await seedDeliveryZone(migrator, tenant.id, { name: SOUTH, postalCode: '98791' });
  await seedDeliveryZone(migrator, tenant.id, { name: VILLAGE, postalCode: '98792' });
  // Eine Zone ohne Gebühr liefert nicht: sie wird nicht angeboten.
  await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone ohne Gebühr (erfunden)',
    postalCode: '98796',
    deliveryFeeCents: null,
  });
  const foreign = await seedTenant(migrator, { name: 'Pizzeria Orte Fremd (erfunden)' });
  await seedDeliveryZone(migrator, foreign.id, {
    name: 'Zone Fremd (erfunden)',
    postalCode: '98799',
  });
  const cookie = await seedAnnahmeCookie(migrator, tenant.id, now);

  const app = buildApp({ deps: clockAt(now) });
  try {
    ui.print('\n   (1) Orte des Liefergebiets:');
    const placesRes = await ui.expectStatus('GET /api/delivery-places', 200, () =>
      app.inject({ method: 'GET', url: '/api/delivery-places', headers: { cookie } }),
    );
    const { places, incomplete } = DeliveryPlacesResponseSchema.parse(placesRes.json());
    for (const place of places) {
      ui.print(`       • ${place.display_name} — PLZ ${place.postal_code}`);
    }
    const names = places.map((p) => p.display_name);
    ui.check(
      names.includes(NORTH) && names.includes(SOUTH),
      'Zwei Zonen auf derselben PLZ stehen unter ihrem Namen da',
    );
    ui.check(names.includes(VILLAGE), 'Eine Zone allein auf ihrer PLZ steht unter ihrem Namen da');
    for (const entry of incomplete) ui.print(`       Pflege-Hinweis (${entry.problem})`);
    ui.check(
      !places.some((p) => p.postal_code === '98796') &&
        incomplete.some((e) => e.problem === 'zone_incomplete'),
      'Eine Zone ohne Gebühr wird nicht angeboten, sondern als Pflege-Hinweis gemeldet',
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
    const placeNamed = (name: string) => places.find((p) => p.display_name === name)?.place_id;
    const avenue = suggestions.find((s) => s.street === 'Kastanienallee (erfunden)');
    ui.check(
      avenue !== undefined && avenue.place_id === placeNamed(NORTH),
      'Eine Straße, deren Ortsteil wie eine Zone heißt, bekommt genau diese Zone',
    );
    const lane = suggestions.find((s) => s.street === 'Kastanienweg (erfunden)');
    ui.check(
      lane !== undefined && lane.place_id === null,
      'Eine Straße ohne Ortsteil auf einer geteilten PLZ bekommt keinen Ort',
    );
    const square = suggestions.find((s) => s.street === 'Kastanienplatz (erfunden)');
    ui.check(
      square !== undefined && square.place_id === placeNamed(VILLAGE),
      'Eine Straße auf der PLZ einer einzigen Zone bekommt diese Zone',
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
