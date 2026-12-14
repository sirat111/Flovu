import { randomBytes, randomUUID } from 'node:crypto';
import { advanceOrder, createOrder, openCallbackTicket } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import type { CreateOrderInput } from '@fluvo/schemas';
import {
  closeQuietly,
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
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import type { ApiDeps } from '../src/deps.js';
import { manualTicker } from './helpers/manual-ticker.js';

// Regel 8 fuer die Loeschfrist (ADR 0066 Abschnitt 6, ADR 0035 D5): Die Durchsicht laeuft mit eingeschaltetem Logger im
// echten Server-Takt und loescht dabei Kundeneintrag und Kundendaten einer Bestellung. Im Log stehen danach nur
// Anzahlen, Kennungen und feste Werte — nie Name, Rufnummer (auch nicht ihre Ziffern), Adresse, Notiz oder
// Positionsnotiz. Ein leeres Log bewiese nichts: Der Test prueft auch, dass die Durchsicht gelaufen ist und ihre
// Zeile geschrieben hat. Erfundene Testdaten.

const ORDERED_AT = new Date('2026-10-06T10:00:00.000Z');
const AFTER_24_MONTHS = new Date('2028-10-07T10:00:00.000Z');
const INITIAL_DELAY_MS = 60_000;
const INTERVAL_MS = 86_400_000;

const NAME = 'Fenja Fristfrau (erfunden)';
const PHONE = '+49 30 23125 451';
const PHONE_DIGITS = '493023125451';
const POSTAL = '99Q45';
const STREET = 'Fristgasse (erfunden)';
const HOUSE = '45Q';
const DISTRICT = 'Fristviertel (erfunden)';
const FLOOR = 'Dachboden (erfunden)';
const NOTE = 'Bitte laut klopfen (erfunden)';
const POSITION_NOTE = 'ohne Pilze fuer Fenja (erfunden)';
const FORBIDDEN = [
  NAME,
  'Fenja',
  'Fristfrau',
  PHONE,
  PHONE_DIGITS,
  POSTAL,
  STREET,
  HOUSE,
  DISTRICT,
  FLOOR,
  NOTE,
  POSITION_NOTE,
];

// Eine Logzeile ist immer ein JSON-Objekt; alles andere waere ein Fehler des Loggers.
function objectOf(value: unknown): Record<string, unknown> {
  if (typeof value !== 'object' || value === null) throw new Error('Logzeile ist kein Objekt');
  return Object.fromEntries(Object.entries(value));
}

function depsAt(now: Date): ApiDeps {
  return { now: () => now, newId: () => randomUUID(), randomBytes: (size) => randomBytes(size) };
}

describe('retention loop logs no personal data', () => {
  let migrator: DbClient;
  let tenantId: string;
  let orderId: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    const tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Fristlog (erfunden)' });
    tenantId = tenant.id;
    await seedAlwaysOpen(migrator, tenantId);
    const tree = await seedMenuTree(migrator, tenantId);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenantId, tree.categoryId, {
      priceCents: 1500,
    });
    const zoneId = await seedDeliveryZone(migrator, tenantId, {
      name: 'Zone Fristlog (erfunden)',
      deliveryFeeCents: 250,
      minOrderCents: 1000,
    });
    await seedDeliveryZonePostalCode(migrator, tenantId, zoneId, POSTAL);

    const staff = 'user:0a11ce00-0000-4000-8000-000000000451';
    const input: CreateOrderInput = {
      order_type: 'delivery',
      channel: 'manual',
      actor: staff,
      idempotency_key: `retention-log-${randomUUID()}`,
      items: [{ item_id: itemId, variant_id: variantId, quantity: 1, note: POSITION_NOTE }],
      contact_name: NAME,
      contact_phone: PHONE,
      note: NOTE,
      delivery_address: {
        street: STREET,
        house_number: HOUSE,
        postal_code: POSTAL,
        city_district: DISTRICT,
        floor: FLOOR,
      },
      remember_customer: 'yes',
    };
    const orderDeps = depsAt(ORDERED_AT);
    const created = await withTenant(tenantId, (tx) => createOrder(tx, input, orderDeps));
    if (!created.ok) throw new Error(`Bestellung nicht angelegt: ${created.error}`);
    orderId = created.order_id;
    const delivered = await withTenant(tenantId, (tx) =>
      advanceOrder(
        tx,
        { order_id: orderId, role: 'annahme', actor: staff, to: 'delivered' },
        orderDeps,
      ),
    );
    if (!delivered.ok) throw new Error(`Bestellung nicht geliefert: ${delivered.error}`);
    const ticket = await withTenant(tenantId, (tx) =>
      openCallbackTicket(
        tx,
        {
          conversation_ref: randomUUID(),
          reason: 'other',
          callback_phone: PHONE,
          draft: { contact_name: NAME, delivery_address: { street: STREET, postal_code: POSTAL } },
        },
        orderDeps,
      ),
    );
    if (!ticket.ok) throw new Error(`Zettel nicht angelegt: ${ticket.error}`);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('erases through the server loop and writes only numbers and ids into the log', async () => {
    const ticks = manualTicker();
    const lines: string[] = [];
    const app = buildApp({
      deps: depsAt(AFTER_24_MONTHS),
      log: { level: 'debug', stream: { write: (line) => void lines.push(line) } },
      retention: {
        initialDelayMs: INITIAL_DELAY_MS,
        intervalMs: INTERVAL_MS,
        ticker: ticks.ticker,
        listTenants: () => Promise.resolve([tenantId]),
      },
    });
    try {
      await app.ready();
      await ticks.fire();
    } finally {
      await app.close();
    }

    const remaining = await runAsTenant(migrator, tenantId, async () => {
      const details = await migrator.query(
        `select 1 from order_customer_details where order_id = $1`,
        [orderId],
      );
      const customers = await migrator.query(`select 1 from customers`);
      const tickets = await migrator.query(`select 1 from callback_tickets`);
      return {
        details: details.rowCount,
        customers: customers.rowCount,
        tickets: tickets.rowCount,
      };
    });
    expect(remaining).toEqual({ details: 0, customers: 0, tickets: 0 });

    const entries = lines.map((line) => objectOf(JSON.parse(line)));
    expect(entries.filter((entry) => entry['event'] === 'retention_pass')).toEqual([
      expect.objectContaining({ customer_entries: 1, orders: 1, callback_tickets: 1 }),
    ]);
    // Zeitstempel sind Zufallsziffern und koennten eine verbotene Ziffernfolge enthalten.
    const logged = entries.map(({ time: _time, ...rest }) => JSON.stringify(rest)).join('\n');
    for (const value of FORBIDDEN) expect(logged).not.toContain(value);
  });
});
