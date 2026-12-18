import {
  acknowledgeOrder,
  advanceOrder,
  amendOrder,
  cancelOrder,
  changeOrderNote,
  completeDeliveryAddress,
  createOrder,
  eraseCustomerData,
  readOrderDetail,
  requestChangedBon,
  recordReprintDecision,
  recordUnacknowledgedPrint,
  requestReprint,
  runRetentionPass,
  setRetentionSettings,
} from '@fluvo/core';
import { type Tx, withTenant } from '@fluvo/db';
import { type CreateOrderInput, OrderEventTypeSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
  seedAlwaysOpen,
  seedDeliveryZone,
  seedDeliveryZonePostalCode,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
} from '@fluvo/db/testing';
import { fixedDeps, TUESDAY_NOON_BERLIN } from './helpers/clock.js';
import {
  allowedPayloadFields,
  EVENT_PAYLOAD_FIELDS,
  RESTAURANT_DATA_FIELDS,
} from './helpers/event-payload-fields.js';

// Pflicht-Tor vor echten Kundendaten (ADR 0066 Abschnitt 4, Regel 7 und 8): Ein Ereignis bleibt zehn Jahre stehen,
// ein Personendatum darin liesse sich nie mehr loeschen. Der Test spielt einen breiten Ablauf mit erkennbaren
// Testdaten durch — Lieferung mit Name, Rufnummer, Luecke in der Adresse, Notiz, Positionsnotiz und „Adresse
// merken? = Ja", Nachtrag der Adresse, Aendern mit neuer Adresse und neuer Positionsnotiz, neue Notiz, Druck ohne
// Quittieren, Quittieren, Nachdruck, geänderter Bon, Abschluss, Storno und Ende ohne Zahlung mit Freitext, die drei Löschwege, zuletzt eine verkürzte Löschfrist und ihre
// Durchsicht — und prueft danach, dass kein Ereignis des Restaurants
// irgendeine dieser Zeichenfolgen traegt, auch nicht die Ziffernfolge der Rufnummer oder einen Feldnamen, der
// Personendaten bedeutet.
//
// Erschoepfend wird es ueber die Positivliste je Ereignisart (`helpers/event-payload-fields.ts`): Jede Art braucht
// einen Eintrag, sonst ist der Typcheck rot; kein Eintrag nennt ein Personenfeld; und jede geschriebene Payload traegt
// nur Felder ihrer Liste.
//
// Die Werte enthalten keine Hex-Folgen, die zufaellig in einer UUID stehen koennten.

const deps = fixedDeps(TUESDAY_NOON_BERLIN);
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000287';
const OWNER = 'user:0a11ce00-0000-4000-8000-000000000288';

const NAME = 'Tora Tormann (erfunden)';
const OTHER_NAME = 'Quirin Querweg (erfunden)';
const PHONE = '+49 30 23125 287';
const OTHER_PHONE = '030 23125 288';
const POSTAL = '99Q87';
const DISTRICT = 'Torviertel (erfunden)';
const STREET = 'Pruefpfad (erfunden)';
const HOUSE = '41Q';
const FLOOR = 'Turmzimmer (erfunden)';
const NEW_STREET = 'Umzugsweg (erfunden)';
const NEW_HOUSE = '73Q';
const NEW_FLOOR = 'Kellerloch (erfunden)';
const NOTE = 'Klingel kaputt, bitte rufen (erfunden)';
const NEW_NOTE = 'Hund im Hof (erfunden)';
const POSITION_NOTE = 'ohne Zwiebeln fuer Tora (erfunden)';
const NEW_POSITION_NOTE = 'extra Knoblauch fuer Quirin (erfunden)';
const CANCEL_NOTE = 'Tora hat sich umentschieden (erfunden)';
const UNPAID_NOTE = 'Quirin war nicht da (erfunden)';

const FORBIDDEN_TEXT = [
  NAME,
  'Tora',
  'Tormann',
  OTHER_NAME,
  'Quirin',
  PHONE,
  OTHER_PHONE,
  POSTAL,
  DISTRICT,
  STREET,
  HOUSE,
  FLOOR,
  NEW_STREET,
  NEW_HOUSE,
  NEW_FLOOR,
  NOTE,
  NEW_NOTE,
  POSITION_NOTE,
  NEW_POSITION_NOTE,
  CANCEL_NOTE,
  UNPAID_NOTE,
];
// Die Rufnummern als Ziffern in jeder Schreibweise, die der Kern bilden koennte (roh, national, Schluessel).
const FORBIDDEN_DIGITS = ['23125287', '3023125287', '493023125287', '23125288', '493023125288'];
// Feldnamen, unter denen ein Personendatum im Ereignis stuende.
const FORBIDDEN_KEYS = new Set([
  'contact_name',
  'contact_phone',
  'contact_phone_key',
  'phone',
  'phone_key',
  'phone_display',
  'name',
  'note',
  'notes',
  'street',
  'house_number',
  'postal_code',
  'city_district',
  'floor',
  'delivery_address',
  'end_reason_note',
]);

// Kennungen bestehen aus Zufallsziffern; ziffernweise verglichen koennten sie eine Rufnummer zufaellig enthalten.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

interface Leaf {
  readonly path: string;
  readonly value: string;
}

// Alle Blaetter eines JSON-Werts mit ihrem Pfad.
function leavesOf(value: unknown, path = '$'): Leaf[] {
  if (Array.isArray(value)) {
    return value.flatMap((entry, index) => leavesOf(entry, `${path}[${index}]`));
  }
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => leavesOf(v, `${path}.${k}`));
  }
  return [{ path, value: String(value) }];
}

function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? Object.fromEntries(Object.entries(value))
    : {};
}

function keysOf(value: unknown): string[] {
  if (Array.isArray(value)) return value.flatMap(keysOf);
  if (typeof value === 'object' && value !== null) {
    return Object.entries(value).flatMap(([k, v]) => [k, ...keysOf(v)]);
  }
  return [];
}

describe('order events never carry personal data (gate before real customer data)', () => {
  let migrator: DbClient;
  let reader: DbClient;
  let tenantId: string;
  let itemId: string;
  let variantId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Tor (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const tree = await seedMenuTree(migrator, tenantId);
    ({ itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
      priceCents: 1500,
    }));
    const zoneId = await seedDeliveryZone(migrator, tenantId, {
      name: 'Zone Tor (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1500,
    });
    await seedDeliveryZonePostalCode(migrator, tenantId, zoneId, POSTAL);
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  function run<T>(command: (tx: Tx) => Promise<T>): Promise<T> {
    return withTenant(tenantId, command);
  }

  async function create(input: CreateOrderInput): Promise<string> {
    const result = await run((tx) => createOrder(tx, input, deps));
    if (!result.ok) throw new Error(`Bestellung nicht angelegt: ${result.error}`);
    return result.order_id;
  }

  function expectOk(result: { readonly ok: boolean }, step: string): void {
    expect(result.ok, step).toBe(true);
  }

  async function playTheWholeFlow(): Promise<void> {
    // Lieferung mit Luecke in der Adresse und allen Personenangaben, „Adresse merken? = Ja".
    const remembered = await create({
      order_type: 'delivery',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `gate-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 2, note: POSITION_NOTE }],
      contact_name: NAME,
      contact_phone: PHONE,
      note: NOTE,
      delivery_address: { postal_code: POSTAL, city_district: DISTRICT },
      remember_customer: 'yes',
    });
    expectOk(
      await run((tx) =>
        completeDeliveryAddress(
          tx,
          {
            order_id: remembered,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `gate-${randomUUID()}`,
            street: STREET,
            house_number: HOUSE,
            floor: FLOOR,
          },
          deps,
        ),
      ),
      'address completed',
    );
    expectOk(
      await run((tx) =>
        amendOrder(
          tx,
          {
            order_id: remembered,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `gate-${randomUUID()}`,
            items: [
              { item_id: itemId, variant_id: variantId, quantity: 1, note: NEW_POSITION_NOTE },
            ],
            order_type: 'delivery',
            delivery_address: {
              street: NEW_STREET,
              house_number: NEW_HOUSE,
              postal_code: POSTAL,
              city_district: DISTRICT,
              floor: NEW_FLOOR,
            },
          },
          deps,
        ),
      ),
      'amended',
    );
    expectOk(
      await run((tx) =>
        changeOrderNote(
          tx,
          {
            order_id: remembered,
            role: 'annahme',
            actor: STAFF,
            idempotency_key: `gate-${randomUUID()}`,
            note: NEW_NOTE,
          },
          deps,
        ),
      ),
      'note changed',
    );
    expectOk(
      await run((tx) =>
        recordUnacknowledgedPrint(
          tx,
          { order_id: remembered },
          fixedDeps(new Date(deps.now().getTime() + 120_000)),
        ),
      ),
      'printed without acknowledgement',
    );
    expectOk(
      await run((tx) =>
        acknowledgeOrder(tx, { order_id: remembered, role: 'annahme', actor: STAFF }, deps),
      ),
      'acknowledged',
    );
    expectOk(
      await run((tx) =>
        requestReprint(
          tx,
          {
            order_id: remembered,
            actor: STAFF,
            copy_label: 'fahrer_kunde',
            idempotency_key: `gate-${randomUUID()}`,
          },
          deps,
        ),
      ),
      'reprinted',
    );
    expectOk(
      await run((tx) =>
        recordReprintDecision(
          tx,
          {
            order_id: remembered,
            actor: STAFF,
            decision: 'driver_informed',
            from_total_cents: 1000,
            reason: 'amount_and_address',
            idempotency_key: `gate-${randomUUID()}`,
          },
          deps,
        ),
      ),
      'reprint decision',
    );
    expectOk(
      await run(async (tx) => {
        const detail = await readOrderDetail(tx, remembered);
        if (!detail.ok) throw new Error('order not readable');
        return requestChangedBon(
          tx,
          {
            order_id: remembered,
            actor: STAFF,
            revision: detail.detail.current_revision,
            idempotency_key: `gate-${randomUUID()}`,
          },
          deps,
        );
      }),
      'changed bon requested',
    );
    expectOk(
      await run((tx) =>
        cancelOrder(
          tx,
          {
            order_id: remembered,
            role: 'annahme',
            actor: STAFF,
            reason: 'sonstiges',
            note: CANCEL_NOTE,
          },
          deps,
        ),
      ),
      'cancelled',
    );

    // Zweite Lieferung derselben Rufnummer in anderer Schreibweise frischt den Eintrag auf, wird geliefert und vom
    // Inhaber storniert.
    const refreshed = await create({
      order_type: 'delivery',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `gate-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1 }],
      contact_name: NAME,
      contact_phone: '0049 30 23125 287',
      delivery_address: { street: STREET, house_number: HOUSE, postal_code: POSTAL },
      remember_customer: 'yes',
    });
    expectOk(
      await run((tx) =>
        advanceOrder(
          tx,
          { order_id: refreshed, role: 'annahme', actor: STAFF, to: 'delivered' },
          deps,
        ),
      ),
      'delivered',
    );
    expectOk(
      await run((tx) =>
        cancelOrder(
          tx,
          {
            order_id: refreshed,
            role: 'owner',
            actor: OWNER,
            reason: 'sonstiges',
            note: CANCEL_NOTE,
          },
          deps,
        ),
      ),
      'cancelled by owner',
    );

    // Lieferung mit „Nein", endet ohne Zahlung mit Freitext.
    const declined = await create({
      order_type: 'delivery',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `gate-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1, note: POSITION_NOTE }],
      contact_name: OTHER_NAME,
      contact_phone: OTHER_PHONE,
      note: NOTE,
      delivery_address: { street: NEW_STREET, house_number: NEW_HOUSE, postal_code: POSTAL },
      remember_customer: 'no',
    });
    expectOk(
      await run((tx) =>
        advanceOrder(
          tx,
          {
            order_id: declined,
            role: 'annahme',
            actor: STAFF,
            to: 'ended_unpaid',
            reason: 'sonstiges',
            note: UNPAID_NOTE,
          },
          deps,
        ),
      ),
      'ended unpaid',
    );

    // Abholung mit allen Angaben und „Ja" (wird nicht gemerkt), uebergeben.
    const pickup = await create({
      order_type: 'pickup',
      channel: 'manual',
      actor: STAFF,
      idempotency_key: `gate-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1, note: NEW_POSITION_NOTE }],
      contact_name: OTHER_NAME,
      contact_phone: OTHER_PHONE,
      note: NEW_NOTE,
      remember_customer: 'yes',
    });
    expectOk(
      await run((tx) =>
        advanceOrder(
          tx,
          { order_id: pickup, role: 'annahme', actor: STAFF, to: 'handed_over' },
          deps,
        ),
      ),
      'handed over',
    );

    // Loeschweg: erst nur der Kundeneintrag, dann alles zur Rufnummer, dann die Kundendaten einer Bestellung.
    expectOk(
      await run((tx) =>
        eraseCustomerData(tx, { scope: 'customer_entry', phone: PHONE, actor: OWNER }, deps),
      ),
      'customer entry erased',
    );
    expectOk(
      await run((tx) =>
        eraseCustomerData(tx, { scope: 'all_by_phone', phone: PHONE, actor: OWNER }, deps),
      ),
      'everything for the phone number erased',
    );
    expectOk(
      await run((tx) =>
        eraseCustomerData(tx, { scope: 'order', order_id: declined, actor: OWNER }, deps),
      ),
      'customer details of one order erased',
    );

    // Loeschfrist: der Inhaber verkuerzt sie, dann loescht die Durchsicht, was danach abgelaufen ist.
    expectOk(
      await run((tx) =>
        setRetentionSettings(tx, {
          customer_entry_months: 1,
          order_customer_data_months: 1,
          role: 'owner',
          actor: OWNER,
        }),
      ),
      'retention shortened',
    );
    const summary = await runRetentionPass({
      now: () => new Date(deps.now().getTime() + 400 * 24 * 60 * 60 * 1000),
      listTenants: () => Promise.resolve([tenantId]),
    });
    expect(summary.orders, 'retention pass erased order data').toBeGreaterThan(0);
  }

  it('after the whole flow, no event payload of the tenant holds a personal value or field', async () => {
    await playTheWholeFlow();

    const events = await runAsTenant(reader, tenantId, async () => {
      const res = await reader.query<{ type: string; payload: unknown }>(
        `select type, payload from order_events order by occurred_at, seq`,
      );
      return res.rows;
    });
    // Der Ablauf hat die erwarteten Arten geschrieben, sonst prueft der Test zu wenig.
    expect(new Set(events.map((event) => event.type))).toEqual(
      new Set([
        'order.created',
        'consent.recorded',
        'order.delivery_address_completed',
        'order.amended',
        'order.note_changed',
        'order.printed_unacknowledged',
        'order.acknowledged',
        'order.reprinted',
        'order.reprint_decision',
        'order.changed_bon_requested',
        'order.cancelled',
        'order.delivered',
        'order.ended_unpaid',
        'order.handed_over',
        'consent.revoked',
        'customer_data.erased',
        'tenant.retention_changed',
      ]),
    );

    // Erst das ganze JSON, dann jedes Blatt einzeln: Ziffern zusammengezogen nur je Blatt, damit Kennungen und
    // Betraege nicht zufaellig zu einer Rufnummer verschmelzen.
    const text = JSON.stringify(events.map((event) => event.payload)).toLowerCase();
    for (const forbidden of FORBIDDEN_TEXT) {
      expect(text, `Ereignis enthaelt ${forbidden}`).not.toContain(forbidden.toLowerCase());
    }
    for (const event of events) {
      for (const leaf of leavesOf(event.payload)) {
        if (UUID.test(leaf.value)) continue;
        const digits = leaf.value.replace(/[^0-9]/g, '');
        for (const forbidden of FORBIDDEN_DIGITS) {
          expect(digits, `${event.type} ${leaf.path}`).not.toContain(forbidden);
        }
      }
      const type = OrderEventTypeSchema.parse(event.type);
      const allowed = new Set(allowedPayloadFields(type));
      for (const field of Object.keys(asRecord(event.payload))) {
        expect(allowed.has(field), `${type} traegt das ungelistete Feld ${field}`).toBe(true);
      }
      for (const key of keysOf(event.payload)) {
        expect(FORBIDDEN_KEYS.has(key), `${event.type} traegt das Feld ${key}`).toBe(false);
      }
    }
  });

  it('no event type lists a personal field among its allowed payload fields', () => {
    for (const [type, fields] of Object.entries(EVENT_PAYLOAD_FIELDS)) {
      const restaurantData = new Set(
        RESTAURANT_DATA_FIELDS[OrderEventTypeSchema.parse(type)] ?? [],
      );
      for (const field of fields) {
        if (restaurantData.has(field)) continue;
        expect(FORBIDDEN_KEYS.has(field), `${type} erlaubt das Personenfeld ${field}`).toBe(false);
      }
    }
  });
});
