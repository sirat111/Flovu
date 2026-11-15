import {
  readBusinessDayClosing,
  readDaySummary,
  readReviewedIncompleteIds,
  reviewIncompleteOrders,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, seedTenant, type DbClient } from '@fluvo/db/testing';
import type { OwnerIncompleteOrders } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';
import {
  BROKEN_NAME,
  BROKEN_PHONE,
  BROKEN_STREET,
  insertBrokenDelivery,
  insertIntactHandedOver,
  reviewEventCountOf,
  reviewEventsOf,
} from './helpers/incomplete-order.js';

// „Gesehen“ an einem Hinweis auf unvollständig gespeicherte, schon beendete Bestellungen (ADR 0041, ADR 0052). Je
// Bestellung entsteht genau ein `order.incomplete_reviewed` mit leerer Payload und der Person nur als Akteur; danach
// nennen Übersicht und Tagesabschluss sie nicht mehr. Wiederholt (zweimal getippt, zweites Gerät) ist es wirkungslos.
// Der Server entscheidet: Nur eine Bestellung, die der Inhaber gerade als unvollständig und beendet genannt bekommt,
// lässt sich als gesehen markieren; sonst wird die ganze Anfrage abgelehnt und nichts geschrieben. Nur der Inhaber.
// Mit der Laufzeitrolle über `withTenant`. Erfundene Testdaten.

// Dienstag 2026-10-06, 12:00 Europe/Berlin; Geschäftstag 2026-10-06.
const NOW = new Date('2026-10-06T10:00:00.000Z');
const TODAY = '2026-10-06';
const YESTERDAY = '2026-10-05';
const deps = fixedDeps(NOW);
const OWNER = 'user:0a11ce00-0000-4000-8000-0000000115a1';
const OTHER_OWNER = 'user:0a11ce00-0000-4000-8000-0000000115a2';

function idsOf(incomplete: OwnerIncompleteOrders): string[] {
  if (incomplete.unchecked.length > 0) throw new Error('unvollständige Bestellungen nicht geprüft');
  return incomplete.orders.map((order) => order.id);
}

describe('reviewIncompleteOrders', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function review(
    tenantId: string,
    orderIds: readonly string[],
    actor = OWNER,
    role: 'owner' | 'annahme' = 'owner',
  ) {
    return withTenant(tenantId, (tx) =>
      reviewIncompleteOrders(tx, { order_ids: [...orderIds], role, actor }, deps),
    );
  }

  async function summaryIds(tenantId: string): Promise<string[]> {
    return idsOf(
      await withTenant(tenantId, (tx) => readDaySummary(tx, NOW)).then((s) => s.incomplete),
    );
  }

  async function closingIds(tenantId: string, day: string | null): Promise<string[]> {
    const result = await withTenant(tenantId, (tx) => readBusinessDayClosing(tx, NOW, day));
    if (!result.ok) throw new Error('Tagesabschluss nicht lesbar');
    return idsOf(result.closing.incomplete);
  }

  it('records one event per order with an empty payload and the owner only as actor', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [ended])).toEqual({ ok: true, changed: true });

    const events = await reviewEventsOf(migrator, tenant.id, ended);
    expect(events.map((e) => [e.actor, e.payload])).toEqual([[OWNER, {}]]);
    const stored = JSON.stringify(events);
    for (const personal of [BROKEN_NAME, BROKEN_STREET, BROKEN_PHONE]) {
      expect(stored).not.toContain(personal);
    }
  });

  it('takes the order out of the overview and the closing of its day', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    expect(await summaryIds(tenant.id)).toEqual([ended]);
    expect(await closingIds(tenant.id, null)).toEqual([ended]);

    await review(tenant.id, [ended]);

    expect(await summaryIds(tenant.id)).toEqual([]);
    expect(await closingIds(tenant.id, null)).toEqual([]);
  });

  it('reviews every order of one note, whatever made it incomplete', async () => {
    const tenant = await seedTenant(migrator);
    const withEvent = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const withoutEvent = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_without_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [withEvent, withoutEvent])).toEqual({ ok: true, changed: true });

    expect(await reviewEventsOf(migrator, tenant.id, withEvent)).toHaveLength(1);
    expect(await reviewEventsOf(migrator, tenant.id, withoutEvent)).toHaveLength(1);
    expect(await summaryIds(tenant.id)).toEqual([]);
  });

  it('a second tap and a second device change nothing and write no second event', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [ended])).toEqual({ ok: true, changed: true });
    expect(await review(tenant.id, [ended])).toEqual({ ok: true, changed: false });
    expect(await review(tenant.id, [ended], OTHER_OWNER)).toEqual({ ok: true, changed: false });

    expect((await reviewEventsOf(migrator, tenant.id, ended)).map((e) => e.actor)).toEqual([OWNER]);
  });

  it('two taps at the same time still write one event', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    const results = await Promise.all([
      review(tenant.id, [ended]),
      review(tenant.id, [ended], OTHER_OWNER),
    ]);

    expect(results.map((r) => r.ok)).toEqual([true, true]);
    expect(results.filter((r) => r.ok && r.changed)).toHaveLength(1);
    expect(await reviewEventsOf(migrator, tenant.id, ended)).toHaveLength(1);
  });

  it('records only the new one when part of the note was reviewed already', async () => {
    const tenant = await seedTenant(migrator);
    const first = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    await review(tenant.id, [first]);
    const second = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [first, second], OTHER_OWNER)).toEqual({
      ok: true,
      changed: true,
    });

    expect((await reviewEventsOf(migrator, tenant.id, first)).map((e) => e.actor)).toEqual([OWNER]);
    expect((await reviewEventsOf(migrator, tenant.id, second)).map((e) => e.actor)).toEqual([
      OTHER_OWNER,
    ]);
  });

  it('a new incompletely saved order brings a note again', async () => {
    const tenant = await seedTenant(migrator);
    const reviewed = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    await review(tenant.id, [reviewed]);

    const fresh = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await summaryIds(tenant.id)).toEqual([fresh]);
    expect(await closingIds(tenant.id, null)).toEqual([fresh]);
  });

  it('reviews an ended order of an earlier day; it leaves the closing of that day', async () => {
    const tenant = await seedTenant(migrator);
    const earlier = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: YESTERDAY,
      endedAt: `${YESTERDAY}T09:00:00.000Z`,
    });
    expect(await closingIds(tenant.id, YESTERDAY)).toEqual([earlier]);

    expect(await review(tenant.id, [earlier])).toEqual({ ok: true, changed: true });

    expect(await closingIds(tenant.id, YESTERDAY)).toEqual([]);
  });

  it('refuses an order that is still open, and writes nothing for the rest of the note', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const open = await insertBrokenDelivery(migrator, tenant.id, { businessDate: TODAY });

    expect(await review(tenant.id, [ended, open])).toEqual({ ok: false, error: 'still_open' });

    expect(await reviewEventCountOf(migrator, tenant.id)).toBe(0);
    expect(new Set(await summaryIds(tenant.id))).toEqual(new Set([ended, open]));
  });

  it('refuses an order that is not incomplete, and writes nothing', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const intact = await insertIntactHandedOver(migrator, tenant.id, TODAY);

    expect(await review(tenant.id, [intact])).toEqual({ ok: false, error: 'not_incomplete' });
    expect(await review(tenant.id, [ended, intact])).toEqual({
      ok: false,
      error: 'not_incomplete',
    });

    expect(await reviewEventCountOf(migrator, tenant.id)).toBe(0);
  });

  it('calls an unknown order not found, and writes nothing for the rest of the note', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [ended, randomUUID()])).toEqual({
      ok: false,
      error: 'not_found',
    });

    expect(await reviewEventCountOf(migrator, tenant.id)).toBe(0);
  });

  it('is only for the owner: the annahme is refused and nothing is written', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [ended], OWNER, 'annahme')).toEqual({
      ok: false,
      error: 'forbidden',
    });

    expect(await reviewEventCountOf(migrator, tenant.id)).toBe(0);
    expect(await summaryIds(tenant.id)).toEqual([ended]);
  });

  it('refuses an empty list and the same order twice as invalid input', async () => {
    const tenant = await seedTenant(migrator);
    const ended = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });

    expect(await review(tenant.id, [])).toEqual({ ok: false, error: 'invalid_input' });
    expect(await review(tenant.id, [ended, ended])).toEqual({ ok: false, error: 'invalid_input' });

    expect(await reviewEventCountOf(migrator, tenant.id)).toBe(0);
  });
});

describe('readReviewedIncompleteIds', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('names of the asked orders exactly those reviewed', async () => {
    const tenant = await seedTenant(migrator);
    const reviewed = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    const notYet = await insertBrokenDelivery(migrator, tenant.id, {
      state: 'cancelled_with_event',
      businessDate: TODAY,
    });
    await withTenant(tenant.id, (tx) =>
      reviewIncompleteOrders(tx, { order_ids: [reviewed], role: 'owner', actor: OWNER }, deps),
    );

    const ids = await withTenant(tenant.id, (tx) =>
      readReviewedIncompleteIds(tx, [reviewed, notYet, randomUUID()]),
    );

    expect([...ids]).toEqual([reviewed]);
    expect([...(await withTenant(tenant.id, (tx) => readReviewedIncompleteIds(tx, [])))]).toEqual(
      [],
    );
  });
});
