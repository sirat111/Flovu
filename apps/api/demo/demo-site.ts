import {
  fakeSiteLabel,
  seedCategory,
  seedItem,
  seedMenu,
  seedSiteHost,
  seedTenant,
  seedVariant,
} from '@fluvo/db/testing';
import { PublicMenuSchema, type PublicMenu } from '@fluvo/schemas/site';
import { buildApp } from '../src/app.js';
import { clockAt, seedStaffCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Website“ der Vorfuehrung (ADR 0078 Punkte 2, 5 und 6): Die Website holt die Karte ueber den oeffentlichen
// Leseweg und gibt dabei die Adresse mit, die der Gast aufgerufen hat. Gezeigt wird, dass jede Adresse nur die Karte
// ihres Restaurants bekommt, eine unbekannte Adresse nichts erfaehrt und eine Preisaenderung des Inhabers beim
// naechsten Abruf da ist. Restaurants, Gerichte und Adressen sind erfunden. Die Adressen entstehen je Lauf neu: Eine
// Adresse gehoert hoechstens einem Restaurant, und die der Testdaten bleiben den Testdaten.

type App = ReturnType<typeof buildApp>;

const PUBLIC_MENU = '/api/public/menu';
const NEUTRAL_BODY = JSON.stringify({ error: 'not_found' });

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

interface DishSpec {
  readonly name: string;
  readonly priceCents: number;
}

interface RestaurantSpec {
  readonly name: string;
  readonly hostLabel: string;
  readonly category: string;
  readonly dishes: readonly [DishSpec, ...DishSpec[]];
}

const NORTH: RestaurantSpec = {
  name: 'Pizzeria Nordlicht (erfunden)',
  hostLabel: 'beispiel-nordlicht',
  category: 'Pizza',
  dishes: [
    { name: 'Pizza Nordlicht (erfunden)', priceCents: 850 },
    { name: 'Pizza Polarstern (erfunden)', priceCents: 990 },
  ],
};

const SOUTH: RestaurantSpec = {
  name: 'Trattoria Südwind (erfunden)',
  hostLabel: 'beispiel-suedwind',
  category: 'Pasta',
  dishes: [
    { name: 'Penne Südwind (erfunden)', priceCents: 920 },
    { name: 'Lasagne Sonnenseite (erfunden)', priceCents: 1090 },
  ],
};

// Kein Preis, der schon auf einer der beiden Karten steht: So ist die Aenderung in der Ausgabe eindeutig.
const NEW_PRICE_CENTS = 950;

interface SeededDish extends DishSpec {
  readonly itemId: string;
  readonly variantId: string;
}

interface SiteRestaurant {
  readonly name: string;
  readonly tenantId: string;
  readonly host: string;
  readonly firstDish: SeededDish;
  readonly dishNames: readonly string[];
}

async function seedSiteRestaurant(
  migrator: Migrator,
  spec: RestaurantSpec,
): Promise<SiteRestaurant> {
  const tenant = await seedTenant(migrator, { name: spec.name });
  const menuId = await seedMenu(migrator, tenant.id);
  const categoryId = await seedCategory(migrator, tenant.id, menuId, { name: spec.category });
  const seedDish = async (dish: DishSpec, sortOrder: number): Promise<SeededDish> => {
    const itemId = await seedItem(migrator, tenant.id, categoryId, {
      name: dish.name,
      taxRate: 'reduced',
      sortOrder,
    });
    const variantId = await seedVariant(migrator, tenant.id, itemId, {
      name: 'normal',
      priceCents: dish.priceCents,
    });
    return { ...dish, itemId, variantId };
  };
  const [first, ...rest] = spec.dishes;
  const firstDish = await seedDish(first, 0);
  for (const [index, dish] of rest.entries()) await seedDish(dish, index + 1);
  // Als Eigentuemerin wie die uebrigen Testdaten: Die Laufzeitrolle darf in `site_hosts` nicht schreiben.
  const { host } = await seedSiteHost(
    migrator,
    tenant.id,
    `${fakeSiteLabel(spec.hostLabel)}.localhost`,
  );
  return {
    name: spec.name,
    tenantId: tenant.id,
    host,
    firstDish,
    dishNames: spec.dishes.map((dish) => dish.name),
  };
}

function getMenu(app: App, host: string) {
  return app.inject({
    method: 'GET',
    url: `${PUBLIC_MENU}?${new URLSearchParams({ host }).toString()}`,
  });
}

function dishNamesOf(menu: PublicMenu): string[] {
  return menu.categories.flatMap((category) => category.items.map((item) => item.name));
}

function priceOf(menu: PublicMenu, variantId: string): number | undefined {
  return menu.categories
    .flatMap((category) => category.items.flatMap((item) => item.variants))
    .find((variant) => variant.id === variantId)?.price_cents;
}

function printMenu(ui: DemoUi, menu: PublicMenu): void {
  for (const category of menu.categories) {
    ui.print(`       ${category.name}`);
    for (const item of category.items) {
      const prices = item.variants
        .map((variant) =>
          item.variants.length === 1
            ? euro(variant.price_cents)
            : `${variant.name} ${euro(variant.price_cents)}`,
        )
        .join(', ');
      ui.print(`         ${item.name}: ${prices}`);
    }
  }
}

// Ruft die Karte unter der Adresse ab und zeigt sie. Ohne lesbare Karte gibt es nichts weiter zu pruefen.
async function showMenu(
  app: App,
  ui: DemoUi,
  label: string,
  restaurant: SiteRestaurant,
): Promise<PublicMenu | undefined> {
  const res = await ui.expectStatus(label, 200, () => getMenu(app, restaurant.host));
  const menu = PublicMenuSchema.safeParse(res.json());
  if (!menu.success) {
    ui.check(false, 'Die Antwort ist eine lesbare Karte');
    return undefined;
  }
  printMenu(ui, menu.data);
  return menu.data;
}

function sameNames(left: readonly string[], right: readonly string[]): boolean {
  return [...left].sort().join('\n') === [...right].sort().join('\n');
}

export async function demoSite(migrator: Migrator, ui: DemoUi): Promise<void> {
  const now = new Date();
  const north = await seedSiteRestaurant(migrator, NORTH);
  const south = await seedSiteRestaurant(migrator, SOUTH);
  const owner = await seedStaffCookie(migrator, north.tenantId, now, 'owner');
  const app = buildApp({ deps: clockAt(now) });
  try {
    ui.heading(
      94,
      'Website: jede Adresse zeigt die Karte ihres Restaurants',
      'Zwei erfundene Restaurants, jedes mit eigener kleiner Karte und eigener Website-Adresse. Die Website fragt die Karte mit der Adresse ab, die der Gast aufgerufen hat. Jede Adresse bekommt nur die Karte ihres Restaurants.',
    );
    ui.print('   Die Adressen gelten nur für diesen Lauf; der Zusatz am Ende hält sie eindeutig.');
    ui.print(`\n   ${north.name} unter ${north.host}:`);
    const northMenu = await showMenu(app, ui, 'Karte unter der ersten Adresse abrufen', north);
    ui.print(`\n   ${south.name} unter ${south.host}:`);
    const southMenu = await showMenu(app, ui, 'Karte unter der zweiten Adresse abrufen', south);
    if (northMenu === undefined || southMenu === undefined) return;
    ui.check(
      sameNames(dishNamesOf(northMenu), north.dishNames) &&
        sameNames(dishNamesOf(southMenu), south.dishNames),
      'Jede Adresse zeigt genau die Gerichte ihres Restaurants',
    );
    ui.check(
      JSON.stringify(northMenu) !== JSON.stringify(southMenu),
      'Es sind zwei verschiedene Karten',
    );
    ui.check(
      !dishNamesOf(northMenu).some((name) => dishNamesOf(southMenu).includes(name)),
      'Kein Gericht des einen Restaurants steht auf der Karte des anderen',
    );

    ui.heading(
      95,
      'Website: eine unbekannte Adresse erfährt nichts',
      'Unter einer Adresse, die zu keinem Restaurant gehört, gibt es keine Karte. Die Antwort ist dieselbe wie für jede unbekannte Seite und wiederholt die Adresse nicht. So lässt sich von außen nicht herausfinden, welche Restaurants es gibt.',
    );
    const unknownHost = `${fakeSiteLabel('beispiel-unbekannt')}.localhost`;
    ui.print(`   Abruf unter ${unknownHost}:`);
    const unknown = await ui.expectStatus('Karte unter der unbekannten Adresse abrufen', 404, () =>
      getMenu(app, unknownHost),
    );
    ui.print(`       Antwort: ${unknown.body}`);
    ui.check(
      JSON.stringify(unknown.json()) === NEUTRAL_BODY,
      'Die Antwort sagt nur „nicht gefunden“, sonst nichts',
    );
    ui.check(!unknown.body.includes(unknownHost), 'Die Adresse steht nicht in der Antwort');
    ui.check(
      ![...north.dishNames, ...south.dishNames].some((name) => unknown.body.includes(name)),
      'Kein Gericht eines Restaurants steht in der Antwort',
    );

    const dish = north.firstDish;
    ui.heading(
      96,
      'Website: eine Preisänderung ist beim nächsten Abruf da',
      `Der Inhaber von ${north.name} ändert im Inhaber-Bereich den Preis eines Gerichts. Die Website hält keine eigene Kopie der Karte: Der nächste Abruf zeigt den neuen Preis. Die Karte des anderen Restaurants bleibt, wie sie war.`,
    );
    ui.print(`   ${dish.name}: bisher ${euro(dish.priceCents)}, künftig ${euro(NEW_PRICE_CENTS)}`);
    await ui.expectStatus('Inhaber ändert den Preis im Inhaber-Bereich', 200, () =>
      app.inject({
        method: 'POST',
        url: `/api/menu/items/${dish.itemId}/prices`,
        headers: { cookie: owner },
        payload: { variant_prices: [{ variant_id: dish.variantId, price_cents: NEW_PRICE_CENTS }] },
      }),
    );
    ui.print(`\n   ${north.name}, erneut abgerufen:`);
    const northAfter = await showMenu(
      app,
      ui,
      'Karte unter der ersten Adresse erneut abrufen',
      north,
    );
    ui.print(`\n   ${south.name}, erneut abgerufen:`);
    const southAfter = await showMenu(
      app,
      ui,
      'Karte unter der zweiten Adresse erneut abrufen',
      south,
    );
    if (northAfter === undefined || southAfter === undefined) return;
    ui.check(
      priceOf(northMenu, dish.variantId) === dish.priceCents &&
        priceOf(northAfter, dish.variantId) === NEW_PRICE_CENTS,
      `${dish.name} kostet jetzt ${euro(NEW_PRICE_CENTS)} statt ${euro(dish.priceCents)}`,
    );
    ui.check(
      JSON.stringify(southAfter) === JSON.stringify(southMenu),
      'Die Karte des anderen Restaurants ist unverändert',
    );
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
