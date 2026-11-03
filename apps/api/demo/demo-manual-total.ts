import { createOrder } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  runAsTenant,
  seedDeliveryZone,
  seedDeliveryZoneArea,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import type { CreateOrderResult } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { buildApp } from '../src/app.js';
import { clockAt, seedAnnahmeCookie, type DemoUi, type Migrator } from './demo-fixtures.js';

// Abschnitt „Gesamtpreis von Hand" der Vorfuehrung (ADR 0046, ADR 0048): Die Annahme setzt den Betrag,
// den der Kunde zahlt. Kopf und Fassung tragen ihn als `total_cents`, das Ereignis zusaetzlich die
// berechnete Summe; die KI darf ihn nie setzen, und beim Aendern entfaellt er ausdruecklich. Die
// Ausgabe nennt nur Betraege, Codes und gekuerzte IDs, nie Personendaten.

const POSTAL = '99927';

type Item = Readonly<Record<'itemId' | 'variantId', string>>;

interface ManualTotalRestaurant {
  readonly id: string;
  readonly pizza: Item;
  readonly drink: Item;
}

async function seedManualTotalRestaurant(migrator: Migrator): Promise<ManualTotalRestaurant> {
  const tenant = await seedTenant(migrator, { name: 'Pizzeria Preis von Hand (erfunden)' });
  const tree = await seedMenuTree(migrator, tenant.id);
  const pizza = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Pizza Preis (erfunden)',
    variantName: 'normal',
    priceCents: 600,
  });
  const drink = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
    name: 'Limonade Preis (erfunden)',
    variantName: '0,33 l',
    priceCents: 250,
    taxRate: 'reduced',
  });
  const zone = await seedDeliveryZone(migrator, tenant.id, {
    name: 'Zone Preis (erfunden)',
    deliveryFeeCents: 250,
    minOrderCents: 0,
  });
  await seedDeliveryZoneArea(migrator, tenant.id, zone, { postalCode: POSTAL });
  for (let weekday = 0; weekday <= 6; weekday += 1) {
    await seedOpeningHours(migrator, tenant.id, { weekday, openTime: '00:00', closeTime: '23:59' });
  }
  return { id: tenant.id, pizza, drink };
}

function euro(cents: number): string {
  return `${(cents / 100).toFixed(2).replace('.', ',')} €`;
}

function euroOrNone(cents: number | null): string {
  return cents === null ? '—' : euro(cents);
}

function position(item: Item, quantity: number) {
  return { item_id: item.itemId, variant_id: item.variantId, quantity };
}

// Akteur nur als Art und gekuerzte ID (`user:0a11ce00…`), nie ein Name.
function actorLabel(actor: string): string {
  const [kind, id] = actor.split(':');
  return id === undefined ? (kind ?? '?') : `${kind}:${id.slice(0, 8)}…`;
}

function numberField(row: unknown, key: string): number | null {
  if (typeof row !== 'object' || row === null || !(key in row)) return null;
  const value: unknown = Reflect.get(row, key);
  return typeof value === 'number' ? value : null;
}

function textField(row: unknown, key: string): string {
  if (typeof row !== 'object' || row === null || !(key in row)) return '';
  const value: unknown = Reflect.get(row, key);
  return typeof value === 'string' ? value : '';
}

// Wert unter einem Pfad der JSON-Antwort, ohne eigenes Schema nachzubauen; fehlt er, `undefined`.
function valueAt(body: unknown, path: readonly string[]): unknown {
  let current: unknown = body;
  for (const key of path) {
    if (typeof current !== 'object' || current === null || !(key in current)) return undefined;
    current = Reflect.get(current, key);
  }
  return current;
}

// Eine Zeile einer Liste (`orders`) zu einer Bestellung.
function rowOf(body: unknown, orderId: string): unknown {
  const orders = valueAt(body, ['orders']);
  if (!Array.isArray(orders)) return undefined;
  return orders.find((row: unknown) => textField(row, 'id') === orderId);
}

function show(value: unknown): string {
  return value === undefined ? '—' : JSON.stringify(value);
}

interface Totals {
  readonly subtotal: number | null;
  readonly fee: number | null;
  readonly total: number | null;
  readonly manual: number | null;
}

function totalsOf(row: unknown): Totals {
  return {
    subtotal: numberField(row, 'subtotal_cents'),
    fee: numberField(row, 'delivery_fee_cents'),
    total: numberField(row, 'total_cents'),
    manual: numberField(row, 'manual_total_cents'),
  };
}

export async function demoManualTotal(migrator: Migrator, ui: DemoUi): Promise<void> {
  ui.heading(
    27,
    'Gesamtpreis von Hand',
    'Die Annahme setzt den Betrag, den der Kunde zahlt — bei Lieferung mit Gebühr. Bestellung und Fassung tragen ihn als zahlbaren Betrag, das Ereignis zusätzlich die berechnete Summe und die Person nur als Akteur-ID. Mindestbestellwert und Obergrenzen gelten weiter gegen die berechnete Rechnung; über 10.000 € gibt es einen eigenen Ablehnungscode. Die KI darf den Preis nie setzen. Wird die Bestellung später geändert, entfällt der gesetzte Preis ausdrücklich. Vorschau und Detail zeigen berechnete und gesetzte Summe vom Server, die Listen nur das Merkmal, der Verlauf nie einen Betrag.',
  );
  const now = new Date();
  const r = await seedManualTotalRestaurant(migrator);
  const cookie = await seedAnnahmeCookie(migrator, r.id, now);

  const orderRow = (orderId: string): Promise<Totals> =>
    runAsTenant(migrator, r.id, async () => {
      const res = await migrator.query(
        `select subtotal_cents::int as subtotal_cents, delivery_fee_cents::int as delivery_fee_cents,
                total_cents::int as total_cents, manual_total_cents::int as manual_total_cents
           from orders where id = $1`,
        [orderId],
      );
      return totalsOf(res.rows[0]);
    });
  const revisionRows = (orderId: string): Promise<ReadonlyArray<Totals>> =>
    runAsTenant(migrator, r.id, async () => {
      const res = await migrator.query(
        `select subtotal_cents::int as subtotal_cents, delivery_fee_cents::int as delivery_fee_cents,
                total_cents::int as total_cents, manual_total_cents::int as manual_total_cents
           from order_revisions where order_id = $1 order by revision`,
        [orderId],
      );
      return res.rows.map(totalsOf);
    });
  const eventOf = (
    orderId: string,
    type: string,
  ): Promise<{ readonly actor: string; readonly payload: unknown } | undefined> =>
    runAsTenant(migrator, r.id, async () => {
      const res = await migrator.query(
        `select actor, payload from order_events where order_id = $1 and type = $2 order by seq`,
        [orderId, type],
      );
      const row: unknown = res.rows[0];
      if (row === undefined) return undefined;
      return { actor: textField(row, 'actor'), payload: Reflect.get(Object(row), 'payload') };
    });
  // Bestellungen und naechste Bestellnummer: ein abgelehnter Versuch aendert beides nicht.
  const writeState = (): Promise<string> =>
    runAsTenant(migrator, r.id, async () => {
      const res = await migrator.query(
        `select (select count(*) from orders)::int as orders,
                (select count(*) from order_events)::int as events,
                (select coalesce(max(next_order_number), 0) from order_counters)::text as next`,
      );
      const row: unknown = res.rows[0];
      return `${numberField(row, 'orders')}/${numberField(row, 'events')}/${textField(row, 'next')}`;
    });

  const app = buildApp({ deps: clockAt(now) });
  const post = (url: string, payload: Record<string, unknown>) =>
    app.inject({ method: 'POST', url, headers: { cookie }, payload });
  const get = (url: string) => app.inject({ method: 'GET', url, headers: { cookie } });
  // Der Verlauf nennt nur, DASS ein Preis gesetzt oder verworfen wurde — der Rohtext enthaelt kein
  // einziges Betragsfeld (Q10).
  const showHistory = async (orderId: string): Promise<{ body: unknown; raw: string }> => {
    const res = await ui.expectStatus(`GET /api/orders/${orderId.slice(0, 8)}…/history`, 200, () =>
      get(`/api/orders/${orderId}/history`),
    );
    const body: unknown = res.json();
    const entries = valueAt(body, ['entries']);
    for (const entry of Array.isArray(entries) ? entries : []) {
      const marker =
        textField(entry, 'type') === 'order.amended'
          ? `manual_total_cleared ${show(valueAt(entry, ['manual_total_cleared']))}`
          : `manual_total ${show(valueAt(entry, ['manual_total']))}`;
      ui.print(`       Verlauf: ${textField(entry, 'type')}, ${marker}`);
    }
    return { body, raw: res.body };
  };
  const findEntry = (body: unknown, type: string): unknown => {
    const entries = valueAt(body, ['entries']);
    return Array.isArray(entries)
      ? entries.find((entry: unknown) => textField(entry, 'type') === type)
      : undefined;
  };
  const orderIdOf = (body: unknown): string => {
    const id = textField(body, 'order_id');
    if (id === '') throw new Error('Antwort ohne order_id');
    return id;
  };

  try {
    ui.print(
      '\n   (1) Lieferung, 2 × 6,00 € + Gebühr 2,50 € = berechnet 14,50 €; gesetzt 12,00 €:',
    );
    const delivered = await ui.expectStatus(
      'POST /api/orders mit manual_total_cents 1200',
      201,
      () =>
        post('/api/orders', {
          order_type: 'delivery',
          idempotency_key: `demo-preis-${randomUUID()}`,
          items: [position(r.pizza, 2)],
          delivery_address: {
            street: 'Demogasse (erfunden)',
            house_number: '1',
            postal_code: POSTAL,
          },
          manual_total_cents: 1200,
        }),
    );
    const deliveryId = orderIdOf(delivered.json());
    const head = await orderRow(deliveryId);
    ui.print(
      `       Bestellung ${deliveryId.slice(0, 8)}…: Warenwert ${euroOrNone(head.subtotal)}, ` +
        `Gebühr ${euroOrNone(head.fee)}, zahlbar ${euroOrNone(head.total)}, gesetzt ${euroOrNone(head.manual)}`,
    );
    ui.check(
      head.subtotal === 1200 && head.fee === 250 && head.total === 1200 && head.manual === 1200,
      'Kopf: zahlbar 12,00 € = gesetzt, Warenwert und Gebühr bleiben berechnet und eingefroren',
    );
    const created = await eventOf(deliveryId, 'order.created');
    ui.print(
      `       order.created: Akteur ${actorLabel(created?.actor ?? '')}, total_cents ` +
        `${numberField(created?.payload, 'total_cents')}, manual_total ` +
        `${String(Reflect.get(Object(created?.payload), 'manual_total'))}, computed_total_cents ` +
        `${numberField(created?.payload, 'computed_total_cents')}`,
    );
    ui.check(
      Reflect.get(Object(created?.payload), 'manual_total') === true &&
        numberField(created?.payload, 'computed_total_cents') === 1450 &&
        numberField(created?.payload, 'total_cents') === 1200,
      'Ereignis: zahlbar 1200, berechnet 1450, manual_total = true',
    );
    ui.check(
      (created?.actor ?? '').startsWith('user:') &&
        !JSON.stringify(created?.payload).includes('Demogasse') &&
        !JSON.stringify(created?.payload).includes('role'),
      'Die Person steht nur als Akteur-ID in der Ereigniszeile; keine Rolle, keine Adresse in der Payload',
    );

    ui.print('\n   (1b) Vorschau desselben Entwurfs — was berechnet, was gesetzt ist:');
    const draft = {
      order_type: 'delivery',
      items: [position(r.pizza, 2)],
      delivery_address: { postal_code: POSTAL },
    };
    const previewCases: ReadonlyArray<readonly [number, string]> = [
      [1200, 'gesetzt 12,00 €'],
      [1450, 'gesetzt 14,50 € (= berechnet)'],
      [1_000_001, 'gesetzt 10.000,01 €'],
    ];
    const previews: unknown[] = [];
    for (const [cents, label] of previewCases) {
      const res = await ui.expectStatus(
        `POST /api/orders/preview mit manual_total_cents ${cents}`,
        200,
        () => post('/api/orders/preview', { ...draft, manual_total_cents: cents }),
      );
      const body: unknown = res.json();
      previews.push(body);
      const verdict =
        valueAt(body, ['verdict', 'ok']) === true
          ? 'ok'
          : textField(valueAt(body, ['verdict']), 'error');
      ui.print(
        `       ${label}: berechnet ${show(valueAt(body, ['quote', 'charge', 'computed_total_cents']))}, ` +
          `Urteil ${verdict}, manual_total ${show(valueAt(body, ['manual_total']))}`,
      );
    }
    const [setPreview, equalPreview, overPreview] = previews;
    ui.check(
      valueAt(setPreview, ['quote', 'charge', 'computed_total_cents']) === 1450 &&
        valueAt(setPreview, ['manual_total', 'total_cents']) === 1200 &&
        valueAt(setPreview, ['manual_total', 'computed_total_cents']) === 1450,
      'Gesetzt 12,00 €: Rechnung berechnet 1450, manual_total zahlbar 1200 neben berechnet 1450',
    );
    ui.check(
      valueAt(equalPreview, ['verdict', 'ok']) === true &&
        valueAt(equalPreview, ['manual_total']) === null,
      'Gleich der berechneten Summe: manual_total null',
    );
    ui.check(
      valueAt(overPreview, ['verdict', 'error']) === 'manual_total_exceeds_limit' &&
        valueAt(overPreview, ['manual_total']) === null,
      'Über 10.000 €: Urteil manual_total_exceeds_limit, manual_total null',
    );

    ui.print('\n   (2) Abholung, gesetzt genau die berechnete Summe 6,00 €:');
    const same = await ui.expectStatus('POST /api/orders mit manual_total_cents 600', 201, () =>
      post('/api/orders', {
        order_type: 'pickup',
        idempotency_key: `demo-preis-${randomUUID()}`,
        items: [position(r.pizza, 1)],
        manual_total_cents: 600,
      }),
    );
    const sameId = orderIdOf(same.json());
    const sameHead = await orderRow(sameId);
    const sameEvent = await eventOf(sameId, 'order.created');
    ui.print(
      `       zahlbar ${euroOrNone(sameHead.total)}, gesetzt ${euroOrNone(sameHead.manual)}, ` +
        `manual_total ${String(Reflect.get(Object(sameEvent?.payload), 'manual_total'))}`,
    );
    ui.check(
      sameHead.total === 600 &&
        sameHead.manual === null &&
        Reflect.get(Object(sameEvent?.payload), 'manual_total') === false,
      'Gleich der berechneten Summe ist keine Ausnahme: nichts gesetzt, manual_total = false',
    );

    ui.print('\n   (2b) Lesewege der Lieferung aus (1) — Detail, Listen, Verlauf:');
    const detailRes = await ui.expectStatus(`GET /api/orders/${deliveryId.slice(0, 8)}…`, 200, () =>
      get(`/api/orders/${deliveryId}`),
    );
    const detailBody: unknown = detailRes.json();
    ui.print(
      `       Detail: total_cents ${show(valueAt(detailBody, ['total_cents']))}, ` +
        `manual_total ${show(valueAt(detailBody, ['manual_total']))}`,
    );
    ui.check(
      valueAt(detailBody, ['total_cents']) === 1200 &&
        valueAt(detailBody, ['manual_total', 'computed_total_cents']) === 1450,
      'Detail: zahlbar 1200, daneben berechnet 1450',
    );
    for (const view of ['open', 'day'] as const) {
      const list = await ui.expectStatus(`GET /api/orders?view=${view}`, 200, () =>
        get(`/api/orders?view=${view}`),
      );
      const listBody: unknown = list.json();
      const manualRow = rowOf(listBody, deliveryId);
      const pickupRow = rowOf(listBody, sameId);
      ui.print(
        `       Liste ${view}: Lieferung manual_total ${show(valueAt(manualRow, ['manual_total']))}, ` +
          `Abholung aus (2) manual_total ${show(valueAt(pickupRow, ['manual_total']))}`,
      );
      ui.check(
        valueAt(manualRow, ['manual_total']) === true &&
          valueAt(pickupRow, ['manual_total']) === false &&
          valueAt(manualRow, ['computed_total_cents']) === undefined,
        `Liste ${view}: nur das Merkmal, kein berechneter Betrag`,
      );
    }
    const createdHistory = await showHistory(deliveryId);
    ui.check(
      valueAt(findEntry(createdHistory.body, 'order.created'), ['manual_total']) === true &&
        !createdHistory.raw.includes('_cents'),
      'Verlauf: order.created mit manual_total true, kein einziges _cents-Feld',
    );

    ui.print('\n   (3) Die KI (Akteur voice) versucht, einen Preis zu setzen:');
    const beforeVoice = await writeState();
    const voice = await withTenant<CreateOrderResult>(r.id, (tx) =>
      createOrder(
        tx,
        {
          order_type: 'pickup',
          channel: 'voice',
          actor: 'voice',
          idempotency_key: `demo-preis-${randomUUID()}`,
          items: [position(r.pizza, 1)],
          manual_total_cents: 500,
        },
        clockAt(now),
      ),
    );
    ui.print(`       Ergebnis: ${voice.ok ? 'angelegt' : voice.error}`);
    ui.check(!voice.ok && voice.error === 'invalid_input', 'Abgelehnt mit invalid_input');
    ui.check(
      (await writeState()) === beforeVoice,
      'Nichts geschrieben, keine Bestellnummer verbraucht',
    );

    ui.print('\n   (4) Abholung „aufs Haus", gesetzt 0,00 €:');
    const free = await ui.expectStatus('POST /api/orders mit manual_total_cents 0', 201, () =>
      post('/api/orders', {
        order_type: 'pickup',
        idempotency_key: `demo-preis-${randomUUID()}`,
        items: [position(r.pizza, 1)],
        manual_total_cents: 0,
      }),
    );
    const freeHead = await orderRow(orderIdOf(free.json()));
    ui.print(
      `       berechnet ${euroOrNone(freeHead.subtotal)}, zahlbar ${euroOrNone(freeHead.total)}`,
    );
    ui.check(freeHead.total === 0 && freeHead.manual === 0, 'Angenommen, zahlbar 0,00 €');

    ui.print('\n   (5) Gesetzt 10.000,01 € — über der Tippfehler-Bremse:');
    const beforeLimit = await writeState();
    const limit = await ui.expectStatus(
      'POST /api/orders mit manual_total_cents 1000001',
      400,
      () =>
        post('/api/orders', {
          order_type: 'pickup',
          idempotency_key: `demo-preis-${randomUUID()}`,
          items: [position(r.pizza, 1)],
          manual_total_cents: 1_000_001,
        }),
    );
    ui.print(`       Code: ${textField(limit.json(), 'error')}`);
    ui.check(
      textField(limit.json(), 'error') === 'manual_total_exceeds_limit',
      'Eigener Ablehnungscode manual_total_exceeds_limit',
    );
    ui.check((await writeState()) === beforeLimit, 'Nichts geschrieben');

    ui.print('\n   (6) Die Lieferung aus (1) wird geändert — eine Limonade mehr:');
    await ui.expectStatus(`POST /api/orders/${deliveryId.slice(0, 8)}…/amend`, 200, () =>
      post(`/api/orders/${deliveryId}/amend`, {
        idempotency_key: `demo-preis-aendern-${randomUUID()}`,
        items: [position(r.pizza, 2), position(r.drink, 1)],
      }),
    );
    const amendedHead = await orderRow(deliveryId);
    ui.print(
      `       Kopf: Warenwert ${euroOrNone(amendedHead.subtotal)}, Gebühr ${euroOrNone(amendedHead.fee)}, ` +
        `zahlbar ${euroOrNone(amendedHead.total)}, gesetzt ${euroOrNone(amendedHead.manual)}`,
    );
    ui.check(
      amendedHead.total === 1700 && amendedHead.manual === null,
      'Neue Fassung mit berechneter Summe 17,00 €, der gesetzte Preis ist weg',
    );
    const revisions = await revisionRows(deliveryId);
    revisions.forEach((rev, index) => {
      ui.print(
        `       Fassung ${index + 1}: zahlbar ${euroOrNone(rev.total)}, gesetzt ${euroOrNone(rev.manual)}`,
      );
    });
    ui.check(
      revisions.length === 2 &&
        revisions[0]?.total === 1200 &&
        revisions[0].manual === 1200 &&
        revisions[1]?.manual === null,
      'Fassung 1 behält 12,00 € / 12,00 € — nichts wird überschrieben',
    );
    const amended = await eventOf(deliveryId, 'order.amended');
    ui.print(
      `       order.amended: zahlbar vorher ${numberField(amended?.payload, 'from_total_cents')}, ` +
        `nachher ${numberField(amended?.payload, 'to_total_cents')}, manual_total_cleared ` +
        `${String(Reflect.get(Object(amended?.payload), 'manual_total_cleared'))}`,
    );
    ui.check(
      numberField(amended?.payload, 'from_total_cents') === 1200 &&
        numberField(amended?.payload, 'to_total_cents') === 1700 &&
        Reflect.get(Object(amended?.payload), 'manual_total_cleared') === true,
      'Ereignis vermerkt das Entfallen und beide zahlbaren Beträge',
    );

    ui.print('\n   (6b) Lesewege nach der Änderung:');
    const amendedDetail = await ui.expectStatus(
      `GET /api/orders/${deliveryId.slice(0, 8)}…`,
      200,
      () => get(`/api/orders/${deliveryId}`),
    );
    const amendedBody: unknown = amendedDetail.json();
    ui.print(
      `       Detail: total_cents ${show(valueAt(amendedBody, ['total_cents']))}, ` +
        `manual_total ${show(valueAt(amendedBody, ['manual_total']))}`,
    );
    ui.check(
      valueAt(amendedBody, ['total_cents']) === 1700 &&
        valueAt(amendedBody, ['manual_total']) === null,
      'Detail: zahlbar 1700 = berechnet, kein gesetzter Preis mehr',
    );
    const amendedHistory = await showHistory(deliveryId);
    ui.check(
      valueAt(findEntry(amendedHistory.body, 'order.created'), ['manual_total']) === true &&
        valueAt(findEntry(amendedHistory.body, 'order.amended'), ['manual_total_cleared']) ===
          true &&
        !amendedHistory.raw.includes('_cents'),
      'Verlauf: order.amended mit manual_total_cleared true, order.created bleibt; kein _cents',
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
