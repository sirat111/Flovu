import {
  countOrders,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedAlwaysOpen,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import {
  isAwaitingPlace,
  OrderPreviewResponseSchema,
  type OrderPreviewResponse,
} from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Vorschau" der Vorfuehrung: Die Annahme sieht beim Erfassen, was die Bestellung kostet und
// ob sie angenommen wuerde — Zone, Gebuehr, Mindestbestellwert, Lieferzeit, Summe — ohne dass etwas
// angelegt wird. Die Ausgabe nennt nur Betraege, Zonennamen und Codes, nie Personendaten.

const PIZZA = 'Pizza Vorschau (erfunden)';

interface PreviewRestaurant {
  readonly id: string;
  readonly pizza: Readonly<Record<'itemId' | 'variantId', string>>;
  readonly drink: Readonly<Record<'itemId' | 'variantId', string>>;
}

async function seedPreviewRestaurant(migrator: Migrator, name: string): Promise<PreviewRestaurant> {
  const tenant = await seedTenant(migrator, { name });
  const tree = await seedMenuTree(migrator, tenant.id);
  const pizza = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: PIZZA,
    variantName: 'normal',
    priceCents: 950,
  });
  const drink = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Limonade (erfunden)',
    variantName: '0,33 l',
    priceCents: 250,
    taxRate: 'reduced',
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Mitte (erfunden)',
    deliveryTimeMinutes: 35,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '99915' });
  await seedAlwaysOpen(migrator, tenant.id);
  return { id: tenant.id, pizza, drink };
}

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

function position(item: Readonly<Record<'itemId' | 'variantId', string>>, quantity: number) {
  return { item_id: item.itemId, variant_id: item.variantId, quantity };
}

// Beschreibt Rechnung und Urteil in einfachen Worten.
function describe(ui: DemoUi, body: OrderPreviewResponse): void {
  const { quote, verdict } = body;
  if (!quote.open) {
    ui.print(`       Geschlossen; wieder geöffnet: ${quote.reopens_at ?? 'keine Angabe'}`);
  } else if (quote.order_type === 'delivery') {
    if (isAwaitingPlace(quote.delivery)) {
      ui.print('       Noch kein Ort: Liefergebühr und Summe folgen mit dem Ort');
    } else if (quote.delivery.ok) {
      const t = quote.delivery.terms;
      const time =
        t.delivery_time_minutes === null ? 'keine Angabe' : `${t.delivery_time_minutes} Min.`;
      ui.print(
        `       Zone „${t.zone_name}": Gebühr ${euro(t.delivery_fee_cents)}, ` +
          `Mindestbestellwert ${euro(t.min_order_cents)}, Lieferzeit ${time}`,
      );
    } else {
      ui.print(`       Lieferung abgelehnt: ${quote.delivery.error}`);
    }
  }
  if (quote.goods.ok) {
    ui.print(`       Warenwert ${euro(quote.goods.subtotal_cents)}`);
  } else {
    ui.print(`       Position ${quote.goods.item_index + 1} abgelehnt: ${quote.goods.error}`);
  }
  if (quote.charge === null) {
    ui.print('       Keine Gesamtsumme (unvollständig)');
  } else {
    ui.print(`       Gesamtsumme ${euro(quote.charge.computed_total_cents)}`);
    if (quote.charge.kind === 'delivery' && quote.charge.minimum_order_shortfall_cents > 0) {
      ui.print(
        `       Bis zum Mindestbestellwert fehlen ${euro(quote.charge.minimum_order_shortfall_cents)}`,
      );
    }
  }
  const judged = verdict.ok
    ? 'würde angenommen'
    : 'incomplete' in verdict
      ? 'noch nicht beurteilbar'
      : `abgelehnt (${verdict.error})`;
  ui.print(`       Urteil: ${judged}`);
}

export async function demoOrdering(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    24,
    'Vorschau: was die Bestellung kostet, bevor sie angelegt wird',
    'Beim Erfassen fragt die Annahme den Server nach der Rechnung: Zone, Gebühr, Mindestbestellwert, Lieferzeit und Summe — dieselbe Rechnung, mit der die Bestellung später angelegt wird. Ablehnungen sind das Ergebnis, kein Fehler. Es wird nichts angelegt; Straße, Name oder Rufnummer werden abgelehnt (400), wenn sie mitgeschickt werden.',
  );
  const now = new Date();
  const r = await seedPreviewRestaurant(migrator, 'Pizzeria Vorschau Demo (erfunden)');
  const foreign = await seedPreviewRestaurant(migrator, 'Pizzeria Vorschau Fremd (erfunden)');
  const cookie = await seedAnnahmeCookie(migrator, r.id, now);
  const before = await countOrders(migrator, r.id);

  const app = buildApp({ deps: clockAt(now) });
  const ask = async (label: string, payload: Record<string, unknown>) => {
    const res = await ui.expectStatus(`POST /api/orders/preview — ${label}`, 200, () =>
      app.inject({ method: 'POST', url: '/api/orders/preview', headers: { cookie }, payload }),
    );
    const body = OrderPreviewResponseSchema.parse(res.json());
    describe(ui, body);
    return body;
  };
  try {
    ui.print('\n   (1) Lieferung: 2 × Pizza (je 9,50 €) in die Zone Mitte');
    const ok = await ask('Lieferung', {
      order_type: 'delivery',
      items: [position(r.pizza, 2)],
      delivery_address: { postal_code: '99915' },
    });
    ui.check(
      ok.verdict.ok && ok.quote.charge !== null && ok.quote.charge.computed_total_cents === 2150,
      'Summe 21,50 € = 19,00 € Ware + 2,50 € Gebühr, würde angenommen',
    );

    ui.print('\n   (2) Lieferung: 1 × Pizza — unter dem Mindestbestellwert');
    const below = await ask('unter Mindestwert', {
      order_type: 'delivery',
      items: [position(r.pizza, 1)],
      delivery_address: { postal_code: '99915' },
    });
    ui.check(
      below.quote.charge?.kind === 'delivery' &&
        below.quote.charge.minimum_order_shortfall_cents === 550 &&
        'error' in below.verdict &&
        below.verdict.error === 'below_minimum_order',
      'Fehlbetrag 5,50 € kommt vom Server; abgelehnt mit below_minimum_order',
    );

    ui.print('\n   (3) Lieferung an eine PLZ außerhalb des Liefergebiets');
    const outside = await ask('außerhalb', {
      order_type: 'delivery',
      items: [position(r.pizza, 2)],
      delivery_address: { postal_code: '99998' },
    });
    ui.check(
      outside.quote.goods.ok && outside.quote.charge === null,
      'Der Warenwert bleibt sichtbar, eine Gesamtsumme gibt es ohne Zone nicht',
    );

    ui.print('\n   (4) Mitnehmen: 1 × Pizza, 2 × Limonade');
    const takeaway = await ask('Mitnehmen', {
      order_type: 'takeaway',
      items: [position(r.pizza, 1), position(r.drink, 2)],
    });
    ui.check(
      takeaway.verdict.ok && takeaway.quote.charge?.computed_total_cents === 1450,
      'Ohne Zone, ohne Gebühr und ohne Mindestbestellwert: 14,50 €',
    );

    ui.print('\n   (5) Ein Artikel eines anderen Restaurants');
    const alien = await ask('fremder Artikel', {
      order_type: 'pickup',
      items: [position(foreign.pizza, 1)],
    });
    ui.check(
      !alien.quote.goods.ok && alien.quote.goods.error === 'not_found',
      'Für dieses Restaurant gibt es den Artikel nicht (not_found) — kein Hinweis auf das andere',
    );

    ui.print('\n   (6) Straße im Body');
    const rejected = await ui.expectStatus('POST /api/orders/preview mit Straße', 400, () =>
      app.inject({
        method: 'POST',
        url: '/api/orders/preview',
        headers: { cookie },
        payload: {
          order_type: 'delivery',
          items: [position(r.pizza, 2)],
          delivery_address: { postal_code: '99915', street: 'Lindenstraße (erfunden)' },
        },
      }),
    );
    ui.check(
      !rejected.body.includes('Lindenstraße') && !rejected.body.includes('99915'),
      'Abgelehnt, ohne die Eingabe zu wiederholen',
    );

    ui.check((await countOrders(migrator, r.id)) === before, 'Keine einzige Bestellung angelegt');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
