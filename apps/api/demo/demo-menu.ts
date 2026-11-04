import {
  seedCategory,
  seedItem,
  seedMenu,
  seedOption,
  seedOptionVariantPrice,
  seedAlwaysOpen,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import { MenuSearchResponseSchema, OrderingMenuSchema } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Karte" der Vorfuehrung: die Speisekarte, wie die Annahme sie zum Bestellen bekommt, und
// die Artikelsuche per Nummer oder Name. Die Ausgabe nennt nur Karteneintraege — keine Personendaten.

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

interface DemoMenu {
  readonly id: string;
  readonly margherita: string;
  readonly special: string;
  readonly archived: string;
}

async function seedDemoMenu(migrator: Migrator, name: string): Promise<DemoMenu> {
  const tenant = await seedTenant(migrator, { name });
  await seedAlwaysOpen(migrator, tenant.id);
  const t = tenant.id;
  const menuId = await seedMenu(migrator, t);
  const pizza = await seedCategory(migrator, t, menuId, { name: 'Pizza (erfunden)' });
  const drinks = await seedCategory(migrator, t, menuId, {
    name: 'Getränke (erfunden)',
    sortOrder: 1,
  });
  const margherita = await seedItem(migrator, t, pizza, {
    name: 'Pizza Margherita (erfunden)',
    itemNumber: '23',
  });
  const small = await seedVariant(migrator, t, margherita, { name: 'klein', priceCents: 750 });
  const large = await seedVariant(migrator, t, margherita, {
    name: 'groß',
    priceCents: 1050,
    sortOrder: 1,
  });
  const cheese = await seedOption(migrator, t, margherita, { name: 'Extra Käse (erfunden)' });
  await seedOptionVariantPrice(migrator, t, {
    itemId: margherita,
    optionId: cheese,
    variantId: small,
    surchargeCents: 100,
  });
  await seedOptionVariantPrice(migrator, t, {
    itemId: margherita,
    optionId: cheese,
    variantId: large,
    surchargeCents: 150,
  });
  // Zwiebeln nur fuer „klein" gepflegt: fuer „groß" nicht bestellbar.
  const onion = await seedOption(migrator, t, margherita, {
    name: 'Zwiebeln (erfunden)',
    sortOrder: 1,
  });
  await seedOptionVariantPrice(migrator, t, {
    itemId: margherita,
    optionId: onion,
    variantId: small,
    surchargeCents: 80,
  });
  const special = await seedItem(migrator, t, pizza, {
    name: '23er Spezial (erfunden)',
    itemNumber: '40',
    sortOrder: 1,
  });
  await seedVariant(migrator, t, special, { name: 'Standard', priceCents: 1200 });
  const tonno = await seedItem(migrator, t, pizza, {
    name: 'Pizza Tonno (erfunden)',
    itemNumber: '31',
    sortOrder: 2,
    available: false,
  });
  await seedVariant(migrator, t, tonno, { name: 'Standard', priceCents: 1100 });
  const cola = await seedItem(migrator, t, drinks, { name: 'Cola (erfunden)', itemNumber: '90' });
  await seedVariant(migrator, t, cola, { name: '0,33 l', priceCents: 250 });
  const archived = await seedItem(migrator, t, pizza, {
    name: 'Alte Pizza (erfunden)',
    itemNumber: '99',
    archivedAt: '2026-10-01T00:00:00.000Z',
  });
  await seedVariant(migrator, t, archived, { name: 'Standard', priceCents: 800 });
  // Fehlpflege, die die Datenbank zulaesst: ein negativer Preis. Der Artikel faellt einzeln heraus.
  const broken = await seedItem(migrator, t, pizza, {
    name: 'Pizza Fehlpflege (erfunden)',
    itemNumber: '98',
    sortOrder: 3,
  });
  await seedVariant(migrator, t, broken, { name: 'Standard', priceCents: -100 });
  return { id: t, margherita, special, archived };
}

export async function demoMenu(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    25,
    'Karte zum Bestellen und Artikelsuche',
    'Die Annahme bekommt die Karte so, wie sie bestellt werden kann: Kategorien, Artikel mit Nummer, Größen mit Preis, Extras mit Aufpreis je Größe. Ein Artikel „aus" bleibt sichtbar, ein archivierter fehlt, ein Extra ohne Aufpreis für eine Größe ist dort nicht wählbar; ein kaputt gepflegter Artikel fällt einzeln heraus und steht als Pflege-Hinweis da. Die Suche findet per Nummer oder Name — die Nummer zuerst; der Suchbegriff steht nur im Body.',
  );
  const now = new Date();
  const r = await seedDemoMenu(migrator, 'Pizzeria Karte Demo (erfunden)');
  const foreign = await seedDemoMenu(migrator, 'Pizzeria Karte Fremd (erfunden)');
  const cookie = await seedAnnahmeCookie(migrator, r.id, now);
  const app = buildApp({ deps: clockAt(now) });
  try {
    ui.print('\n   (1) Die Karte:');
    const menuRes = await ui.expectStatus('GET /api/menu', 200, () =>
      app.inject({ method: 'GET', url: '/api/menu', headers: { cookie } }),
    );
    const menu = OrderingMenuSchema.parse(menuRes.json());
    for (const category of menu.categories) {
      ui.print(`       ${category.name}`);
      for (const item of category.items) {
        const number = item.item_number === null ? '   ' : `#${item.item_number.padEnd(2)}`;
        const sizes = item.variants.map((v) => `${v.name} ${euro(v.price_cents)}`).join(', ');
        ui.print(`         ${number} ${item.name}${item.available ? '' : ' — aus'}: ${sizes}`);
        for (const option of item.options) {
          const prices = item.variants
            .map((v) => {
              const s = option.surcharges.find((x) => x.variant_id === v.id);
              return `${v.name} ${s === undefined ? 'nicht wählbar' : `+${euro(s.surcharge_cents)}`}`;
            })
            .join(', ');
          ui.print(`              + ${option.name}: ${prices}`);
        }
      }
    }
    for (const entry of menu.incomplete) {
      const what =
        entry.problem === 'surcharge_missing'
          ? 'ein Extra ohne Aufpreis für eine Größe'
          : entry.problem === 'no_size'
            ? 'ein Artikel ohne Größe'
            : 'ein Artikel mit verletzter Pflege, einzeln ausgelassen';
      ui.print(`       Pflege-Hinweis (${entry.problem}): ${what}`);
    }
    const items = menu.categories.flatMap((c) => c.items);
    ui.check(
      !items.some((i) => i.id === r.archived),
      'Der archivierte Artikel steht nicht auf der Karte',
    );
    ui.check(
      menu.incomplete.some((e) => e.problem === 'invalid_item') &&
        !menuRes.body.includes('Fehlpflege'),
      'Der kaputt gepflegte Artikel fällt einzeln heraus — die Karte bleibt erreichbar',
    );
    ui.check(
      items.some((i) => !i.available),
      'Der Artikel „aus" steht da, gekennzeichnet — die Annahme kann ihn nennen',
    );
    ui.check(
      !menuRes.body.includes(foreign.margherita),
      'Nichts von der Karte des anderen Restaurants',
    );
    ui.check(
      !menuRes.body.includes('allergens') && !menuRes.body.includes('description'),
      'Ohne Allergene und Beschreibung',
    );

    ui.print('\n   (2) Suche nach „23":');
    const searchRes = await ui.expectStatus('POST /api/menu/search', 200, () =>
      app.inject({
        method: 'POST',
        url: '/api/menu/search',
        headers: { cookie },
        payload: { query: '23' },
      }),
    );
    const { suggestions } = MenuSearchResponseSchema.parse(searchRes.json());
    for (const s of suggestions) {
      ui.print(`       • ${s.item_number === null ? '' : `#${s.item_number} `}${s.name}`);
    }
    ui.check(
      suggestions[0]?.item_id === r.margherita && suggestions[1]?.item_id === r.special,
      'Erst der Artikel mit Nummer 23, dann der, dessen Name mit „23" beginnt',
    );
    ui.check(
      !searchRes.body.includes(foreign.margherita),
      'Die Nummer 23 des anderen Restaurants erscheint nie',
    );

    ui.print('\n   (3) Ungültige Suche (Steuerzeichen im Begriff):');
    const rejected = await ui.expectStatus('POST /api/menu/search mit Steuerzeichen', 400, () =>
      app.inject({
        method: 'POST',
        url: '/api/menu/search',
        headers: { cookie },
        payload: { query: 'Mar\u0007gherita' },
      }),
    );
    ui.check(!rejected.body.includes('gherita'), 'Die Ablehnung wiederholt die Eingabe nicht');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
