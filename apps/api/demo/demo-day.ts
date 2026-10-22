import { advanceOrder, cancelOrder, createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  freshToken,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedDevice,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedSession,
  seedTenant,
  seedUser,
  sha256Hex,
} from '@fluvo/db/testing';
import {
  DayOrdersResponseSchema,
  PhoneSuffixSearchResponseSchema,
  type AdvanceOrderInput,
} from '@fluvo/schemas';
import { randomBytes, randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { COOKIE_NAME } from '../src/plugins/auth.js';

// Abschnitt „Heute" der Vorführung: Tagesliste in jedem Zustand und Suche nach dem Rufnummern-Ende.
// Eigene Datei, damit `demo.ts` nicht weiter waechst; die Ausgabe-Helfer reicht `demo.ts` herein. Die
// Ausgabe nennt nur Bestellnummern, Zustaende und Grund-Codes — nie Name, Strasse oder Rufnummer.

type App = ReturnType<typeof buildApp>;
type Injected = Awaited<ReturnType<App['inject']>>;
type Migrator = Parameters<typeof seedTenant>[0];

export interface DemoUi {
  readonly print: (text: string) => void;
  readonly heading: (step: number, title: string, explanation: string) => void;
  readonly check: (ok: boolean, label: string) => void;
  readonly expectStatus: (
    label: string,
    expected: number,
    request: () => Promise<Injected>,
  ) => Promise<Injected>;
}

const DAY_MS = 24 * 60 * 60 * 1000;
// Weit genug zurueck, dass der Zeitpunkt sicher in einem frueheren Geschaeftstag liegt (auch am
// 25-Stunden-Tag der Zeitumstellung).
const EARLIER_DAY_MS = 26 * 60 * 60 * 1000;
const ACTOR = `user:${randomUUID()}`;
const SUFFIX = '222';

type DemoRestaurant = Readonly<Record<'id' | 'itemId' | 'variantId', string>>;

async function seedDayRestaurant(migrator: Migrator, name: string): Promise<DemoRestaurant> {
  const tenant = await seedTenant(migrator, { name });
  const tree = await seedMenuTree(migrator, tenant.id);
  const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Margherita (erfunden)',
    variantName: 'normal',
    priceCents: 850,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Heute (erfunden)',
    deliveryFeeCents: 200,
    minOrderCents: 0,
  });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: '10115' });
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenant.id, { weekday, openTime: '00:00', closeTime: '23:59' });
  }
  return { id: tenant.id, itemId: item.itemId, variantId: item.variantId };
}

async function seedAnnahmeCookie(migrator: Migrator, tenantId: string, now: Date): Promise<string> {
  const userId = await seedUser(migrator, tenantId, {
    role: 'annahme',
    pinHash: null,
    displayName: 'Annahme Heute (erfunden)',
  });
  const deviceId = await seedDevice(migrator, tenantId, {
    kind: 'annahme_tablet',
    tokenHash: sha256Hex(freshToken()),
  });
  const sessionToken = freshToken();
  await seedSession(migrator, tenantId, {
    userId,
    deviceId,
    tokenHash: sha256Hex(sessionToken),
    createdAt: now,
    expiresAt: new Date(now.getTime() + DAY_MS),
  });
  return `${COOKIE_NAME}=${sessionToken}`;
}

function clockAt(at: Date) {
  return {
    now: (): Date => at,
    newId: (): string => randomUUID(),
    randomBytes: (size: number): Buffer => randomBytes(size),
  };
}

interface Placed {
  readonly orderId: string;
  readonly orderNumber: string;
}

async function placePickup(
  r: DemoRestaurant,
  at: Date,
  phone: string | undefined,
  label: string,
): Promise<Placed> {
  const result = await withTenant(r.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'pickup',
        channel: 'manual',
        actor: ACTOR,
        idempotency_key: `demo-day-${label}-${randomUUID()}`,
        contact_name: 'Abholer (erfunden)',
        ...(phone === undefined ? {} : { contact_phone: phone }),
        items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 1 }],
      },
      clockAt(at),
    ),
  );
  if (!result.ok) throw new Error(`Heute: Abholung „${label}" nicht angelegt (${result.error})`);
  return { orderId: result.order_id, orderNumber: result.order_number };
}

async function placeDelivery(r: DemoRestaurant, at: Date): Promise<Placed> {
  const result = await withTenant(r.id, (tx) =>
    createOrder(
      tx,
      {
        order_type: 'delivery',
        channel: 'voice',
        actor: 'voice',
        idempotency_key: `demo-day-delivery-${randomUUID()}`,
        contact_name: 'Familie Beispiel (erfunden)',
        delivery_address: {
          street: 'Lindenstraße (erfunden)',
          house_number: '3',
          postal_code: '10115',
        },
        items: [{ item_id: r.itemId, variant_id: r.variantId, quantity: 2 }],
      },
      clockAt(at),
    ),
  );
  if (!result.ok) throw new Error(`Heute: Lieferung nicht angelegt (${result.error})`);
  return { orderId: result.order_id, orderNumber: result.order_number };
}

async function advance(
  r: DemoRestaurant,
  order: Placed,
  to: 'delivered' | 'handed_over' | 'ended_unpaid',
  at: Date,
): Promise<void> {
  const base = { order_id: order.orderId, role: 'annahme', actor: ACTOR } satisfies Pick<
    AdvanceOrderInput,
    'order_id' | 'role' | 'actor'
  >;
  const input: AdvanceOrderInput =
    to === 'ended_unpaid' ? { ...base, to, reason: 'nicht_abgeholt' } : { ...base, to };
  const result = await withTenant(r.id, (tx) => advanceOrder(tx, input, clockAt(at)));
  if (!result.ok) throw new Error(`Heute: Übergang nach ${to} fehlgeschlagen (${result.error})`);
}

export async function demoDayList(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    22,
    'Heute: alle Bestellungen des Geschäftstags und die Suche nach dem Ende der Rufnummer',
    'Die Seite „Heute" zeigt jede Bestellung des Tages — offen, geliefert, übergeben, storniert (mit Grund), nicht abgeholt (mit Grund) — und auch eine von gestern, die heute beendet wurde. Eine gestern offen gebliebene steht dort nicht (sie steht in der Übersicht). Die Suche nach den letzten Ziffern der Rufnummer liefert nur IDs; eine Bestellung eines anderen Restaurants mit derselben Endung erscheint nie.',
  );
  // Endereignisse stempelt die DB mit ihrer echten Uhr; darum laeuft der Abschnitt mit der echten
  // Serveruhr (wie die Uebersicht).
  const now = new Date();
  const earlier = new Date(now.getTime() - EARLIER_DAY_MS);
  const r = await seedDayRestaurant(migrator, 'Pizzeria Heute Demo (erfunden)');
  const cookie = await seedAnnahmeCookie(migrator, r.id, now);

  const open = await placeDelivery(r, now);
  const delivered = await placeDelivery(r, now);
  await advance(r, delivered, 'delivered', now);
  const handedOver = await placePickup(r, now, '0 30 / 23125-222', 'handed');
  await advance(r, handedOver, 'handed_over', now);
  const unpaid = await placePickup(r, now, undefined, 'unpaid');
  await advance(r, unpaid, 'ended_unpaid', now);
  const cancelled = await placePickup(r, now, '+49 30 23125 222', 'cancelled');
  const cancelResult = await withTenant(r.id, (tx) =>
    cancelOrder(
      tx,
      { order_id: cancelled.orderId, role: 'annahme', actor: ACTOR, reason: 'kunde_abgesagt' },
      clockAt(now),
    ),
  );
  if (!cancelResult.ok) throw new Error(`Heute: Storno fehlgeschlagen (${cancelResult.error})`);
  const fromEarlierDay = await placePickup(r, earlier, '+49 30 23125 222', 'earlier-ended');
  await advance(r, fromEarlierDay, 'handed_over', now);
  const openFromEarlierDay = await placePickup(r, earlier, '+49 30 23125 222', 'earlier-open');
  const otherPhone = await placePickup(r, now, '+49 30 23125 223', 'other-ending');

  // Ein anderes Restaurant mit gleicher Rufnummern-Endung, heute angelegt.
  const foreign = await seedDayRestaurant(migrator, 'Pizzeria Heute Fremd (erfunden)');
  const foreignOrder = await placePickup(foreign, now, '+49 30 23125 222', 'foreign');

  const app = buildApp({ deps: clockAt(now) });
  try {
    ui.print('\n   (1) Alle Bestellungen des Geschäftstags:');
    const dayRes = await ui.expectStatus('GET /api/orders?view=day', 200, () =>
      app.inject({ method: 'GET', url: '/api/orders?view=day', headers: { cookie } }),
    );
    const day = DayOrdersResponseSchema.parse(dayRes.json());
    ui.print(`       Geschäftstag ${day.business_date}, ${day.orders.length} Bestellungen:`);
    for (const order of day.orders) {
      const reason = order.reason_code === null ? '' : ` (Grund: ${order.reason_code})`;
      const ended = order.ended_at === null ? 'offen' : 'beendet';
      ui.print(
        `       • #${order.order_number} ${order.order_type} · ${order.status}${reason} · ${ended} · ` +
          `Tag ${order.business_date}`,
      );
    }
    const listed = new Map(day.orders.map((order) => [order.id, order]));
    ui.check(
      [open, delivered, handedOver, unpaid, cancelled, otherPhone].every((o) =>
        listed.has(o.orderId),
      ),
      'Offen, geliefert, übergeben, nicht abgeholt und storniert stehen in einer Liste',
    );
    ui.check(
      listed.get(cancelled.orderId)?.reason_code === 'kunde_abgesagt' &&
        listed.get(unpaid.orderId)?.reason_code === 'nicht_abgeholt',
      'Storno und „nicht abgeholt" tragen ihren Grund als Code',
    );
    ui.check(
      listed.has(fromEarlierDay.orderId) &&
        listed.get(fromEarlierDay.orderId)?.business_date !== day.business_date,
      'Eine Bestellung eines früheren Tages, heute übergeben, steht dabei — mit ihrem Geschäftstag',
    );
    ui.check(
      !listed.has(openFromEarlierDay.orderId),
      'Eine an einem früheren Tag offen gebliebene Bestellung steht NICHT dabei (sie steht in der Übersicht)',
    );
    ui.check(!listed.has(foreignOrder.orderId), 'Keine Bestellung des anderen Restaurants');
    ui.check(
      !dayRes.body.includes('contact_phone') && !dayRes.body.includes('23125'),
      'Die Tagesliste enthält keine Rufnummer',
    );

    ui.print(`\n   (2) Suche nach dem Ende der Rufnummer (nur im Body, Antwort nur IDs):`);
    const searchRes = await ui.expectStatus('POST /api/orders/search', 200, () =>
      app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie },
        payload: { phone_suffix: SUFFIX },
      }),
    );
    const hits = PhoneSuffixSearchResponseSchema.parse(searchRes.json()).order_ids;
    for (const id of hits) {
      ui.print(`       • Endung trifft Bestellung Nr. ${listed.get(id)?.order_number ?? '—'}`);
    }
    const hitSet = new Set(hits);
    ui.check(
      [handedOver, cancelled, fromEarlierDay].every((o) => hitSet.has(o.orderId)) &&
        hits.length === 3,
      'Getroffen werden genau die Bestellungen des Tages mit dieser Endung — auch mit Leer- und Trennzeichen in der Nummer',
    );
    ui.check(
      !hitSet.has(foreignOrder.orderId),
      'Die Bestellung des anderen Restaurants mit gleicher Endung erscheint nie',
    );
    ui.check(
      !hitSet.has(openFromEarlierDay.orderId) && !hitSet.has(otherPhone.orderId),
      'Nicht getroffen: andere Endung, offen von einem früheren Tag',
    );

    ui.print('\n   (3) Ungültige Suche:');
    const rejected = await ui.expectStatus('POST /api/orders/search mit zwei Ziffern', 400, () =>
      app.inject({
        method: 'POST',
        url: '/api/orders/search',
        headers: { cookie },
        payload: { phone_suffix: '22' },
      }),
    );
    ui.check(!rejected.body.includes('"22"'), 'Die Ablehnung wiederholt die Eingabe nicht');
  } finally {
    // Sichtbar, ohne das Pruefergebnis zu ueberdecken; nur der Fehlertyp, keine datentragende Meldung.
    await app.close().catch((error: unknown) => {
      ui.print(
        `   Hinweis: App ließ sich nicht sauber schließen (${error instanceof Error ? error.name : 'unbekannt'})`,
      );
    });
  }
}
