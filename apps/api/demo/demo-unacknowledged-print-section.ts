import { randomUUID } from 'node:crypto';
import { createOrderFromQuote, registerPrinter, saveOrderQuote } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedUser,
} from '@fluvo/db/testing';
import { OpenOrdersResponseSchema, type OpenOrderListItem } from '@fluvo/schemas';
import { buildApp } from '../src/app.js';
import { createModuleRegistry } from '../src/modules.js';
import { manualTicker } from '../test/helpers/manual-ticker.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';
import { starPrntLines } from './demo-starprnt-text.js';

// Notdruck (FA-06 2a, ADR 0010): Eine Telefonbestellung kommt herein, niemand quittiert. Nach zwei Minuten druckt der
// Bon trotzdem, mit dem Balken „NICHT QUITTIERT“ und der Zeit, die die KI genannt hat. Ein eigenes erfundenes Restaurant
// mit Drucker; die Uhr wird gestellt, Takt und Verteiler von Hand ausgelöst, keine Wartezeit.

const POSTAL = '99954';
const DELIVERY_MINUTES = 45;
const AI_TIME = `ca. ${DELIVERY_MINUTES} Min (KI)`;
const BAR = 'NICHT QUITTIERT';
const MINUTE_MS = 60_000;

export async function demoUnacknowledgedPrint(
  migrator: Migrator,
  ui: DemoUi,
  now: Date,
): Promise<void> {
  ui.print(
    '\n   Ab hier der Notdruck: Eine Telefonbestellung kommt herein und niemand quittiert. Ein neues erfundenes' +
      '\n   Restaurant mit Drucker; die Uhr wird gestellt.',
  );
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Unbesetzt (erfunden)' });
  const tree = await seedMenuTree(migrator, tenant.id);
  const pizza = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Unbesetzt (erfunden)',
    variantName: 'normal',
    priceCents: 1100,
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Süd (erfunden)',
    deliveryFeeCents: 200,
    minOrderCents: 0,
    deliveryTimeMinutes: DELIVERY_MINUTES,
  });
  await seedDeliveryZonePostalCode(migrator, tenant.id, zone, POSTAL);
  await seedAlwaysOpen(migrator, tenant.id);
  const cookie = await seedAnnahmeCookie(migrator, tenant.id, now);
  const ownerId = await seedUser(migrator, tenant.id, {
    role: 'owner',
    pinHash: null,
    displayName: 'Inhaber Unbesetzt (erfunden)',
  });
  const printer = await withTenant(tenant.id, (tx) =>
    registerPrinter(
      tx,
      { role_of_caller: 'owner', actor: `user:${ownerId}`, label: 'Drucker Küche (erfunden)' },
      clockAt(now),
    ),
  );
  if (!printer.ok) throw new Error(`Vorführung: Drucker nicht zugeordnet (${printer.error})`);

  let clock = now;
  const listTenants = () => Promise.resolve([tenant.id]);
  const timer = manualTicker();
  const dispatch = manualTicker();
  const app = buildApp({
    deps: { ...clockAt(now), now: () => clock },
    registry: createModuleRegistry({ now: () => clock, printing: { listTenants } }),
    timers: { ticker: timer.ticker },
    dispatch: { intervalMs: 1_000, ticker: dispatch.ticker, listTenants },
  });
  const headers = {
    authorization: `Basic ${Buffer.from(`${printer.device_id}:${printer.token}`).toString('base64')}`,
  };
  // Wie im laufenden Server: erst der Takt des Notdrucks, dann der Verteiler.
  const advanceTo = async (ms: number) => {
    clock = new Date(now.getTime() + ms);
    await timer.fire();
    await dispatch.fire();
  };
  // Der Drucker fragt, holt und bestätigt, bis nichts mehr wartet.
  const printAll = async (): Promise<string[][]> => {
    const bons: string[][] = [];
    for (;;) {
      const ready = await app.inject({
        method: 'POST',
        url: '/api/cloudprnt',
        headers,
        payload: { statusCode: '200%20OK' },
      });
      const body: unknown = ready.json();
      if (typeof body !== 'object' || body === null || !Reflect.get(body, 'jobReady')) return bons;
      const bon = await app.inject({ method: 'GET', url: '/api/cloudprnt', headers });
      if (bon.statusCode !== 200) throw new Error('Vorführung: Bon nicht abgeholt');
      bons.push(starPrntLines(Uint8Array.from(bon.rawPayload)));
      await app.inject({ method: 'DELETE', url: '/api/cloudprnt?code=200%20OK', headers });
    }
  };
  const listed = async (): Promise<OpenOrderListItem> => {
    const res = await app.inject({
      method: 'GET',
      url: '/api/orders?view=open',
      headers: { cookie },
    });
    const [order] = OpenOrdersResponseSchema.parse(res.json()).orders;
    if (order === undefined) throw new Error('Vorführung: die Übersicht ist leer');
    return order;
  };

  try {
    await app.ready();
    const orderId = await placePhoneOrder(tenant.id, pizza, now);
    ui.print(
      `\n   (n1) Die KI hat eine Lieferung angelegt und dem Anrufer ${DELIVERY_MINUTES} Minuten genannt. Niemand tippt auf „Quittieren“.`,
    );
    await advanceTo(2 * MINUTE_MS - 1_000);
    ui.check((await printAll()).length === 0, 'Nach 1:59 Minuten: kein Bon');

    await advanceTo(2 * MINUTE_MS);
    ui.check(
      (await listed()).printed_unacknowledged === undefined,
      'Der Druck ist angefordert; solange der Drucker nicht bestätigt, sagt die Übersicht noch nicht „gedruckt“',
    );
    const bons = await printAll();
    const [first] = bons;
    if (first === undefined) throw new Error('Vorführung: kein Notdruck');
    ui.print(`       Nach 2:00 Minuten: ${bons.length} Bons. Der erste:`);
    ui.print(first.map((line) => `       │ ${line}`).join('\n'));
    ui.check(bons.length === 2, 'Lieferung: zwei Exemplare, Station und Fahrer/Kunde');
    ui.check(
      bons.every((bon) => [BAR, AI_TIME].every((part) => bon.some((line) => line.includes(part)))),
      `Beide zeigen den Balken „${BAR}“ und „${AI_TIME}“`,
    );

    ui.print('\n   (n2) Die Übersicht der Annahme, wie die App sie liest.');
    const waiting = await listed();
    ui.check(
      waiting.id === orderId && waiting.printed_unacknowledged === true && !waiting.acknowledged,
      '„unquittiert gedruckt“, und weiterhin noch nicht quittiert',
    );

    ui.print('\n   (n3) Fünf Minuten später quittiert doch noch jemand.');
    clock = new Date(now.getTime() + 7 * MINUTE_MS);
    await ui.expectStatus('POST /api/orders/:id/acknowledge', 200, () =>
      app.inject({
        method: 'POST',
        url: `/api/orders/${orderId}/acknowledge`,
        headers: { cookie },
        payload: {},
      }),
    );
    await advanceTo(8 * MINUTE_MS);
    ui.check((await listed()).acknowledged, 'Quittiert');
    ui.check((await printAll()).length === 0, 'Kein zweiter Bon');
  } finally {
    await app.close();
  }
}

// Vorlesen und Ja, wie die Telefon-KI es tut: Das Angebot trägt die genannte Zeit, daraus wird die Bestellung.
async function placePhoneOrder(
  tenantId: string,
  item: { readonly itemId: string; readonly variantId: string },
  at: Date,
): Promise<string> {
  const conversation = randomUUID();
  const quote = await withTenant(tenantId, (tx) =>
    saveOrderQuote(
      tx,
      {
        conversation_ref: conversation,
        actor: 'voice',
        draft: {
          items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 2 }],
          contact_name: 'Erika Beispiel (erfunden)',
          contact_phone: '+49 30 23125 056',
          order_type: 'delivery',
          delivery_address: {
            street: 'Erfundene Gasse',
            house_number: '2',
            postal_code: POSTAL,
          },
        },
      },
      clockAt(at),
    ),
  );
  if (!quote.ok) throw new Error(`Vorführung: kein Angebot (${quote.error})`);
  const created = await withTenant(tenantId, (tx) =>
    createOrderFromQuote(
      tx,
      {
        quote_id: quote.quote_id,
        conversation_ref: conversation,
        actor: 'voice',
        channel: 'voice',
      },
      clockAt(at),
    ),
  );
  if (!created.ok) throw new Error(`Vorführung: keine Bestellung (${created.error})`);
  return created.order_id;
}
