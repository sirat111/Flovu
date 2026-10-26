import {
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOption,
  seedOptionVariantPrice,
  seedOrderableItem,
  seedTenant,
  type DbClient,
  type OrderableItem,
} from '@fluvo/db/testing';

// Gemeinsame Ausgangslage der Tests fuer Rechnung und Urteil einer Bestellung: ein Tenant mit Karte
// (mit Extras in bewusst verdrehter Reihenfolge, einem ausverkauften Artikel, einem Extra ohne
// Aufpreis und einem Artikel ueber der Einzelpreis-Grenze), drei Zonen und Oeffnungszeit am Dienstag.
// Erfundene, erkennbar unechte Testdaten; keine Personendaten.

// 08:00 Europe/Berlin am Dienstag 2026-10-06, vor dem Oeffnungsfenster 11:00–22:00.
export const TUESDAY_BEFORE_OPEN_BERLIN = new Date('2026-10-06T06:00:00.000Z');

export const ZONE_CENTRE_NAME = 'Testviertel-Mitte (erfunden)';
export const ZONE_EDGE_NAME = 'Testviertel-Rand (erfunden)';

// PLZ der Zonen; `OUTSIDE` ist in keiner Zone gepflegt.
export const POSTAL = {
  centre: '99901',
  edge: '99902',
  noFee: '99903',
  outside: '99999',
} as const;

export interface QuoteOptions {
  readonly basil: string;
  readonly pineapple: string;
  readonly onion: string;
}

export interface QuoteFixture {
  readonly tenantId: string;
  // Rubrik der Karte, fuer Tests, die einen eigenen Artikel brauchen.
  readonly categoryId: string;
  readonly zoneCentre: string;
  readonly zoneEdge: string;
  // 1200 Cent, Steuersatz standard, drei Extras mit Aufpreis (50/100/150).
  readonly pizza: OrderableItem;
  readonly pizzaOptions: QuoteOptions;
  // 250 Cent, Steuersatz reduced.
  readonly drink: OrderableItem;
  // 795 Cent, unter dem Mindestbestellwert der Zone Mitte (1500).
  readonly small: OrderableItem;
  // „aus" (nicht verfuegbar).
  readonly soldOut: OrderableItem;
  // Artikel mit einem Extra, dem fuer die Variante der Aufpreissatz fehlt.
  readonly priceless: OrderableItem;
  readonly pricelessOption: string;
  // Einzelpreis 100 001 Cent, ueber der Einzelpreis-Grenze.
  readonly overUnit: OrderableItem;
  // 99 990 Cent: zehn Stueck liegen knapp unter der Summengrenze, erst mit Gebuehr darueber.
  readonly nearLimit: OrderableItem;
}

// `timezone`: Zeitzone des Tenants; ohne Angabe Europe/Berlin (Standard von `seedTenant`).
export async function seedQuoteFixture(
  migrator: DbClient,
  label: string,
  timezone?: string,
): Promise<QuoteFixture> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria ${label} (erfunden)`,
    ...(timezone === undefined ? {} : { timezone }),
  });
  const tenantId = tenant.id;
  const tree = await seedMenuTree(migrator, tenantId);

  const pizza = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Pizza Testfall (erfunden)',
    priceCents: 1200,
    taxRate: 'standard',
    variantName: 'gross',
  });
  // sort_order 1 zweimal: die Reihenfolge entscheidet dann der Name (Ananas vor Zwiebeln).
  const onion = await seedOption(migrator, tenantId, pizza.itemId, {
    name: 'Zwiebeln (erfunden)',
    sortOrder: 1,
  });
  const basil = await seedOption(migrator, tenantId, pizza.itemId, {
    name: 'Basilikum (erfunden)',
    sortOrder: 0,
  });
  const pineapple = await seedOption(migrator, tenantId, pizza.itemId, {
    name: 'Ananas (erfunden)',
    sortOrder: 1,
  });
  for (const [optionId, surchargeCents] of [
    [basil, 50],
    [pineapple, 100],
    [onion, 150],
  ] as const) {
    await seedOptionVariantPrice(migrator, tenantId, {
      itemId: pizza.itemId,
      optionId,
      variantId: pizza.variantId,
      surchargeCents,
    });
  }

  const drink = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Limonade (erfunden)',
    priceCents: 250,
    taxRate: 'reduced',
  });
  const small = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Pizza klein (erfunden)',
    priceCents: 795,
  });
  const soldOut = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Ausverkauft (erfunden)',
    priceCents: 900,
    available: false,
  });
  const priceless = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Ohne Aufpreis (erfunden)',
    priceCents: 1600,
  });
  const pricelessOption = await seedOption(migrator, tenantId, priceless.itemId, {
    name: 'Extra ohne Preis (erfunden)',
  });
  const overUnit = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Zu teuer (erfunden)',
    priceCents: 100_001,
  });
  const nearLimit = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
    name: 'Grossbestellung (erfunden)',
    priceCents: 99_990,
  });

  const zoneCentre = await seedDeliveryZone(migrator, tenantId, {
    name: ZONE_CENTRE_NAME,
    deliveryTimeMinutes: 35,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneCentre, { postalCode: POSTAL.centre });
  // Lieferzeit nicht gepflegt: bleibt „keine Angabe", keine Ablehnung.
  const zoneEdge = await seedDeliveryZone(migrator, tenantId, {
    name: ZONE_EDGE_NAME,
    deliveryTimeMinutes: null,
    deliveryFeeCents: 400,
    minOrderCents: 2000,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneEdge, { postalCode: POSTAL.edge });
  const zoneNoFee = await seedDeliveryZone(migrator, tenantId, {
    name: 'Testviertel-Ohne-Gebuehr (erfunden)',
    deliveryFeeCents: null,
  });
  await seedDeliveryZoneArea(migrator, tenantId, zoneNoFee, { postalCode: POSTAL.noFee });

  await seedOpeningHours(migrator, tenantId, { weekday: 2, openTime: '11:00', closeTime: '22:00' });

  return {
    tenantId,
    categoryId: tree.categoryId,
    zoneCentre,
    zoneEdge,
    pizza,
    pizzaOptions: { basil, pineapple, onion },
    drink,
    small,
    soldOut,
    priceless,
    pricelessOption,
    overUnit,
    nearLimit,
  };
}

// Zeilen, die der Tenant in den Bestell-Tabellen sieht — Grundlage fuer „es wird nichts geschrieben".
export const ORDER_WRITE_TABLES = [
  'orders',
  'order_items',
  'order_item_notes',
  'order_revisions',
  'order_customer_details',
  'order_events',
  'order_counters',
] as const;

export async function orderTableCounts(
  migrator: DbClient,
  tenantId: string,
): Promise<Record<(typeof ORDER_WRITE_TABLES)[number], number>> {
  return runAsTenant(migrator, tenantId, async () => {
    const counts: Partial<Record<(typeof ORDER_WRITE_TABLES)[number], number>> = {};
    for (const table of ORDER_WRITE_TABLES) {
      // Tabellenname aus der festen Liste oben, keine Eingabe.
      const res = await migrator.query<{ n: string }>(`select count(*)::text as n from ${table}`);
      counts[table] = Number(res.rows[0]?.n ?? '0');
    }
    return {
      orders: counts.orders ?? 0,
      order_items: counts.order_items ?? 0,
      order_item_notes: counts.order_item_notes ?? 0,
      order_revisions: counts.order_revisions ?? 0,
      order_customer_details: counts.order_customer_details ?? 0,
      order_events: counts.order_events ?? 0,
      order_counters: counts.order_counters ?? 0,
    };
  });
}
