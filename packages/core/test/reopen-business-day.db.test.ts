import {
  cancelOrder,
  checkOpeningState,
  closeBusinessDay,
  createOrder,
  listUnclosedBusinessDays,
  readBusinessDayClosing,
  readUnclosedEarlier,
  reopenBusinessDay,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  seedAlwaysOpen,
  seedMenuTree,
  seedOrderableItem,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import type { Channel, CreateOrderInput, ReopenReason, UserRole } from '@fluvo/schemas';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Einen Tagesabschluss wieder oeffnen (ADR 0082). Geoeffnet wird ein bestimmter Abschluss: Es entsteht eine Zeile in
// `business_day_reopenings` und das Ereignis `business_day.reopened`, der Abschluss selbst bleibt unberuehrt. „Zu“ heisst:
// Es gibt einen Abschluss ohne Oeffnung. Das gilt fuer Anlage (beide Kanaele), Oeffnungsstand, Storno aus einem
// Endzustand, die Seite Tagesabschluss und den Hinweis auf nicht abgeschlossene Vortage. Danach laesst sich der Tag erneut
// abschliessen, unter der naechsten Nummer. Nur der Inhaber, nur der laufende Geschaeftstag, nur ein Grund aus fester
// Liste.
//
// Gegen echtes PostgreSQL; die Befehle laufen ueber `withTenant`, nachgelesen wird mit der Laufzeitrolle `fluvo_app`
// unter dem Tenant (RLS greift). Die Uhr wird hereingereicht. Erfundene Restaurants und Personen.

// Europe/Berlin im November (UTC+1), Tagesgrenze 04:00. Freitag 2026-11-06, Samstag 2026-11-07.
const FRIDAY = '2026-11-06';
const SATURDAY = '2026-11-07';
const SUNDAY = '2026-11-08';
const SAT_2200 = new Date('2026-11-07T21:00:00.000Z');
const SAT_2230 = new Date('2026-11-07T21:30:00.000Z');
const SAT_2300 = new Date('2026-11-07T22:00:00.000Z');
const SAT_2330 = new Date('2026-11-07T22:30:00.000Z');
const SUN_0359 = new Date('2026-11-08T02:59:00.000Z'); // noch Geschaeftstag Samstag
const SUN_0400 = new Date('2026-11-08T03:00:00.000Z'); // schon Geschaeftstag Sonntag
const SUN_1200 = new Date('2026-11-08T11:00:00.000Z');

const OWNER_NAME = 'Inhaberin Oeffnen (erfunden)';
const STAFF = 'user:0a11ce00-0000-4000-8000-000000000c01';
const CONTACT_NAME = 'Gast Oeffnen (erfunden)';
const CONTACT_PHONE = '+49 30 23125 371';

interface Fixture {
  readonly tenantId: string;
  readonly ownerId: string;
  readonly itemId: string;
  readonly variantId: string;
}

interface ClosingRow {
  readonly id: string;
  readonly closing_no: number;
  readonly closed_by: string;
  readonly closed_at: string;
}

interface ReopeningRow {
  readonly id: string;
  readonly closing_id: string;
  readonly reason_code: string;
  readonly reopened_by: string;
  readonly reopened_at: string;
}

interface DayEvent {
  readonly type: string;
  readonly actor: string;
  readonly order_id: string | null;
  readonly payload: unknown;
}

describe('reopenBusinessDay', () => {
  let migrator: DbClient;
  let reader: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    reader = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(reader);
    await closeQuietly(migrator);
  });

  async function seedFixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
    await seedAlwaysOpen(migrator, tenant.id);
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: OWNER_NAME,
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const { itemId, variantId } = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1200,
    });
    return { tenantId: tenant.id, ownerId, itemId, variantId };
  }

  const close = (f: Fixture, businessDate: string, now: Date) =>
    withTenant(f.tenantId, (tx) =>
      closeBusinessDay(
        tx,
        {
          business_date: businessDate,
          role: 'owner',
          actor: `user:${f.ownerId}`,
          closed_by: f.ownerId,
        },
        fixedDeps(now),
      ),
    );

  async function closed(f: Fixture, businessDate: string, now: Date): Promise<string> {
    const result = await close(f, businessDate, now);
    if (!result.ok || !result.changed) throw new Error('test setup: day was not closed');
    return result.closing_id;
  }

  const reopen = (
    f: Fixture,
    closingId: string,
    now: Date,
    reason: ReopenReason = 'closed_by_mistake',
    who: { readonly role: UserRole; readonly userId: string } = {
      role: 'owner',
      userId: f.ownerId,
    },
  ) =>
    withTenant(f.tenantId, (tx) =>
      reopenBusinessDay(
        tx,
        {
          closing_id: closingId,
          reason,
          role: who.role,
          actor: `user:${who.userId}`,
          reopened_by: who.userId,
        },
        fixedDeps(now),
      ),
    );

  // Eine Eingabe, die das Schema nicht zulaesst: Der Kern muss sie selbst abweisen, also geht sie bewusst an der
  // Typpruefung vorbei.
  const reopenUnchecked = (f: Fixture, raw: unknown, now: Date) =>
    withTenant(f.tenantId, (tx) =>
      reopenBusinessDay(tx, raw as Parameters<typeof reopenBusinessDay>[1], fixedDeps(now)),
    );

  async function reopened(f: Fixture, closingId: string, now: Date): Promise<string> {
    const result = await reopen(f, closingId, now);
    if (!result.ok || !result.changed) throw new Error('test setup: day was not reopened');
    return result.reopening_id;
  }

  function orderInput(f: Fixture, channel: Channel): CreateOrderInput {
    return {
      order_type: 'takeaway',
      channel,
      actor: channel === 'voice' ? 'voice' : STAFF,
      idempotency_key: `reopen-${randomUUID()}`,
      items: [{ item_id: f.itemId, variant_id: f.variantId, quantity: 1 }],
      contact_name: CONTACT_NAME,
      contact_phone: CONTACT_PHONE,
    };
  }

  const create = (f: Fixture, now: Date, channel: Channel = 'manual') =>
    withTenant(f.tenantId, (tx) => createOrder(tx, orderInput(f, channel), fixedDeps(now)));

  const cancel = (
    f: Fixture,
    orderId: string,
    now: Date,
    reason: 'reklamation' | 'kunde_abgesagt',
  ) =>
    withTenant(f.tenantId, (tx) =>
      cancelOrder(
        tx,
        { order_id: orderId, role: 'owner', actor: `user:${f.ownerId}`, reason },
        fixedDeps(now),
      ),
    );

  const openingState = (f: Fixture, now: Date) =>
    withTenant(f.tenantId, (tx) => checkOpeningState(tx, { now }));

  async function closingPage(f: Fixture, now: Date) {
    const result = await withTenant(f.tenantId, (tx) => readBusinessDayClosing(tx, now, null));
    if (!result.ok) throw new Error(`test setup: closing page refused (${result.error})`);
    return result.closing;
  }

  // Eine erledigte Bestellung des Tages, unmittelbar als Zeile: `createOrder` legt nur `received` an.
  async function seedDelivered(f: Fixture, businessDate: string): Promise<string> {
    const orderId = randomUUID();
    await runAsTenant(migrator, f.tenantId, async () => {
      await migrator.query(
        `insert into orders
           (id, tenant_id, order_number, order_type, status, business_date, channel,
            subtotal_cents, total_cents)
         values ($1, $2, $3, 'pickup', 'delivered', $4::date, 'manual', 1200, 1200)`,
        [orderId, f.tenantId, orderId.slice(0, 8), businessDate],
      );
    });
    return orderId;
  }

  async function closingsOf(f: Fixture, businessDate: string): Promise<ClosingRow[]> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<ClosingRow>(
        `select id, closing_no, closed_by,
                to_char(closed_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as closed_at
           from business_day_closings where business_date = $1::date
          order by closing_no`,
        [businessDate],
      );
      return res.rows;
    });
  }

  async function reopeningsOf(f: Fixture): Promise<ReopeningRow[]> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<ReopeningRow>(
        `select id, closing_id, reason_code, reopened_by,
                to_char(reopened_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as reopened_at
           from business_day_reopenings
          order by reopened_at, id`,
      );
      return res.rows;
    });
  }

  async function dayEventsOf(f: Fixture): Promise<DayEvent[]> {
    return runAsTenant(reader, f.tenantId, async () => {
      const res = await reader.query<DayEvent>(
        `select type, actor, order_id, payload from order_events
          where type in ('business_day.closed', 'business_day.reopened')
          order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  describe('reopening the closed running day', () => {
    it('writes one reopening and one event, and leaves the closing untouched', async () => {
      const f = await seedFixture('Oeffnen');
      const closingId = await closed(f, SATURDAY, SAT_2200);
      const closingsBefore = await closingsOf(f, SATURDAY);

      const result = await reopen(f, closingId, SAT_2300);

      expect(result).toEqual({
        ok: true,
        business_date: SATURDAY,
        closing_id: closingId,
        reopening_id: expect.any(String),
        changed: true,
        day_open: true,
      });
      if (!result.ok) return;
      expect(await reopeningsOf(f)).toEqual([
        {
          id: result.reopening_id,
          closing_id: closingId,
          reason_code: 'closed_by_mistake',
          reopened_by: f.ownerId,
          reopened_at: SAT_2300.toISOString(),
        },
      ]);
      expect(await closingsOf(f, SATURDAY)).toEqual(closingsBefore);
      expect(closingsBefore).toEqual([
        {
          id: closingId,
          closing_no: 1,
          closed_by: f.ownerId,
          closed_at: SAT_2200.toISOString(),
        },
      ]);

      const events = await dayEventsOf(f);
      expect(events.map((e) => e.type)).toEqual(['business_day.closed', 'business_day.reopened']);
      // Payload genau diese vier Felder, ohne Bestellbezug, ohne Namen (ADR 0052): Der Name wird live gelesen.
      expect(events[1]).toEqual({
        type: 'business_day.reopened',
        actor: `user:${f.ownerId}`,
        order_id: null,
        payload: {
          business_date: SATURDAY,
          closing_id: closingId,
          reopening_id: result.reopening_id,
          reason_code: 'closed_by_mistake',
        },
      });
      expect(JSON.stringify(events)).not.toContain(OWNER_NAME);
    });

    it('takes orders again by hand and on the path of the phone AI, says open and lets an ended order be cancelled; closed again, all of it is refused', async () => {
      const f = await seedFixture('Wieder offen');
      const firstDelivered = await seedDelivered(f, SATURDAY);
      const secondDelivered = await seedDelivered(f, SATURDAY);
      const firstClosing = await closed(f, SATURDAY, SAT_2200);

      expect(await create(f, SAT_2230, 'manual')).toEqual({ ok: false, error: 'day_closed' });
      expect(await create(f, SAT_2230, 'voice')).toEqual({ ok: false, error: 'day_closed' });
      expect(await openingState(f, SAT_2230)).toMatchObject({ outcome: 'closed' });
      expect(await cancel(f, firstDelivered, SAT_2230, 'reklamation')).toEqual({
        ok: false,
        error: 'day_closed',
      });

      await reopened(f, firstClosing, SAT_2230);

      const byHand = await create(f, SAT_2300, 'manual');
      const byPhone = await create(f, SAT_2300, 'voice');
      expect(byHand).toMatchObject({ ok: true, status: 'received' });
      expect(byPhone).toMatchObject({ ok: true, status: 'received' });
      expect(await openingState(f, SAT_2300)).toMatchObject({ outcome: 'open' });
      expect(await cancel(f, firstDelivered, SAT_2300, 'reklamation')).toMatchObject({
        ok: true,
        status: 'cancelled',
      });

      // Offene Bestellungen hielten den Abschluss auf; sie werden beendet.
      for (const created of [byHand, byPhone]) {
        if (!created.ok) throw new Error('test setup: order was not created');
        expect(await cancel(f, created.order_id, SAT_2300, 'kunde_abgesagt')).toMatchObject({
          ok: true,
        });
      }
      const again = await close(f, SATURDAY, SAT_2330);
      expect(again).toMatchObject({ ok: true, business_date: SATURDAY, changed: true });
      if (!again.ok) return;
      expect(again.closing_id).not.toBe(firstClosing);

      expect(await create(f, SAT_2330, 'manual')).toEqual({ ok: false, error: 'day_closed' });
      expect(await create(f, SAT_2330, 'voice')).toEqual({ ok: false, error: 'day_closed' });
      expect(await openingState(f, SAT_2330)).toMatchObject({ outcome: 'closed' });
      expect(await cancel(f, secondDelivered, SAT_2330, 'reklamation')).toEqual({
        ok: false,
        error: 'day_closed',
      });
    });

    it('closes, reopens, closes and reopens again: four unchanged rows, four events, closing numbers 1 and 2', async () => {
      const f = await seedFixture('Zweimal');
      const first = await closed(f, SATURDAY, SAT_2200);
      const firstReopening = await reopened(f, first, SAT_2230);
      const firstRows = {
        closings: await closingsOf(f, SATURDAY),
        reopenings: await reopeningsOf(f),
      };

      const second = await closed(f, SATURDAY, SAT_2300);
      const secondResult = await reopen(f, second, SAT_2330, 'more_orders');
      expect(secondResult).toMatchObject({ ok: true, closing_id: second, changed: true });
      if (!secondResult.ok) return;

      const closings = await closingsOf(f, SATURDAY);
      expect(closings).toEqual([
        ...firstRows.closings,
        { id: second, closing_no: 2, closed_by: f.ownerId, closed_at: SAT_2300.toISOString() },
      ]);
      expect(closings.map((c) => c.closing_no)).toEqual([1, 2]);
      expect(await reopeningsOf(f)).toEqual([
        ...firstRows.reopenings,
        {
          id: secondResult.reopening_id,
          closing_id: second,
          reason_code: 'more_orders',
          reopened_by: f.ownerId,
          reopened_at: SAT_2330.toISOString(),
        },
      ]);
      expect(firstRows.reopenings.map((r) => [r.id, r.closing_id])).toEqual([
        [firstReopening, first],
      ]);

      const events = await dayEventsOf(f);
      expect(events.map((e) => [e.type, e.payload])).toEqual([
        ['business_day.closed', { business_date: SATURDAY, closing_id: first }],
        [
          'business_day.reopened',
          {
            business_date: SATURDAY,
            closing_id: first,
            reopening_id: firstReopening,
            reason_code: 'closed_by_mistake',
          },
        ],
        ['business_day.closed', { business_date: SATURDAY, closing_id: second }],
        [
          'business_day.reopened',
          {
            business_date: SATURDAY,
            closing_id: second,
            reopening_id: secondResult.reopening_id,
            reason_code: 'more_orders',
          },
        ],
      ]);
      expect(await create(f, SAT_2330)).toMatchObject({ ok: true });
    });
  });

  describe('repeats', () => {
    it('a second reopening of the same closing changes nothing and names the same reopening', async () => {
      const f = await seedFixture('Doppeltipp');
      const closingId = await closed(f, SATURDAY, SAT_2200);
      const reopeningId = await reopened(f, closingId, SAT_2230);

      const repeat = await reopen(f, closingId, SAT_2300, 'other');

      expect(repeat).toEqual({
        ok: true,
        business_date: SATURDAY,
        closing_id: closingId,
        reopening_id: reopeningId,
        changed: false,
        day_open: true,
      });
      expect((await reopeningsOf(f)).map((r) => [r.id, r.reason_code])).toEqual([
        [reopeningId, 'closed_by_mistake'],
      ]);
      expect((await dayEventsOf(f)).map((e) => e.type)).toEqual([
        'business_day.closed',
        'business_day.reopened',
      ]);
    });

    it('a late repeat with the first closing, after the day was closed again, leaves the new closing closed', async () => {
      const f = await seedFixture('Spaete Wiederholung');
      const first = await closed(f, SATURDAY, SAT_2200);
      const firstReopening = await reopened(f, first, SAT_2230);
      const second = await closed(f, SATURDAY, SAT_2300);

      const late = await reopen(f, first, SAT_2330);

      expect(late).toEqual({
        ok: true,
        business_date: SATURDAY,
        closing_id: first,
        reopening_id: firstReopening,
        changed: false,
        // Der neue Abschluss gilt: Die Antwort darf nicht klingen, als waere der Tag offen.
        day_open: false,
      });
      expect((await reopeningsOf(f)).map((r) => r.closing_id)).toEqual([first]);
      expect(await create(f, SAT_2330)).toEqual({ ok: false, error: 'day_closed' });
      expect((await closingPage(f, SAT_2330)).closed?.closing_id).toBe(second);
    });

    it('closing a closed day again answers with the closing in effect, not the first one', async () => {
      const f = await seedFixture('Wirksamer Abschluss');
      const first = await closed(f, SATURDAY, SAT_2200);
      await reopened(f, first, SAT_2230);
      const second = await closed(f, SATURDAY, SAT_2300);

      expect(await close(f, SATURDAY, SAT_2330)).toEqual({
        ok: true,
        business_date: SATURDAY,
        closing_id: second,
        changed: false,
      });
      expect((await closingsOf(f, SATURDAY)).map((c) => c.id)).toEqual([first, second]);
    });
  });

  describe('the closing page', () => {
    it('reads the day closed, open and closed again, naming the closing in effect', async () => {
      const f = await seedFixture('Seite');
      const first = await closed(f, SATURDAY, SAT_2200);
      expect((await closingPage(f, SAT_2200)).closed).toEqual({
        closing_id: first,
        closed_at: SAT_2200.toISOString(),
        closed_by_name: OWNER_NAME,
      });

      await reopened(f, first, SAT_2230);
      expect((await closingPage(f, SAT_2230)).closed).toBeNull();

      const second = await closed(f, SATURDAY, SAT_2300);
      expect((await closingPage(f, SAT_2300)).closed).toEqual({
        closing_id: second,
        closed_at: SAT_2300.toISOString(),
        closed_by_name: OWNER_NAME,
      });
    });
  });

  describe('a reopened day that is forgotten', () => {
    it('stands as not closed on the next day, and no longer once it is closed again', async () => {
      const f = await seedFixture('Vergessen');
      await seedDelivered(f, SATURDAY);
      const first = await closed(f, SATURDAY, SAT_2200);
      const unclosed = () =>
        withTenant(f.tenantId, async (tx) => ({
          list: (await listUnclosedBusinessDays(tx, SUN_1200)).map((d) => d.business_date),
          earlier: await readUnclosedEarlier(tx, SUNDAY),
        }));

      expect(await unclosed()).toEqual({ list: [], earlier: null });

      await reopened(f, first, SAT_2230);
      expect(await unclosed()).toEqual({
        list: [SATURDAY],
        earlier: { count: 1, oldest: SATURDAY },
      });

      await closed(f, SATURDAY, SAT_2300);
      expect(await unclosed()).toEqual({ list: [], earlier: null });
    });
  });

  describe('a closing of the previous version of the app', () => {
    it('written without a number, it closes the day and can be reopened and closed again', async () => {
      const f = await seedFixture('Altbestand');
      const legacy = randomUUID();
      // Genau so fuegt die vorige Fassung an: ohne `closing_no`.
      await runAsTenant(migrator, f.tenantId, () =>
        migrator.query(
          `insert into business_day_closings (id, tenant_id, business_date, closed_by, closed_at)
           values ($1, $2, $3::date, $4, $5)`,
          [legacy, f.tenantId, SATURDAY, f.ownerId, SAT_2200],
        ),
      );
      expect(await create(f, SAT_2230)).toEqual({ ok: false, error: 'day_closed' });
      expect(await openingState(f, SAT_2230)).toMatchObject({ outcome: 'closed' });

      expect(await reopen(f, legacy, SAT_2230)).toMatchObject({
        ok: true,
        closing_id: legacy,
        changed: true,
      });
      const created = await create(f, SAT_2300);
      expect(created).toMatchObject({ ok: true });
      if (!created.ok) return;
      await cancel(f, created.order_id, SAT_2300, 'kunde_abgesagt');

      expect(await close(f, SATURDAY, SAT_2330)).toMatchObject({ ok: true, changed: true });
      expect((await closingsOf(f, SATURDAY)).map((c) => [c.closing_no, c.id === legacy])).toEqual([
        [1, true],
        [2, false],
      ]);
    });
  });

  describe('limits', () => {
    it('only the owner: the annahme is refused (forbidden) and nothing is written', async () => {
      const f = await seedFixture('Annahme');
      const annahmeId = await seedUser(migrator, f.tenantId, { role: 'annahme', pinHash: null });
      const closingId = await closed(f, SATURDAY, SAT_2200);

      expect(
        await reopen(f, closingId, SAT_2230, 'closed_by_mistake', {
          role: 'annahme',
          userId: annahmeId,
        }),
      ).toEqual({ ok: false, error: 'forbidden' });
      expect(await reopeningsOf(f)).toEqual([]);
      expect(await create(f, SAT_2230)).toEqual({ ok: false, error: 'day_closed' });
    });

    it.each([
      ['a reason outside the list', { reason: 'Freitext (erfunden)' }],
      ['a closing that is no uuid', { closing_id: SATURDAY }],
    ])('refuses %s as invalid_input, even before the role', async (_name, change) => {
      const f = await seedFixture('Eingabe');
      const closingId = await closed(f, SATURDAY, SAT_2200);
      const annahmeId = await seedUser(migrator, f.tenantId, { role: 'annahme', pinHash: null });
      const result = await reopenUnchecked(
        f,
        {
          closing_id: closingId,
          reason: 'closed_by_mistake',
          role: 'annahme',
          actor: `user:${annahmeId}`,
          reopened_by: annahmeId,
          ...change,
        },
        SAT_2230,
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await reopeningsOf(f)).toEqual([]);
    });

    it('refuses an extra field such as a note as invalid_input', async () => {
      const f = await seedFixture('Zusatzfeld');
      const closingId = await closed(f, SATURDAY, SAT_2200);
      const result = await reopenUnchecked(
        f,
        {
          closing_id: closingId,
          reason: 'closed_by_mistake',
          role: 'owner',
          actor: `user:${f.ownerId}`,
          reopened_by: f.ownerId,
          note: 'aus Versehen (erfunden)',
        },
        SAT_2230,
      );
      expect(result).toEqual({ ok: false, error: 'invalid_input' });
      expect(await reopeningsOf(f)).toEqual([]);
    });

    it('an unknown closing is not_found; for the annahme it stays forbidden', async () => {
      const f = await seedFixture('Unbekannt');
      const annahmeId = await seedUser(migrator, f.tenantId, { role: 'annahme', pinHash: null });
      expect(await reopen(f, randomUUID(), SAT_2230)).toEqual({ ok: false, error: 'not_found' });
      expect(
        await reopen(f, randomUUID(), SAT_2230, 'closed_by_mistake', {
          role: 'annahme',
          userId: annahmeId,
        }),
      ).toEqual({ ok: false, error: 'forbidden' });
    });

    it('a closing of a past day is not_current_day and nothing is written', async () => {
      const f = await seedFixture('Vortag');
      const friday = await closed(f, FRIDAY, SAT_2200);

      expect(await reopen(f, friday, SAT_2230)).toEqual({ ok: false, error: 'not_current_day' });
      expect(await reopeningsOf(f)).toEqual([]);
      expect((await dayEventsOf(f)).map((e) => e.type)).toEqual(['business_day.closed']);
    });

    it('the day boundary of the restaurant decides, by the clock handed in: 03:59 still reopens', async () => {
      const f = await seedFixture('Grenze vorher');
      const closingId = await closed(f, SATURDAY, SAT_2300);

      expect(await reopen(f, closingId, SUN_0359)).toMatchObject({
        ok: true,
        business_date: SATURDAY,
        changed: true,
      });
    });

    it('the day boundary of the restaurant decides, by the clock handed in: 04:00 no longer', async () => {
      const f = await seedFixture('Grenze nachher');
      const closingId = await closed(f, SATURDAY, SAT_2300);

      expect(await reopen(f, closingId, SUN_0400)).toEqual({
        ok: false,
        error: 'not_current_day',
      });
      expect(await reopeningsOf(f)).toEqual([]);
    });
  });

  describe('two restaurants', () => {
    it('A reopening the closing of B is not_found, also for a past day, and B stays closed', async () => {
      const a = await seedFixture('Fremd A');
      const b = await seedFixture('Fremd B');
      const ofB = await closed(b, SATURDAY, SAT_2200);
      const pastOfB = await closed(b, FRIDAY, SAT_2200);
      const eventsOfB = await dayEventsOf(b);

      expect(await reopen(a, ofB, SAT_2230)).toEqual({ ok: false, error: 'not_found' });
      // Auch ein vergangener Abschluss von B bleibt fuer A unbekannt, nicht „falscher Tag“.
      expect(await reopen(a, pastOfB, SAT_2230)).toEqual({ ok: false, error: 'not_found' });

      expect(await reopeningsOf(a)).toEqual([]);
      expect(await reopeningsOf(b)).toEqual([]);
      expect(await dayEventsOf(b)).toEqual(eventsOfB);
      expect(await dayEventsOf(a)).toEqual([]);
      expect(await create(b, SAT_2230)).toEqual({ ok: false, error: 'day_closed' });
    });

    it('the reopening of B opens only the day of B, never the closed day of A', async () => {
      const a = await seedFixture('Offen A');
      const b = await seedFixture('Offen B');
      await closed(a, SATURDAY, SAT_2200);
      const ofB = await closed(b, SATURDAY, SAT_2200);

      await reopened(b, ofB, SAT_2230);

      expect(await create(b, SAT_2300)).toMatchObject({ ok: true });
      expect(await create(a, SAT_2300)).toEqual({ ok: false, error: 'day_closed' });
      expect(await openingState(a, SAT_2300)).toMatchObject({ outcome: 'closed' });
      expect(await reopeningsOf(a)).toEqual([]);
    });
  });
});
