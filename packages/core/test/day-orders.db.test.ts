import { readDayOrders, searchOrderIdsByPhoneSuffix } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { DayOrdersResponseSchema } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  connectMigrator,
  closeQuietly,
  type DbClient,
  runAsTenant,
  seedTenant,
  type SeededTenant,
} from '@fluvo/db/testing';

// Kern-Leser der Seite „Heute" (K3/K5, ADR 0033):
//  - readDayOrders(tx, now, { limit }): alle Bestellungen des heutigen Geschaeftstags = Bestellungen
//    mit `business_date = heute` ∪ Bestellungen, deren JUENGSTES Endereignis im heutigen Geschaeftstag
//    liegt. NICHT enthalten: offene Bestellungen vom Vortag (stehen in der Uebersicht), spaetere Tage.
//    Neueste zuerst (`created_at desc`, bei Gleichstand `id desc`); ueber der Obergrenze bleiben die
//    neuesten, `truncated` zeigt das an. Endzeit und Grund-Code aus dem juengsten Endereignis;
//    inkonsistente Belege stehen markiert in `incomplete`. Die Antwort traegt den Geschaeftstag, aus
//    dem sie gelesen wurde.
//  - searchOrderIdsByPhoneSuffix(tx, now, suffix, { limit }): IDs derselben Tagesseite (Liste und
//    `incomplete`), deren Rufnummer (nur Ziffern) auf `suffix` endet, dazu das Kuerzungs-Flag der
//    Seite. Die Rufnummer selbst verlaesst den Kern nie.
// Lesen als `fluvo_app` ueber `withTenant` (RLS greift); die Testdaten legt die Eigentuemer-Rolle roh
// unter Tenant-Kontext an, damit Eingangszeit, Zustand und Endereignisse genau festliegen.
// Europe/Berlin, Tagesgrenze 04:00 → Geschaeftstag 2026-10-06 = [2026-10-06 02:00Z, 2026-10-07 02:00Z).

const NOW = new Date('2026-10-06T10:00:00.000Z'); // 12:00 Berlin, Geschaeftstag 2026-10-06
const TODAY = '2026-10-06';
const YESTERDAY = '2026-10-05';
const TOMORROW = '2026-10-07';
const LIMIT = 500;

const PHONE_074 = '+49 30 23125 074';
const SAME_NAME = 'Testkunde Gleichname (erfunden)';
const ADDRESS = {
  street: 'Musterstraße (erfunden)',
  houseNumber: '12',
  postalCode: '99901',
  cityDistrict: 'Testviertel-Nord (erfunden)',
} as const;

type EndType = 'order.delivered' | 'order.handed_over' | 'order.ended_unpaid' | 'order.cancelled';

interface OrderSpec {
  readonly id?: string;
  readonly orderNumber?: string;
  readonly businessDate: string;
  readonly createdAt: string;
  readonly status: 'received' | 'delivered' | 'handed_over' | 'ended_unpaid' | 'cancelled';
  readonly orderType?: 'delivery' | 'pickup' | 'takeaway';
  readonly name?: string | null;
  readonly phone?: string | null;
  // Nur bei Lieferung; `false` erzeugt bewusst eine Lieferung ohne Adresse (inkonsistent).
  readonly withAddress?: boolean;
}

interface EndSpec {
  readonly type: EndType;
  readonly occurredAt: string;
  readonly reasonCode?: string;
}

function minutesAfter(iso: string, minutes: number): string {
  return new Date(new Date(iso).getTime() + minutes * 60_000).toISOString();
}

describe('readDayOrders / searchOrderIdsByPhoneSuffix — all orders of the business day', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function freshTenant(label: string): Promise<SeededTenant> {
    return seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  }

  // Legt eine Bestellung mit Kundenzeile und den angegebenen Endereignissen (seq 1..n) an.
  async function insertOrder(
    tenantId: string,
    spec: OrderSpec,
    ends: readonly EndSpec[] = [],
  ): Promise<string> {
    const id = spec.id ?? randomUUID();
    const orderType = spec.orderType ?? 'pickup';
    const delivery = orderType === 'delivery';
    const withAddress = delivery && spec.withAddress !== false;
    await runAsTenant(migrator, tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents, created_at)
         values ($1, $2, $3, $4, $5, $6::date, 'manual', 795, 795, $7::timestamptz)`,
        [
          id,
          tenantId,
          spec.orderNumber ?? id,
          orderType,
          spec.status,
          spec.businessDate,
          spec.createdAt,
        ],
      );
      const name = spec.name === undefined ? 'Testkunde (erfunden)' : spec.name;
      const phone = spec.phone ?? null;
      if (name !== null || phone !== null || withAddress) {
        await migrator.query(
          `insert into order_customer_details
             (order_id, tenant_id, contact_name, contact_phone, delivery_street,
              delivery_house_number, delivery_postal_code, delivery_city_district)
           values ($1, $2, $3, $4, $5, $6, $7, $8)`,
          [
            id,
            tenantId,
            name,
            phone,
            withAddress ? ADDRESS.street : null,
            withAddress ? ADDRESS.houseNumber : null,
            withAddress ? ADDRESS.postalCode : null,
            withAddress ? ADDRESS.cityDistrict : null,
          ],
        );
      }
      let seq = 0;
      for (const end of ends) {
        seq += 1;
        const payload =
          end.reasonCode === undefined
            ? { to: end.type.replace('order.', '') }
            : { to: end.type.replace('order.', ''), reason_code: end.reasonCode };
        await migrator.query(
          `insert into order_events (tenant_id, seq, order_id, type, payload, actor, occurred_at)
           values ($1, $2, $3, $4, $5::jsonb, 'user:test', $6::timestamptz)`,
          [tenantId, seq, id, end.type, JSON.stringify(payload), end.occurredAt],
        );
      }
    });
    return id;
  }

  function readDay(tenantId: string, now: Date = NOW, limit: number = LIMIT) {
    return withTenant(tenantId, (tx) => readDayOrders(tx, now, { limit }));
  }

  function searchPage(tenantId: string, suffix: string, limit: number = LIMIT) {
    return withTenant(tenantId, (tx) => searchOrderIdsByPhoneSuffix(tx, NOW, suffix, { limit }));
  }

  async function search(tenantId: string, suffix: string): Promise<readonly string[]> {
    return (await searchPage(tenantId, suffix)).order_ids;
  }

  async function dayIds(tenantId: string, now: Date = NOW): Promise<readonly string[]> {
    return (await readDay(tenantId, now)).orders.map((o) => o.id);
  }

  it('contains orders of today in every state with end time and reason from the end event', async () => {
    const t = await freshTenant('day-states');
    const received = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
    });
    const delivered = await insertOrder(
      t.id,
      {
        businessDate: TODAY,
        createdAt: '2026-10-06T08:01:00.000Z',
        status: 'delivered',
        orderType: 'delivery',
      },
      [{ type: 'order.delivered', occurredAt: '2026-10-06T08:40:00.000Z' }],
    );
    const handedOver = await insertOrder(
      t.id,
      { businessDate: TODAY, createdAt: '2026-10-06T08:02:00.000Z', status: 'handed_over' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T08:30:00.000Z' }],
    );
    const cancelled = await insertOrder(
      t.id,
      { businessDate: TODAY, createdAt: '2026-10-06T08:03:00.000Z', status: 'cancelled' },
      [
        {
          type: 'order.cancelled',
          occurredAt: '2026-10-06T08:10:00.000Z',
          reasonCode: 'kunde_abgesagt',
        },
      ],
    );
    const endedUnpaid = await insertOrder(
      t.id,
      { businessDate: TODAY, createdAt: '2026-10-06T08:04:00.000Z', status: 'ended_unpaid' },
      [
        {
          type: 'order.ended_unpaid',
          occurredAt: '2026-10-06T09:30:00.000Z',
          reasonCode: 'nicht_abgeholt',
        },
      ],
    );

    const page = await readDay(t.id);
    expect(DayOrdersResponseSchema.safeParse(page).success).toBe(true);
    const byId = new Map(page.orders.map((o) => [o.id, o]));

    expect(byId.get(received)).toMatchObject({
      status: 'received',
      ended_at: null,
      reason_code: null,
    });
    expect(byId.get(delivered)).toMatchObject({
      status: 'delivered',
      ended_at: '2026-10-06T08:40:00.000Z',
      reason_code: null,
      delivery_address: {
        street: ADDRESS.street,
        house_number: ADDRESS.houseNumber,
        city_district: ADDRESS.cityDistrict,
      },
    });
    expect(byId.get(handedOver)).toMatchObject({
      status: 'handed_over',
      ended_at: '2026-10-06T08:30:00.000Z',
      reason_code: null,
    });
    expect(byId.get(cancelled)).toMatchObject({
      status: 'cancelled',
      ended_at: '2026-10-06T08:10:00.000Z',
      reason_code: 'kunde_abgesagt',
    });
    expect(byId.get(endedUnpaid)).toMatchObject({
      status: 'ended_unpaid',
      ended_at: '2026-10-06T09:30:00.000Z',
      reason_code: 'nicht_abgeholt',
    });
    expect(page.orders).toHaveLength(5);
    expect(page.incomplete).toEqual([]);
    expect(page.truncated).toBe(false);
  });

  it('the response carries the business date it was read for', async () => {
    const t = await freshTenant('day-date');
    const page = await readDay(t.id);
    expect(page.business_date).toBe(TODAY);
    expect(page.orders).toEqual([]);
  });

  it('includes an order created yesterday and ended today; omits one ended yesterday', async () => {
    const t = await freshTenant('day-window');
    const endedToday = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T19:00:00.000Z', status: 'handed_over' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T09:00:00.000Z' }],
    );
    const endedYesterday = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T18:00:00.000Z', status: 'delivered' },
      [{ type: 'order.delivered', occurredAt: '2026-10-05T19:30:00.000Z' }],
    );

    const page = await readDay(t.id);
    const ids = page.orders.map((o) => o.id);
    expect(ids).toContain(endedToday);
    expect(ids).not.toContain(endedYesterday);
    // Der Geschaeftstag der Bestellung bleibt der Vortag.
    expect(page.orders.find((o) => o.id === endedToday)?.business_date).toBe(YESTERDAY);
  });

  it('omits an order still open from yesterday and an order of tomorrow', async () => {
    const t = await freshTenant('day-exclusions');
    const control = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T09:00:00.000Z',
      status: 'received',
    });
    const openYesterday = await insertOrder(t.id, {
      businessDate: YESTERDAY,
      createdAt: '2026-10-05T19:00:00.000Z',
      status: 'received',
    });
    const tomorrow = await insertOrder(t.id, {
      businessDate: TOMORROW,
      createdAt: '2026-10-06T09:30:00.000Z',
      status: 'received',
    });

    const page = await readDay(t.id);
    const ids = page.orders.map((o) => o.id);
    expect(ids).toEqual([control]);
    expect(page.incomplete.map((i) => i.id)).not.toContain(openYesterday);
    expect(page.incomplete.map((i) => i.id)).not.toContain(tomorrow);
  });

  it('lists newest first by receipt time; equal receipt times are ordered by id descending', async () => {
    const t = await freshTenant('day-order');
    const first = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T07:00:00.000Z',
      status: 'received',
    });
    const second = await insertOrder(
      t.id,
      { businessDate: TODAY, createdAt: '2026-10-06T08:00:00.000Z', status: 'handed_over' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T08:20:00.000Z' }],
    );
    // Gleiche Eingangszeit, absichtlich in aufsteigender ID-Reihenfolge angelegt.
    const tied = [randomUUID(), randomUUID()].sort();
    for (const id of tied) {
      await insertOrder(t.id, {
        id,
        businessDate: TODAY,
        createdAt: '2026-10-06T09:00:00.000Z',
        status: 'received',
      });
    }
    // Gestern angelegt, heute beendet: aeltester Eingang → ganz unten.
    const fromYesterday = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T20:00:00.000Z', status: 'delivered' },
      [{ type: 'order.delivered', occurredAt: '2026-10-06T09:50:00.000Z' }],
    );

    const ids = await dayIds(t.id);
    expect(ids).toEqual([tied[1], tied[0], second, first, fromYesterday]);
  });

  it('end time and reason come from the latest end event', async () => {
    const t = await freshTenant('day-latest');
    // Gestern uebergeben, heute vom Inhaber storniert → zaehlt heute, Grund aus dem Storno.
    const reclaimed = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T18:00:00.000Z', status: 'cancelled' },
      [
        { type: 'order.handed_over', occurredAt: '2026-10-05T18:30:00.000Z' },
        {
          type: 'order.cancelled',
          occurredAt: '2026-10-06T09:15:00.000Z',
          reasonCode: 'reklamation',
        },
      ],
    );
    // Heute geliefert, heute storniert → Endzeit des Stornos.
    const deliveredThenCancelled = await insertOrder(
      t.id,
      {
        businessDate: TODAY,
        createdAt: '2026-10-06T07:00:00.000Z',
        status: 'cancelled',
        orderType: 'delivery',
      },
      [
        { type: 'order.delivered', occurredAt: '2026-10-06T07:40:00.000Z' },
        {
          type: 'order.cancelled',
          occurredAt: '2026-10-06T08:05:00.000Z',
          reasonCode: 'reklamation',
        },
      ],
    );

    const page = await readDay(t.id);
    const byId = new Map(page.orders.map((o) => [o.id, o]));
    expect(byId.get(reclaimed)).toMatchObject({
      status: 'cancelled',
      ended_at: '2026-10-06T09:15:00.000Z',
      reason_code: 'reklamation',
      business_date: YESTERDAY,
    });
    expect(byId.get(deliveredThenCancelled)).toMatchObject({
      status: 'cancelled',
      ended_at: '2026-10-06T08:05:00.000Z',
      reason_code: 'reklamation',
    });
  });

  it('inconsistent orders are marked incomplete and do not break the list', async () => {
    const t = await freshTenant('day-incomplete');
    const intact = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
    });
    // Endzustand ohne Endereignis.
    const noEvent = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:10:00.000Z',
      status: 'cancelled',
    });
    // Lieferung ohne Adresse.
    const noAddress = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:20:00.000Z',
      status: 'received',
      orderType: 'delivery',
      withAddress: false,
    });
    // Storno ohne Grund-Code im Ereignis.
    const noReason = await insertOrder(
      t.id,
      { businessDate: TODAY, createdAt: '2026-10-06T08:30:00.000Z', status: 'cancelled' },
      [{ type: 'order.cancelled', occurredAt: '2026-10-06T08:35:00.000Z' }],
    );

    const page = await readDay(t.id);
    expect(DayOrdersResponseSchema.safeParse(page).success).toBe(true);
    expect(page.orders.map((o) => o.id)).toEqual([intact]);
    const problems = new Map(page.incomplete.map((i) => [i.id, i.problem]));
    expect(problems.get(noEvent)).toBe('end_state_without_event');
    expect(problems.get(noAddress)).toBe('delivery_without_address');
    expect(problems.get(noReason)).toBe('unknown_reason_code');
  });

  it('over the limit the newest orders are kept and truncated is true', async () => {
    const t = await freshTenant('day-limit');
    const ids: string[] = [];
    for (const minutes of [0, 1, 2]) {
      ids.push(
        await insertOrder(t.id, {
          businessDate: TODAY,
          createdAt: minutesAfter('2026-10-06T08:00:00.000Z', minutes),
          status: 'received',
        }),
      );
    }
    const [oldest, middle, newest] = ids;

    const limited = await readDay(t.id, NOW, 2);
    expect(limited.truncated).toBe(true);
    expect(limited.orders.map((o) => o.id)).toEqual([newest, middle]);
    expect(limited.orders.map((o) => o.id)).not.toContain(oldest);

    const exact = await readDay(t.id, NOW, 3);
    expect(exact.truncated).toBe(false);
    expect(exact.orders.map((o) => o.id)).toEqual([newest, middle, oldest]);
  });

  it('business day boundary: at 03:59 local time the previous day is still today, at 04:00 not', async () => {
    const t = await freshTenant('day-cutoff-now');
    const order = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T19:00:00.000Z',
      status: 'received',
    });

    // 2026-10-07 03:59 Berlin (01:59Z) → Geschaeftstag noch 2026-10-06.
    const before = await readDay(t.id, new Date('2026-10-07T01:59:00.000Z'));
    expect(before.business_date).toBe(TODAY);
    expect(before.orders.map((o) => o.id)).toContain(order);

    // 2026-10-07 04:00 Berlin (02:00Z) → neuer Geschaeftstag; die offene Bestellung ist „Vortag".
    const after = await readDay(t.id, new Date('2026-10-07T02:00:00.000Z'));
    expect(after.business_date).toBe(TOMORROW);
    expect(after.orders.map((o) => o.id)).not.toContain(order);
  });

  it('business day boundary for end events: ended 03:59 local belongs to the previous day, 04:00 to today', async () => {
    const t = await freshTenant('day-cutoff-end');
    const ended0359 = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T20:00:00.000Z', status: 'handed_over' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T01:59:00.000Z' }],
    );
    const ended0400 = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T20:01:00.000Z', status: 'handed_over' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T02:00:00.000Z' }],
    );

    const ids = await dayIds(t.id);
    expect(ids).toContain(ended0400);
    expect(ids).not.toContain(ended0359);
  });

  it('a 25-hour business day (end of summer time) still counts 03:30 local after the switch as the same day', async () => {
    const t = await freshTenant('day-dst-25h');
    // Geschaeftstag 2026-10-24 = [2026-10-24 02:00Z, 2026-10-25 03:00Z) (Umstellung 03:00 CEST → 02:00 CET).
    const now = new Date('2026-10-25T02:45:00.000Z'); // 03:45 CET
    const endedLate = await insertOrder(
      t.id,
      { businessDate: '2026-10-23', createdAt: '2026-10-23T20:00:00.000Z', status: 'delivered' },
      [{ type: 'order.delivered', occurredAt: '2026-10-25T02:30:00.000Z' }], // 03:30 CET
    );
    const page = await readDay(t.id, now);
    expect(page.business_date).toBe('2026-10-24');
    expect(page.orders.map((o) => o.id)).toContain(endedLate);
  });

  it('a 23-hour business day (start of summer time) excludes 03:59 local before it began', async () => {
    const t = await freshTenant('day-dst-23h');
    // Geschaeftstag 2027-03-27 = [2027-03-27 03:00Z, 2027-03-28 02:00Z) (Umstellung 02:00 CET → 03:00 CEST).
    const now = new Date('2027-03-28T01:30:00.000Z'); // 03:30 CEST
    const inside = await insertOrder(
      t.id,
      { businessDate: '2027-03-26', createdAt: '2027-03-26T20:00:00.000Z', status: 'delivered' },
      [{ type: 'order.delivered', occurredAt: '2027-03-28T01:15:00.000Z' }], // 03:15 CEST
    );
    const before = await insertOrder(
      t.id,
      { businessDate: '2027-03-26', createdAt: '2027-03-26T20:01:00.000Z', status: 'delivered' },
      [{ type: 'order.delivered', occurredAt: '2027-03-27T02:59:00.000Z' }], // 03:59 CET Vortag
    );
    const page = await readDay(t.id, now);
    expect(page.business_date).toBe('2027-03-27');
    expect(page.orders.map((o) => o.id)).toContain(inside);
    expect(page.orders.map((o) => o.id)).not.toContain(before);
  });

  it('phone suffix search finds orders of the day whose phone digits end with the suffix', async () => {
    const t = await freshTenant('search-basic');
    const plain = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      phone: PHONE_074,
    });
    const withSeparators = await insertOrder(
      t.id,
      {
        businessDate: TODAY,
        createdAt: '2026-10-06T08:05:00.000Z',
        status: 'handed_over',
        phone: '0 30 / 23125-074',
      },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T08:30:00.000Z' }],
    );
    const otherEnding = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:10:00.000Z',
      status: 'received',
      phone: '+49 30 23125 075',
    });
    const noPhone = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:15:00.000Z',
      status: 'received',
      phone: null,
    });

    const short = [...(await search(t.id, '074'))].sort();
    expect(short).toEqual([plain, withSeparators].sort());
    const long = [...(await search(t.id, '125074'))].sort();
    expect(long).toEqual([plain, withSeparators].sort());
    // Nur das Ende zaehlt.
    expect(await search(t.id, '2312')).toEqual([]);
    expect(await search(t.id, '075')).toEqual([otherEnding]);
    for (const hits of [short, long]) {
      expect(hits).not.toContain(noPhone);
      expect(hits).not.toContain(otherEnding);
    }
  });

  it('phone suffix search covers exactly the day set: not yesterday, not open from yesterday, but ended today', async () => {
    const t = await freshTenant('search-day-set');
    const today = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      phone: PHONE_074,
    });
    const endedYesterday = await insertOrder(
      t.id,
      {
        businessDate: YESTERDAY,
        createdAt: '2026-10-05T18:00:00.000Z',
        status: 'delivered',
        phone: PHONE_074,
      },
      [{ type: 'order.delivered', occurredAt: '2026-10-05T19:00:00.000Z' }],
    );
    const openYesterday = await insertOrder(t.id, {
      businessDate: YESTERDAY,
      createdAt: '2026-10-05T19:00:00.000Z',
      status: 'received',
      phone: PHONE_074,
    });
    const endedTodayFromYesterday = await insertOrder(
      t.id,
      {
        businessDate: YESTERDAY,
        createdAt: '2026-10-05T20:00:00.000Z',
        status: 'handed_over',
        phone: PHONE_074,
      },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T09:00:00.000Z' }],
    );

    const hits = [...(await search(t.id, '074'))].sort();
    expect(hits).toEqual([today, endedTodayFromYesterday].sort());
    expect(hits).not.toContain(endedYesterday);
    expect(hits).not.toContain(openYesterday);
  });

  it('an empty or invalid suffix is rejected by the core (the route checks it first)', async () => {
    const t = await freshTenant('search-empty');
    const order = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      phone: PHONE_074,
    });
    for (const suffix of ['', '07', '07a']) {
      await expect(searchPage(t.id, suffix)).rejects.toThrow('ungueltiger Suffix');
    }
    // Gegenprobe: mit Endung wird dieselbe Bestellung gefunden.
    expect(await search(t.id, '074')).toEqual([order]);
  });

  it('the day list never contains the phone number', async () => {
    const t = await freshTenant('day-no-phone');
    // Feste, ziffernarme Werte, damit die Suche nach der Ziffernfolge nicht zufaellig trifft.
    await insertOrder(t.id, {
      id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      orderNumber: 'A-1',
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      orderType: 'delivery',
      phone: PHONE_074,
    });
    await insertOrder(
      t.id,
      {
        id: 'bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb',
        orderNumber: 'B-1',
        businessDate: TODAY,
        createdAt: '2026-10-06T08:00:00.000Z',
        status: 'handed_over',
        phone: '0 30 / 23125-074',
      },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T08:30:00.000Z' }],
    );

    const page = await readDay(t.id);
    expect(page.orders).toHaveLength(2);
    const json = JSON.stringify(page);
    expect(json).not.toContain('contact_phone');
    expect(json).not.toContain(PHONE_074);
    expect(json).not.toContain('23125');
    expect(json.replace(/[^0-9]/g, '')).not.toContain('3023125074');
  });

  it('two-tenant: an order of B with the same name and phone ending never shows for A, list nor search', async () => {
    const a = await freshTenant('iso-A');
    const b = await freshTenant('iso-B');
    const aOrder = await insertOrder(a.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      name: SAME_NAME,
      phone: PHONE_074,
    });
    const bOpen = await insertOrder(b.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T09:00:00.000Z',
      status: 'received',
      name: SAME_NAME,
      phone: PHONE_074,
    });
    const bEnded = await insertOrder(
      b.id,
      {
        businessDate: YESTERDAY,
        createdAt: '2026-10-05T20:00:00.000Z',
        status: 'handed_over',
        name: SAME_NAME,
        phone: PHONE_074,
      },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T09:10:00.000Z' }],
    );
    // B: ein inkonsistenter Beleg darf auch in A's `incomplete` nie auftauchen.
    const bBroken = await insertOrder(b.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T09:20:00.000Z',
      status: 'cancelled',
      name: SAME_NAME,
      phone: PHONE_074,
    });

    const aPage = await readDay(a.id);
    expect(aPage.orders.map((o) => o.id)).toEqual([aOrder]);
    expect(aPage.incomplete).toEqual([]);
    expect(await search(a.id, '074')).toEqual([aOrder]);

    // Gegenprobe unter B: B sieht die eigenen, nie die von A.
    const bPage = await readDay(b.id);
    const bIds = bPage.orders.map((o) => o.id);
    expect(bIds).toEqual([bOpen, bEnded]);
    expect(bIds).not.toContain(aOrder);
    expect(bPage.incomplete.map((i) => i.id)).toEqual([bBroken]);
    expect([...(await search(b.id, '074'))].sort()).toEqual([bOpen, bEnded, bBroken].sort());
  });

  it('an open order with an end event is marked open_with_end_event, also one from yesterday ended today', async () => {
    const t = await freshTenant('day-open-with-end');
    const intact = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
    });
    // Zustand offen, im Protokoll aber uebergeben: Widerspruch.
    const openToday = await insertOrder(
      t.id,
      { businessDate: TODAY, createdAt: '2026-10-06T08:10:00.000Z', status: 'received' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T08:30:00.000Z' }],
    );
    // Gestern angelegt, offen, heute ein Endereignis: steht nie als offen in der Tagesliste.
    const openYesterday = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T19:00:00.000Z', status: 'received' },
      [{ type: 'order.handed_over', occurredAt: '2026-10-06T09:00:00.000Z' }],
    );

    const page = await readDay(t.id);
    expect(DayOrdersResponseSchema.safeParse(page).success).toBe(true);
    expect(page.orders.map((o) => o.id)).toEqual([intact]);
    const problems = new Map(page.incomplete.map((i) => [i.id, i.problem]));
    expect(problems.get(openToday)).toBe('open_with_end_event');
    expect(problems.get(openYesterday)).toBe('open_with_end_event');
  });

  it('a row that violates the list form lands in incomplete as invalid_list_row; the list stays', async () => {
    const t = await freshTenant('day-invalid-row');
    const intact = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
    });
    // Leerer Name: die Listenform verlangt einen nicht-leeren Namen oder null.
    const emptyName = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:10:00.000Z',
      status: 'received',
      name: '',
    });

    const page = await readDay(t.id);
    expect(DayOrdersResponseSchema.safeParse(page).success).toBe(true);
    expect(page.orders.map((o) => o.id)).toEqual([intact]);
    expect(page.incomplete).toEqual([
      { id: emptyName, order_number: emptyName, business_date: TODAY, problem: 'invalid_list_row' },
    ]);
  });

  it('over the limit an order created yesterday and ended today is cut first when it is the oldest', async () => {
    const t = await freshTenant('day-limit-yesterday');
    // Gestern angelegt, heute beendet: aeltester Eingang, faellt bei Kuerzung zuerst heraus, obwohl
    // sein Ende juenger ist als die Eingaenge von heute (gewollt: sortiert wird nach Eingang).
    const fromYesterday = await insertOrder(
      t.id,
      { businessDate: YESTERDAY, createdAt: '2026-10-05T20:00:00.000Z', status: 'delivered' },
      [{ type: 'order.delivered', occurredAt: '2026-10-06T09:55:00.000Z' }],
    );
    const older = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
    });
    const newer = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:01:00.000Z',
      status: 'received',
    });

    const limited = await readDay(t.id, NOW, 2);
    expect(limited.truncated).toBe(true);
    expect(limited.orders.map((o) => o.id)).toEqual([newer, older]);

    const full = await readDay(t.id, NOW, 3);
    expect(full.truncated).toBe(false);
    expect(full.orders.map((o) => o.id)).toEqual([newer, older, fromYesterday]);
  });

  it('phone suffix search also finds an order of the day that is marked incomplete', async () => {
    const t = await freshTenant('search-incomplete');
    const intact = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      phone: PHONE_074,
    });
    // Endzustand ohne Endereignis: markiert zum Ansehen; der Kunde fragt trotzdem danach.
    const broken = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:10:00.000Z',
      status: 'cancelled',
      phone: PHONE_074,
    });

    const page = await readDay(t.id);
    expect(page.incomplete.map((i) => i.id)).toEqual([broken]);
    // Neueste zuerst, wie die Seite.
    expect(await searchPage(t.id, '074')).toEqual({
      order_ids: [broken, intact],
      truncated: false,
    });
  });

  it('phone suffix search over a truncated day page keeps only the newest hits and says truncated', async () => {
    const t = await freshTenant('search-limit');
    const ids: string[] = [];
    for (const minutes of [0, 1, 2]) {
      ids.push(
        await insertOrder(t.id, {
          businessDate: TODAY,
          createdAt: minutesAfter('2026-10-06T08:00:00.000Z', minutes),
          status: 'received',
          phone: PHONE_074,
        }),
      );
    }
    const [oldest, middle, newest] = ids;

    expect(await searchPage(t.id, '074', 2)).toEqual({
      order_ids: [newest, middle],
      truncated: true,
    });
    expect(await searchPage(t.id, '074', 3)).toEqual({
      order_ids: [newest, middle, oldest],
      truncated: false,
    });
  });

  it('phone suffix search compares digits only and only the end of the number', async () => {
    const t = await freshTenant('search-digits');
    const plain = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      phone: '030 23125074',
    });
    const slashDash = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:01:00.000Z',
      status: 'received',
      phone: '0 30 / 23125-074',
    });
    const withText = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:02:00.000Z',
      status: 'received',
      phone: 'Nummer (erfunden) 23125 074',
    });
    const noDigits = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:03:00.000Z',
      status: 'received',
      phone: 'keine Nummer (erfunden)',
    });
    const short = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:04:00.000Z',
      status: 'received',
      phone: '23125-076',
    });

    // Trennzeichen und Text zaehlen nicht; der Suffix darf ueber ein Trennzeichen reichen.
    expect([...(await search(t.id, '074'))].sort()).toEqual([plain, slashDash, withText].sort());
    expect([...(await search(t.id, '125074'))].sort()).toEqual([plain, slashDash, withText].sort());
    // Nur das Ende: Ziffern im Inneren treffen nicht.
    expect(await search(t.id, '23125')).toEqual([]);
    // Laenger als die Ziffernfolge trifft nicht; genau alle Ziffern treffen.
    expect(await search(t.id, '3023125076')).toEqual([]);
    expect(await search(t.id, '23125076')).toEqual([short]);
    // Eine Nummer ohne Ziffern trifft nie.
    for (const suffix of ['074', '076', '000']) {
      expect(await search(t.id, suffix)).not.toContain(noDigits);
    }
  });

  it('phone suffix search in a tenant without orders of the day finds nothing, not truncated', async () => {
    const t = await freshTenant('search-none');
    expect(await searchPage(t.id, '074')).toEqual({ order_ids: [], truncated: false });
  });

  it('an order whose replacement entry is itself invalid (empty order number) fails loudly without values', async () => {
    const t = await freshTenant('day-empty-number');
    const id = await insertOrder(t.id, {
      orderNumber: '',
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      name: 'Testkunde Leernummer (erfunden)',
    });
    const failure = readDay(t.id);
    await expect(failure).rejects.toThrow(id);
    await expect(failure).rejects.toThrow('order_number');
    await expect(failure).rejects.not.toThrow('Leernummer');
  });

  it('reports the cause of an invalid_list_row as field path and code only', async () => {
    const t = await freshTenant('day-row-issues');
    const emptyName = await insertOrder(t.id, {
      businessDate: TODAY,
      createdAt: '2026-10-06T08:00:00.000Z',
      status: 'received',
      name: '',
    });
    const seen: { id: string; issues: readonly { path: string; code: string }[] }[] = [];
    const page = await withTenant(t.id, (tx) =>
      readDayOrders(tx, NOW, {
        limit: LIMIT,
        onInvalidRow: (id, issues) => seen.push({ id, issues }),
      }),
    );
    expect(page.incomplete.map((i) => i.problem)).toEqual(['invalid_list_row']);
    expect(seen).toEqual([
      { id: emptyName, issues: [{ path: 'contact_name', code: 'too_small' }] },
    ]);
  });
});
