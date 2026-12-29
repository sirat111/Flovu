import {
  advanceOrder,
  businessDateFor,
  cancelOrder,
  createInvitation,
  createOrder,
  hashPin,
  openCallbackTicket,
  registerPrinter,
  resolveCallbackTicket,
  runDispatchPass,
} from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { importStreets } from '@fluvo/db/maintenance';
import {
  type DbClient,
  seedCategory,
  seedChoice,
  seedChoiceGroup,
  seedDevice,
  seedDeliveryZone,
  seedIngredient,
  seedItem,
  seedMenu,
  seedClosure,
  seedOpeningHours,
  seedOption,
  seedOptionVariantPrice,
  seedSiteHost,
  seedTenant,
  setRequireNameTakeaway,
  seedUser,
  seedVariant,
  sha256Hex,
} from '@fluvo/db/testing';
import type { Channel, CreateOrderInput, OpenCallbackTicketInput, UserRole } from '@fluvo/schemas';
import { invitationLink } from '../src/invitation-link.js';
import { createModuleRegistry } from '../src/modules.js';

// Testdaten fuer die Vorfuehrung am Geraet (ADR 0035 Punkt 7): ein erkennbar erfundenes
// Restaurant mit Karte, Liefergebiet, Oeffnungszeiten, Personen, einem Geraet und Bestellungen auf dem
// heutigen Geschaeftstag. Bestellungen laufen ueber die echten Kern-Befehle, damit Preise, Status und
// Event-Log so entstehen wie im Betrieb. Die DB setzt der Aufrufer zurueck (`pnpm seed`), nicht diese
// Funktion. Alle Namen, Adressen und Rufnummern sind erfunden.

export interface SeedDeps {
  now(): Date;
  newId(): string;
  randomBytes(size: number): Buffer;
}

type SeedRole = Extract<UserRole, 'owner' | 'annahme'>;

export interface SeedSummary {
  readonly tenantId: string;
  readonly businessDate: string;
  // Klartext genau einmal fuer das Hinterlegen am Geraet; gespeichert ist nur der Hash.
  readonly deviceToken: string;
  // Einmaliger Einrichtungs-Link fuer ein neues Geraet; ebenfalls nur hier im Klartext (ADR 0050 Punkt 2).
  readonly invitationLink: string;
  readonly staff: readonly {
    readonly userId: string;
    readonly displayName: string;
    readonly role: SeedRole;
    readonly pin: string;
  }[];
  readonly menuItemCount: number;
  // Lieferzonen mit Gebuehr, Mindestwert und ihrer PLZ fuer die Ausgabe.
  readonly deliveryZones: readonly {
    readonly name: string;
    readonly postalCode: string;
    readonly deliveryFeeCents: number;
    readonly minOrderCents: number;
  }[];
  readonly orderCountByStatus: Readonly<Record<string, number>>;
  readonly streetCount: number;
}

// Daran erkennt die Vorfuehrung das Testrestaurant wieder (`apps/api/demo/demo-live-inject.ts`).
export const DEMO_TENANT_NAME = 'Pizzeria Vorführung (erfunden)';
const TIMEZONE = 'Europe/Berlin';
// Erfundene PLZ im erkennbar unechten Bereich 999xx, wie die übrigen Gebiete.
const POSTAL_CODE = '99910';
const DEVICE_TOKEN_BYTES = 32;

// Feste Vorfuehr-PINs, damit man sie am Geraet eintippen kann; nur fuer die lokale Test-DB.
const STAFF: readonly {
  readonly displayName: string;
  readonly role: SeedRole;
  readonly pin: string;
}[] = [
  { displayName: 'Inhaber Test (erfunden)', role: 'owner', pin: '1357' },
  { displayName: 'Aushilfe Alex (erfunden)', role: 'annahme', pin: '2580' },
  { displayName: 'Aushilfe Kim (erfunden)', role: 'annahme', pin: '1470' },
];

// Lieferzonen als benannte Ortsteile mit genau einer PLZ (ADR 0053), im erkennbar unechten PLZ-Bereich 999xx.
// „Neudorf/Nord" und „Neudorf/Süd" teilen sich eine PLZ, der Name unterscheidet sie; „Altdorf" und „Teststadt/Mitte"
// stehen allein auf ihrer PLZ und gelten fuer die ganze PLZ.
const TOWN = 'Teststadt (erfunden)';
const MIDDLE = 'Teststadt/Mitte (erfunden)';
const ALTDORF = 'Altdorf (erfunden)';
const NEUDORF = 'Neudorf (erfunden)';
const NEUDORF_NORTH = 'Neudorf/Nord (erfunden)';
const NEUDORF_SOUTH = 'Neudorf/Süd (erfunden)';
const NEUDORF_POSTAL_CODE = '99912';

interface DemoZone {
  readonly name: string;
  readonly postalCode: string;
  readonly deliveryFeeCents: number;
  readonly minOrderCents: number;
  readonly deliveryTimeMinutes: number;
}

// Verschiedene Gebuehren und Mindestwerte je Zone; jeder Mindestwert liegt ueber dem guenstigsten
// Artikel, damit „unter Mindestwert" in jeder Zone vorfuehrbar ist.
const ZONES: readonly DemoZone[] = [
  {
    name: MIDDLE,
    postalCode: POSTAL_CODE,
    deliveryFeeCents: 250,
    minOrderCents: 1500,
    deliveryTimeMinutes: 30,
  },
  {
    name: ALTDORF,
    postalCode: '99911',
    deliveryFeeCents: 350,
    minOrderCents: 2000,
    // Auf dem Standard-Raster (15er bis 2 Std): Nur so ist der Wert der Zone vorausgewählt.
    deliveryTimeMinutes: 30,
  },
  {
    name: NEUDORF_NORTH,
    postalCode: NEUDORF_POSTAL_CODE,
    deliveryFeeCents: 350,
    minOrderCents: 2000,
    deliveryTimeMinutes: 30,
  },
  {
    name: NEUDORF_SOUTH,
    postalCode: NEUDORF_POSTAL_CODE,
    deliveryFeeCents: 450,
    minOrderCents: 2500,
    deliveryTimeMinutes: 45,
  },
];

// Mehrere Strassen mit „Lin" fuer die Auswahlliste. Auf einer PLZ mit nur einer Zone gehoert jede Strasse zu ihr; auf
// der geteilten PLZ 99912 nur die, deren Ortsteil wie eine Zone heisst („Lindenstieg" → Neudorf/Süd), so wird die
// Zone beim Waehlen uebernommen. „Lindenhof" (ohne Ortsteil) und „Lindenallee" (Ortsteil „Neudorf") liegen dort ohne
// eindeutige Zone — die Annahme waehlt sie selbst. Mindestens sechs „Lin"-Strassen, damit die Vorschlagsliste scrollt
// (Scrollen, Tastatur und axe im Ende-zu-Ende-Test).
const STREETS_CSV = [
  'street,city,district,postal_code',
  `Lindenweg (erfunden),${TOWN},,${POSTAL_CODE}`,
  `Am Testpark (erfunden),${TOWN},,${POSTAL_CODE}`,
  `Beispielallee (erfunden),${TOWN},,${POSTAL_CODE}`,
  `Linienweg (erfunden),${TOWN},${ALTDORF},99911`,
  `Am Dorfplatz (erfunden),${TOWN},${ALTDORF},99911`,
  `Lindenallee (erfunden),${TOWN},${NEUDORF},${NEUDORF_POSTAL_CODE}`,
  `Lindenhof (erfunden),${TOWN},,${NEUDORF_POSTAL_CODE}`,
  `Lindenring (erfunden),${TOWN},${ALTDORF},99911`,
  `Lindenstieg (erfunden),${TOWN},${NEUDORF_SOUTH},${NEUDORF_POSTAL_CODE}`,
  `Linsenweg (erfunden),${TOWN},,${POSTAL_CODE}`,
  `Am Teich (erfunden),${TOWN},${NEUDORF_NORTH},${NEUDORF_POSTAL_CODE}`,
].join('\n');

interface Variant {
  readonly id: string;
  readonly name: string;
}

interface MenuEntry {
  readonly itemId: string;
  readonly variants: readonly Variant[];
  readonly optionIds: readonly string[];
}

interface SeededMenu {
  readonly margherita: MenuEntry;
  readonly salami: MenuEntry;
  readonly spaghetti: MenuEntry;
  readonly cola: MenuEntry;
  readonly itemCount: number;
}

async function seedSizedItem(
  migrator: DbClient,
  tenantId: string,
  categoryId: string,
  item: {
    readonly name: string;
    readonly itemNumber: string;
    readonly taxRate: 'standard' | 'reduced';
    // `false` = „aus": steht auf der Karte, ist aber nicht bestellbar.
    readonly available?: boolean;
    readonly sizes: readonly { readonly name: string; readonly priceCents: number }[];
    readonly extras?: readonly {
      readonly name: string;
      readonly surchargeCents: readonly number[];
    }[];
    // Zutaten zum Weglassen mit dem Ausgleich, den sonst der Inhaber festlegt (ADR 0049).
    readonly ingredients?: readonly { readonly name: string; readonly creditCents: number }[];
  },
): Promise<MenuEntry> {
  const itemId = await seedItem(migrator, tenantId, categoryId, {
    name: item.name,
    itemNumber: item.itemNumber,
    taxRate: item.taxRate,
    available: item.available ?? true,
  });
  const variants: Variant[] = [];
  for (const [sortOrder, size] of item.sizes.entries()) {
    const id = await seedVariant(migrator, tenantId, itemId, { ...size, sortOrder });
    variants.push({ id, name: size.name });
  }
  const optionIds: string[] = [];
  for (const [sortOrder, extra] of (item.extras ?? []).entries()) {
    const optionId = await seedOption(migrator, tenantId, itemId, { name: extra.name, sortOrder });
    // Ein Aufpreis je Groesse, in derselben Reihenfolge wie `sizes`.
    for (const [index, variant] of variants.entries()) {
      const surchargeCents = extra.surchargeCents[index];
      if (surchargeCents === undefined) continue;
      await seedOptionVariantPrice(migrator, tenantId, {
        itemId,
        optionId,
        variantId: variant.id,
        surchargeCents,
      });
    }
    optionIds.push(optionId);
  }
  for (const [sortOrder, ingredient] of (item.ingredients ?? []).entries()) {
    await seedIngredient(migrator, tenantId, itemId, { ...ingredient, sortOrder });
  }
  return { itemId, variants, optionIds };
}

async function seedDemoMenu(migrator: DbClient, tenantId: string): Promise<SeededMenu> {
  const menuId = await seedMenu(migrator, tenantId);
  const pizza = await seedCategory(migrator, tenantId, menuId, { name: 'Pizza', sortOrder: 0 });
  const pasta = await seedCategory(migrator, tenantId, menuId, { name: 'Pasta', sortOrder: 1 });
  const drinks = await seedCategory(migrator, tenantId, menuId, { name: 'Getränke', sortOrder: 2 });

  const extras = [
    { name: 'extra Käse', surchargeCents: [100, 150] },
    { name: 'Zwiebeln', surchargeCents: [50, 80] },
  ];
  // Gezaehlt wird beim Anlegen, damit die Zusammenfassung nie von der Karte abweicht.
  let itemCount = 0;
  const addItem = (
    categoryId: string,
    item: Parameters<typeof seedSizedItem>[3],
  ): Promise<MenuEntry> => {
    itemCount += 1;
    return seedSizedItem(migrator, tenantId, categoryId, item);
  };
  const margherita = await addItem(pizza, {
    name: 'Pizza Margherita (erfunden)',
    itemNumber: '1',
    taxRate: 'reduced',
    sizes: [
      { name: 'klein', priceCents: 795 },
      { name: 'groß', priceCents: 1095 },
    ],
    extras,
  });
  const salami = await addItem(pizza, {
    name: 'Pizza Salami (erfunden)',
    itemNumber: '2',
    taxRate: 'reduced',
    sizes: [
      { name: 'klein', priceCents: 895 },
      { name: 'groß', priceCents: 1195 },
    ],
    extras,
    // Ein anderer Ausgleich als bei der Funghi: Der Inhaber legt ihn je Gericht und Zutat fest.
    ingredients: [{ name: 'Salami', creditCents: 80 }],
  });
  await addItem(pizza, {
    name: 'Pizza Funghi (erfunden)',
    itemNumber: '23',
    taxRate: 'reduced',
    sizes: [
      { name: 'klein', priceCents: 850 },
      { name: 'groß', priceCents: 1150 },
    ],
    extras,
    // Champignons so viel wert wie Zwiebeln bei „klein“: „ohne Champignons, dafür Zwiebeln“ bleibt dort beim
    // Preis, bei „groß“ bleibt ein Rest. Die übrigen Zutaten gleichen nichts aus.
    ingredients: [
      { name: 'Tomatensoße', creditCents: 0 },
      { name: 'Käse', creditCents: 0 },
      { name: 'Champignons', creditCents: 50 },
    ],
  });
  // „aus": steht auf der Karte und in der Suche, die Annahme kann ihn nicht waehlen.
  await addItem(pizza, {
    name: 'Pizza Tagesangebot (erfunden)',
    itemNumber: '24',
    taxRate: 'reduced',
    available: false,
    sizes: [
      { name: 'klein', priceCents: 900 },
      { name: 'groß', priceCents: 1200 },
    ],
    extras,
  });
  const spaghetti = await addItem(pasta, {
    name: 'Spaghetti Bolognese (erfunden)',
    itemNumber: '20',
    taxRate: 'reduced',
    sizes: [{ name: 'normal', priceCents: 950 }],
  });
  // Pflicht-Auswahl am Gericht (ADR 0055): die Nudelsorte muss gewählt werden, Tagliatelle kostet mehr.
  const casa = await addItem(pasta, {
    name: 'Pasta della Casa (erfunden)',
    itemNumber: '21',
    taxRate: 'reduced',
    sizes: [{ name: 'normal', priceCents: 990 }],
  });
  const noodles = await seedChoiceGroup(migrator, tenantId, casa.itemId, { name: 'Nudelsorte' });
  for (const [sortOrder, [name, surchargeCents]] of (
    [
      ['Spaghetti', 0],
      ['Rigatoni', 0],
      ['Tagliatelle', 50],
    ] as const
  ).entries()) {
    await seedChoice(migrator, tenantId, {
      itemId: casa.itemId,
      groupId: noodles,
      name,
      surchargeCents,
      sortOrder,
    });
  }
  const cola = await addItem(drinks, {
    name: 'Cola 0,33 l (erfunden)',
    itemNumber: '40',
    taxRate: 'standard',
    sizes: [{ name: '0,33 l', priceCents: 250 }],
  });
  return { margherita, salami, spaghetti, cola, itemCount };
}

function variantOf(entry: MenuEntry, index: number): string {
  const variant = entry.variants[index];
  if (variant === undefined) throw new Error('Testdaten: Groesse fehlt in der Karte');
  return variant.id;
}

function optionOf(entry: MenuEntry, index: number): string {
  const option = entry.optionIds[index];
  if (option === undefined) throw new Error('Testdaten: Extra fehlt in der Karte');
  return option;
}

// Verteilt ueber die Bestellarten, damit `delivery_address` nur bei Lieferungen erlaubt bleibt.
type DistributiveOmit<T, K extends PropertyKey> = T extends unknown ? Omit<T, K> : never;
type OrderDraft = DistributiveOmit<CreateOrderInput, 'channel' | 'actor' | 'idempotency_key'>;

// Was nach dem Anlegen mit der Bestellung geschieht — so entstehen offene und erledigte Zustaende.
type FollowUp = 'none' | 'delivered' | 'handed_over' | 'cancelled' | 'ended_unpaid';

interface DemoOrder {
  readonly draft: OrderDraft;
  readonly then: FollowUp;
  // Der eine Eingang gilt fuer alle Kanaele; die KI-Bestellung ist nur `channel='voice'`. Standard manual.
  readonly channel?: Channel;
  // Nach dem konsistenten Anlegen die Lieferadresse entfernen: so entsteht ein unvollstaendig
  // gespeicherter Beleg (kommt im Betrieb nicht vor), damit die Uebersicht „Bitte ansehen" ohne
  // Personendaten zeigt. Nur fuer Lieferungen sinnvoll.
  readonly breakDeliveryAddress?: boolean;
  // Am vorigen Geschaeftstag angelegt (Folgeschritt heute): so steht auf der Seite „Heute" eine
  // Bestellung mit „Vortag".
  readonly placedEarlierDay?: boolean;
}

// Eine Bestellung, die gestern angenommen und heute uebergeben wurde. Nur auf Wunsch (`pnpm seed`):
// die Grundform der Testdaten liegt ganz auf dem heutigen Geschaeftstag.
function earlierDayOrder(menu: SeededMenu): DemoOrder {
  return {
    then: 'handed_over',
    placedEarlierDay: true,
    draft: {
      order_type: 'pickup',
      contact_name: 'Abholung Nachtschicht (erfunden)',
      contact_phone: '+49 30 23125 109',
      items: [{ item_id: menu.salami.itemId, variant_id: variantOf(menu.salami, 0), quantity: 1 }],
    },
  };
}

// Ein Zeitpunkt auf dem vorigen Geschaeftstag: einen Tag zurueck, und solange die Tagesgrenze (oder ein
// 25-Stunden-Tag) ihn noch auf heute legt, stundenweise weiter.
const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
function onEarlierBusinessDay(now: Date): Date {
  const today = businessDateFor(now, TIMEZONE);
  let at = new Date(now.getTime() - 24 * HOUR_MS);
  while (businessDateFor(at, TIMEZONE) >= today) at = new Date(at.getTime() - HOUR_MS);
  return at;
}

function demoOrders(menu: SeededMenu): readonly DemoOrder[] {
  return [
    {
      then: 'none',
      // KI-Bestellung (Telefon) — unquittiert bis die Annahme sie quittiert.
      channel: 'voice',
      draft: {
        order_type: 'delivery',
        contact_name: 'Familie Muster (erfunden)',
        contact_phone: '+49 30 23125 101',
        delivery_address: {
          street: 'Lindenweg (erfunden)',
          house_number: '7',
          postal_code: POSTAL_CODE,
          floor: '2. OG',
        },
        items: [
          {
            item_id: menu.margherita.itemId,
            variant_id: variantOf(menu.margherita, 1),
            quantity: 2,
            option_ids: [optionOf(menu.margherita, 0)],
          },
        ],
      },
    },
    {
      then: 'none',
      // Zweite KI-Bestellung, damit die Jetzt-Leiste „+ 1 weitere" zeigt. Sie entsteht nach der
      // KI-Lieferung: die offene Liste kommt aelteste zuerst, so steht die Lieferung vorn in der Leiste.
      channel: 'voice',
      draft: {
        order_type: 'pickup',
        contact_name: 'Telefon-Abholung (erfunden)',
        contact_phone: '+49 30 23125 108',
        items: [
          { item_id: menu.spaghetti.itemId, variant_id: variantOf(menu.spaghetti, 0), quantity: 1 },
        ],
      },
    },
    {
      then: 'none',
      draft: {
        order_type: 'pickup',
        contact_name: 'Abholung Beispiel (erfunden)',
        contact_phone: '+49 30 23125 102',
        items: [
          {
            item_id: menu.salami.itemId,
            variant_id: variantOf(menu.salami, 0),
            quantity: 1,
            note: 'gut durchgebacken',
          },
        ],
      },
    },
    {
      then: 'none',
      draft: {
        order_type: 'takeaway',
        items: [
          { item_id: menu.spaghetti.itemId, variant_id: variantOf(menu.spaghetti, 0), quantity: 1 },
          { item_id: menu.cola.itemId, variant_id: variantOf(menu.cola, 0), quantity: 2 },
        ],
      },
    },
    {
      then: 'delivered',
      draft: {
        order_type: 'delivery',
        contact_name: 'Büro Testfirma (erfunden)',
        contact_phone: '+49 30 23125 103',
        delivery_address: {
          street: 'Am Testpark (erfunden)',
          house_number: '12a',
          postal_code: POSTAL_CODE,
        },
        items: [
          {
            item_id: menu.salami.itemId,
            variant_id: variantOf(menu.salami, 1),
            quantity: 1,
            option_ids: [optionOf(menu.salami, 1)],
          },
          {
            item_id: menu.margherita.itemId,
            variant_id: variantOf(menu.margherita, 1),
            quantity: 1,
          },
        ],
      },
    },
    {
      then: 'handed_over',
      draft: {
        order_type: 'pickup',
        contact_name: 'Abholung Probe (erfunden)',
        contact_phone: '+49 30 23125 104',
        items: [
          {
            item_id: menu.margherita.itemId,
            variant_id: variantOf(menu.margherita, 0),
            quantity: 1,
          },
        ],
      },
    },
    {
      then: 'cancelled',
      draft: {
        order_type: 'pickup',
        contact_name: 'Abholung Storno (erfunden)',
        contact_phone: '+49 30 23125 105',
        items: [
          { item_id: menu.spaghetti.itemId, variant_id: variantOf(menu.spaghetti, 0), quantity: 1 },
        ],
      },
    },
    {
      // Unvollstaendig gespeichert: eine Lieferung, deren Adresse fehlt. Steht nicht in der Spalte; nur der
      // Inhaber bekommt sie mit Nummer genannt (Decision D in order-reads, ADR 0041).
      then: 'none',
      breakDeliveryAddress: true,
      draft: {
        order_type: 'delivery',
        contact_name: 'Lieferung Unvollständig (erfunden)',
        contact_phone: '+49 30 23125 107',
        delivery_address: {
          street: 'Musterweg (erfunden)',
          house_number: '3',
          postal_code: POSTAL_CODE,
        },
        items: [
          {
            item_id: menu.margherita.itemId,
            variant_id: variantOf(menu.margherita, 1),
            quantity: 2,
          },
        ],
      },
    },
    {
      // „Nie abgeholt" — Schwund, eigenes Ende mit Pflichtgrund (K3, getrennt vom Storno).
      then: 'ended_unpaid',
      draft: {
        order_type: 'pickup',
        contact_name: 'Abholung Schwund (erfunden)',
        contact_phone: '+49 30 23125 106',
        items: [{ item_id: menu.cola.itemId, variant_id: variantOf(menu.cola, 0), quantity: 2 }],
      },
    },
    {
      // Regulaere Lieferung, deren Strasse und Hausnummer die Annahme noch nicht hat (ADR 0040, Nachtrag
      // 2026-11-04): Zone und Gebuehr kommen aus der PLZ. Zuletzt, damit die Nummern der anderen bleiben.
      then: 'none',
      draft: {
        order_type: 'delivery',
        contact_name: 'Lieferung ohne Straße (erfunden)',
        contact_phone: '+49 30 23125 110',
        delivery_address: { postal_code: POSTAL_CODE },
        items: [
          {
            item_id: menu.margherita.itemId,
            variant_id: variantOf(menu.margherita, 1),
            quantity: 2,
          },
        ],
      },
    },
  ];
}

async function placeOrder(
  tenantId: string,
  actorUserId: string,
  order: DemoOrder,
  deps: SeedDeps,
): Promise<void> {
  const actor = `user:${actorUserId}`;
  const channel = order.channel ?? 'manual';
  // Wie die Route: von Hand angelegt ist quittiert; was ohne Personal hereinkommt, legt der Akteur
  // seines Kanals an (`voice`, `website`) und bleibt unquittiert, bis die Annahme es quittiert (K3).
  const intake =
    channel === 'manual' ? { channel, actor, acknowledged: true } : { channel, actor: channel };
  const createDeps =
    order.placedEarlierDay === true
      ? { ...deps, now: () => onEarlierBusinessDay(deps.now()) }
      : deps;
  const created = await withTenant(tenantId, (tx) =>
    createOrder(
      tx,
      { ...order.draft, ...intake, idempotency_key: `seed-${deps.newId()}` },
      createDeps,
    ),
  );
  if (!created.ok) throw new Error(`Testdaten: Bestellung nicht angelegt (${created.error})`);
  if (order.breakDeliveryAddress === true) {
    // Adresse samt PLZ nachtraeglich entfernen (fluvo_app darf diese Spalten aendern) — so entsteht der
    // unvollstaendige Beleg, den die Uebersicht markiert. Mit PLZ waere sie eine regulaere Bestellung.
    await withTenant(tenantId, (tx) =>
      tx.execute(
        sql`update order_customer_details
               set delivery_street = null, delivery_house_number = null,
                   delivery_postal_code = null
             where order_id = ${created.order_id}`,
      ),
    );
  }
  const then = order.then;
  if (then === 'none') return;

  const base = { order_id: created.order_id, role: 'annahme', actor } as const;
  const error = await withTenant(tenantId, async (tx) => {
    if (then === 'cancelled') {
      const r = await cancelOrder(tx, { ...base, reason: 'kunde_abgesagt' }, deps);
      return r.ok ? undefined : r.error;
    }
    if (then === 'ended_unpaid') {
      // Pflichtgrund als Code (nie Freitext): nicht abgeholt.
      const r = await advanceOrder(
        tx,
        { ...base, to: 'ended_unpaid', reason: 'nicht_abgeholt' },
        deps,
      );
      return r.ok ? undefined : r.error;
    }
    const r = await advanceOrder(tx, { ...base, to: then }, deps);
    return r.ok ? undefined : r.error;
  });
  if (error !== undefined) throw new Error(`Testdaten: Folgeschritt fehlgeschlagen (${error})`);
}

async function countByStatus(tenantId: string): Promise<Record<string, number>> {
  const rows = await withTenant(tenantId, async (tx) => {
    const result = await tx.execute<{ status: string; n: string }>(
      sql`select status, count(*)::text as n from orders group by status order by status`,
    );
    return result.rows;
  });
  return Object.fromEntries(rows.map((row) => [row.status, Number(row.n)]));
}

export interface SeedOptions {
  // Zusaetzlich eine am Vortag angenommene, heute uebergebene Bestellung (fuer die Seite „Heute").
  readonly earlierDayOrder?: boolean;
  // Nach dem Anlegen der Bestellungen ab jetzt geschlossen: fuer Vorfuehrung und Ende-zu-Ende-Tests.
  readonly closedNow?: boolean;
  // Zusaetzlich ein angemeldeter Drucker, damit ein Nachdruck vorfuehrbar ist. Kein Geraet holt die Auftraege ab.
  readonly printer?: boolean;
  // Zusaetzlich Rueckruf-Zettel der Telefon-KI fuer den Abschnitt „Zurückrufen“ der Uebersicht.
  readonly callbacks?: boolean;
  // Zusaetzlich die Adressen von Website-Auftritten fuer dieses Restaurant (`site_hosts`, ADR 0078 Punkt 2). Nur auf
  // Wunsch: Eine Adresse gehoert hoechstens einem Restaurant, und die Seed-Tests legen mehrere in derselben DB an.
  // Ist eine Adresse schon vergeben, bricht der Lauf ab, statt sie zu ueberspringen oder umzuhaengen.
  readonly siteHosts?: readonly string[];
}

// Vorschau-Adressen der Beispiel-Auftritte der Website (`apps/site/auftritte/`), die `pnpm seed` eintraegt. Alle zeigen
// auf das eine Testrestaurant: Die Ende-zu-Ende-Tests gehen von genau einem Restaurant in den Testdaten aus.
export const DEMO_SITE_HOSTS: readonly string[] = [
  'beispiel-lumen.localhost',
  'beispiel-funke.localhost',
];

interface DemoCallback {
  readonly minutesAgo: number;
  readonly resolved?: boolean;
  readonly ticket: Omit<OpenCallbackTicketInput, 'conversation_ref'>;
}

const MAX_DRAIN_PASSES = 50;

// Gibt die Ereignisse der Testbestellungen an die Module weiter, solange es noch keinen Drucker gibt. Sonst legte
// der Server nach dem Start fuer jede Bestellung einen Erstdruck an, den niemand abholt, und jeder Nachdruck
// wuerde als „wartet schon“ abgelehnt.
async function drainDispatch(tenantId: string, deps: SeedDeps): Promise<void> {
  const registry = createModuleRegistry();
  for (let pass = 0; pass < MAX_DRAIN_PASSES; pass += 1) {
    const summary = await runDispatchPass(registry, {
      now: () => deps.now(),
      listTenants: () => Promise.resolve([tenantId]),
    });
    if (summary.dispatched === 0) return;
  }
  throw new Error('Testdaten: Ereignisse der Bestellungen nicht vollständig weitergegeben');
}

// Der Schluessel wird verworfen, weil sich in der Vorfuehrung kein Drucker anmeldet.
async function seedPrinter(tenantId: string, deps: SeedDeps): Promise<void> {
  await drainDispatch(tenantId, deps);
  const registered = await withTenant(tenantId, (tx) =>
    registerPrinter(
      tx,
      { role_of_caller: 'owner', actor: 'system', label: 'Vorführ-Drucker (erfunden)' },
      deps,
    ),
  );
  if (!registered.ok) throw new Error(`Testdaten: Drucker nicht angemeldet (${registered.error})`);
}

// Wie nach echten Gespraechen: mit Entwurf, mit Bestellung, ohne Nummer und ein schon erledigter.
function demoCallbacks(menu: SeededMenu, orderId: string): readonly DemoCallback[] {
  return [
    {
      minutesAgo: 18,
      ticket: {
        reason: 'asked_for_human',
        callback_phone: '+49 30 23125 121',
        draft: {
          order_type: 'delivery',
          contact_name: 'Rückruf Beispiel (erfunden)',
          delivery_address: {
            street: 'Lindenweg (erfunden)',
            house_number: '9',
            postal_code: POSTAL_CODE,
          },
          items: [
            {
              item_id: menu.salami.itemId,
              variant_id: variantOf(menu.salami, 1),
              quantity: 2,
              option_ids: [optionOf(menu.salami, 0)],
            },
            { item_id: menu.cola.itemId, variant_id: variantOf(menu.cola, 0), quantity: 1 },
          ],
        },
      },
    },
    {
      minutesAgo: 9,
      ticket: { reason: 'change_or_cancel', callback_phone: '+49 30 23125 101', order_id: orderId },
    },
    { minutesAgo: 3, ticket: { reason: 'asked_for_human', incomplete: true } },
    {
      minutesAgo: 55,
      resolved: true,
      ticket: { reason: 'allergy', callback_phone: '+49 30 23125 122' },
    },
  ];
}

async function seedCallbacks(
  tenantId: string,
  menu: SeededMenu,
  actor: string,
  deps: SeedDeps,
): Promise<void> {
  const orderId = await withTenant(tenantId, async (tx) => {
    const found = await tx.execute<{ id: string }>(
      sql`select id from orders where channel = 'voice' order by created_at, id limit 1`,
    );
    return found.rows[0]?.id;
  });
  if (orderId === undefined) throw new Error('Testdaten: keine Telefon-Bestellung für den Rückruf');
  for (const { ticket, minutesAgo, resolved } of demoCallbacks(menu, orderId)) {
    const opened = new Date(deps.now().getTime() - minutesAgo * MINUTE_MS);
    const done = await withTenant(tenantId, async (tx) => {
      const result = await openCallbackTicket(
        tx,
        { ...ticket, conversation_ref: deps.newId() },
        { ...deps, now: () => opened },
      );
      if (!result.ok) return result;
      return resolved === true
        ? resolveCallbackTicket(tx, { ticket_id: result.ticket_id, actor }, deps)
        : result;
    });
    if (!done.ok) throw new Error(`Testdaten: Rückruf-Zettel nicht angelegt (${done.error})`);
  }
}

// Ohne diese Ausnahmen haette das Testrestaurant rund um die Uhr offen. Bis 21 Uhr oeffnet es nach zwei
// Stunden, spaeter erst am naechsten Morgen; so nennt die Annahme „heute“ bzw. „morgen“.
async function closeFromNow(migrator: DbClient, tenantId: string, now: Date): Promise<void> {
  const hour = Number(
    new Intl.DateTimeFormat('en-GB', {
      timeZone: TIMEZONE,
      hour: '2-digit',
      hourCycle: 'h23',
    }).format(now),
  );
  const today = businessDateFor(now, TIMEZONE, '00:00');
  if (hour <= 21) {
    await seedClosure(migrator, tenantId, {
      kind: 'sonderzeit',
      dateFrom: today,
      dateTo: today,
      specialOpen: `${String(hour + 2).padStart(2, '0')}:00`,
      specialClose: '23:30',
    });
    return;
  }
  const tomorrow = new Date(Date.parse(`${today}T00:00:00.000Z`) + 86_400_000)
    .toISOString()
    .slice(0, 10);
  await seedClosure(migrator, tenantId, { kind: 'feiertag', dateFrom: today, dateTo: today });
  await seedClosure(migrator, tenantId, {
    kind: 'sonderzeit',
    dateFrom: tomorrow,
    dateTo: tomorrow,
    specialOpen: '11:00',
    specialClose: '22:00',
  });
}

export async function runSeed(
  migrator: DbClient,
  deps: SeedDeps,
  options: SeedOptions = {},
): Promise<SeedSummary> {
  const tenant = await seedTenant(migrator, {
    name: DEMO_TENANT_NAME,
    timezone: TIMEZONE,
  });

  // Beim Mitnehmen wird ein Name erwartet, damit der Hinweis „Name erwartet" auch dort vorfuehrbar ist
  // (Q62: nur Hinweis, das Anlegen sperrt nie).
  await setRequireNameTakeaway(migrator, tenant.id, true);

  const menu = await seedDemoMenu(migrator, tenant.id);

  for (const zone of ZONES) {
    await seedDeliveryZone(migrator, tenant.id, {
      name: zone.name,
      postalCode: zone.postalCode,
      deliveryFeeCents: zone.deliveryFeeCents,
      minOrderCents: zone.minOrderCents,
      deliveryTimeMinutes: zone.deliveryTimeMinutes,
    });
  }
  const streets = await importStreets(migrator, STREETS_CSV);

  // Jeden Tag rund um die Uhr geoeffnet, damit eine Vorfuehrung zu jeder Uhrzeit Lieferungen annimmt.
  // Ein Fenster 00:00–23:59 schloesse die letzte Minute vor Mitternacht aus (geschlossen); das zweite Fenster endet
  // deshalb um 00:00, was die Oeffnungsregel des Kerns als „ueber Mitternacht“ liest.
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenant.id, { weekday, openTime: '00:00', closeTime: '12:00' });
    await seedOpeningHours(migrator, tenant.id, { weekday, openTime: '12:00', closeTime: '00:00' });
  }

  const staff: SeedSummary['staff'][number][] = [];
  for (const person of STAFF) {
    const pinHash = await hashPin(person.pin, deps);
    const userId = await seedUser(migrator, tenant.id, {
      role: person.role,
      pinHash,
      displayName: person.displayName,
    });
    staff.push({ userId, ...person });
  }

  const deviceToken = deps.randomBytes(DEVICE_TOKEN_BYTES).toString('base64url');
  await seedDevice(migrator, tenant.id, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(deviceToken),
  });

  const owner = staff.find((person) => person.role === 'owner');
  if (owner === undefined) throw new Error('Testdaten: kein Inhaber angelegt');
  // `owner_reset` statt `owner_setup`: die Testdaten haben ihren einen Inhaber schon (ADR 0027 N1), und eine
  // Erst-Einladung legte einen zweiten an. Das Einloesen setzt deshalb seine PIN neu.
  const invitation = await createInvitation(
    { tenantId: tenant.id, purpose: 'owner_reset', userId: owner.userId, actor: 'system' },
    deps,
  );
  if (!invitation.ok) throw new Error(`Testdaten: Einladung nicht angelegt (${invitation.error})`);

  const counter = staff.find((person) => person.role === 'annahme');
  if (counter === undefined) throw new Error('Testdaten: keine Annahme-Person angelegt');
  const orders =
    options.earlierDayOrder === true
      ? [...demoOrders(menu), earlierDayOrder(menu)]
      : demoOrders(menu);
  for (const order of orders) {
    await placeOrder(tenant.id, counter.userId, order, deps);
  }
  if (options.closedNow === true) await closeFromNow(migrator, tenant.id, deps.now());
  if (options.printer === true) await seedPrinter(tenant.id, deps);
  if (options.callbacks === true)
    await seedCallbacks(tenant.id, menu, `user:${counter.userId}`, deps);
  // Als Eigentuemerin wie die uebrigen Testdaten: Die Laufzeitrolle darf in `site_hosts` nicht schreiben.
  for (const host of options.siteHosts ?? []) await seedSiteHost(migrator, tenant.id, host);

  return {
    tenantId: tenant.id,
    businessDate: businessDateFor(deps.now(), TIMEZONE),
    deviceToken,
    invitationLink: invitationLink(invitation.token),
    staff,
    menuItemCount: menu.itemCount,
    deliveryZones: ZONES.map((zone) => ({
      name: zone.name,
      postalCode: zone.postalCode,
      deliveryFeeCents: zone.deliveryFeeCents,
      minOrderCents: zone.minOrderCents,
    })),
    orderCountByStatus: await countByStatus(tenant.id),
    streetCount: streets.inserted + streets.skipped,
  };
}
