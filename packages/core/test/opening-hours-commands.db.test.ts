import { randomUUID } from 'node:crypto';
import {
  addClosure,
  createOrder,
  readOpeningHours,
  removeClosure,
  resolveOpeningState,
  setOpeningDay,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedMenuTree,
  seedOpeningHours,
  seedOrderableItem,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import type { CreateOrderInput } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { fixedDeps } from './helpers/clock.js';

// Pflege der Oeffnungszeiten im Kern gegen echtes PostgreSQL als `fluvo_app` (FA-18, Q47): Die Wochenregel setzt
// nur der Inhaber, datierte Ausnahmen auch die Annahme (FA-18 2a). Die Tagesgrenze liegt in keinem Fenster, Fenster
// ueberschneiden sich nicht. Trifft eine Aenderung angenommene Vorbestellungen, nennt der Kern sie und speichert erst
// nach Bestaetigung genau dieser Bestellungen; storniert wird nichts. Ersetzen und Entfernen heisst archivieren, alle
// Lesewege ueberspringen archivierte Zeilen. Jede Aenderung steht genau einmal im Protokoll, ohne Personendaten.
// Erfundene Testdaten.

// Montag 2026-10-19, 12:00 Europe/Berlin (CEST).
const MONDAY_NOON = new Date('2026-10-19T10:00:00.000Z');
const deps = fixedDeps(MONDAY_NOON);
// Dienstag 2026-10-20 18:30 und Mittwoch 2026-10-21 12:15 Ortszeit.
const TUESDAY_EVENING = new Date('2026-10-20T16:30:00.000Z');
const WEDNESDAY_NOON = new Date('2026-10-21T10:15:00.000Z');
const NAME_A = 'Marta Beispiel (erfunden)';

interface Fixture {
  readonly tenantId: string;
  readonly owner: string;
  readonly annahme: string;
  readonly tuesday: string;
  readonly wednesday: string;
  readonly preorder: (date: string, time: string, name: string | null) => Promise<string>;
}

type EventRow = { type: string; actor: string; payload: Record<string, unknown> };

describe('opening hour maintenance commands', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Di 17–22, Mi 11:30–14 und 17–22; je eine Vorbestellung Di 18:30 und Mi 12:15.
  async function fixture(label: string): Promise<Fixture> {
    const tenant = await seedTenant(migrator, { name: `Pizzeria Zeiten ${label} (erfunden)` });
    for (const [weekday, openTime, closeTime] of [
      [2, '17:00', '22:00'],
      [3, '11:30', '14:00'],
      [3, '17:00', '22:00'],
    ] as const) {
      await seedOpeningHours(migrator, tenant.id, { weekday, openTime, closeTime });
    }
    const ownerId = await seedUser(migrator, tenant.id, {
      role: 'owner',
      pinHash: null,
      displayName: 'Sven (erfunden)',
    });
    const annahmeId = await seedUser(migrator, tenant.id, {
      role: 'annahme',
      pinHash: null,
      displayName: 'Jana (erfunden)',
    });
    const tree = await seedMenuTree(migrator, tenant.id);
    const item = await seedOrderableItem(migrator, tenant.id, tree.categoryId, {
      priceCents: 1250,
    });
    const preorder = async (date: string, time: string, name: string | null) => {
      const raw: unknown = {
        order_type: 'pickup',
        channel: 'manual',
        actor: `user:${annahmeId}`,
        idempotency_key: `pre-${randomUUID()}`,
        items: [{ item_id: item.itemId, variant_id: item.variantId, quantity: 1 }],
        requested_time: { date, time },
        ...(name === null ? {} : { contact_name: name }),
      };
      // Die Eingabe prueft der Befehl selbst; der Test reicht sie roh durch.
      const input = raw as CreateOrderInput;
      const result = await withTenant(tenant.id, (tx) => createOrder(tx, input, deps));
      if (!result.ok) throw new Error(`setup createOrder failed: ${result.error}`);
      return result.order_id;
    };
    return {
      tenantId: tenant.id,
      owner: `user:${ownerId}`,
      annahme: `user:${annahmeId}`,
      tuesday: await preorder('2026-10-20', '18:30', NAME_A),
      wednesday: await preorder('2026-10-21', '12:15', null),
      preorder,
    };
  }

  async function events(tenantId: string): Promise<EventRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, actor, payload from order_events
          where type in ('opening_hours.changed', 'closure.added', 'closure.removed')
          order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  async function statusOf(tenantId: string, orderId: string): Promise<string | undefined> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ status: string }>(
        `select status from orders where id = $1`,
        [orderId],
      );
      return res.rows[0]?.status;
    });
  }

  async function archivedRows(tenantId: string, table: 'opening_hours' | 'closures') {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ n: string }>(
        `select count(*) as n from ${table} where archived_at is not null`,
      );
      return Number(res.rows[0]?.n);
    });
  }

  const read = (tenantId: string) =>
    withTenant(tenantId, (tx) => readOpeningHours(tx, MONDAY_NOON));
  const openAt = (tenantId: string, at: Date) =>
    withTenant(tenantId, (tx) => resolveOpeningState(tx, 'Europe/Berlin', at));

  describe('setOpeningDay', () => {
    it('lets the owner set a lunch break and a night window and logs the change', async () => {
      const f = await fixture('Woche');
      const result = await withTenant(f.tenantId, (tx) =>
        setOpeningDay(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            weekday: 6,
            windows: [
              { open: '17:00', close: '01:00' },
              { open: '11:30', close: '14:00' },
            ],
          },
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: true });
      const saturday = (await read(f.tenantId)).week.find((d) => d.weekday === 6);
      expect(saturday?.windows.map((w) => [w.open, w.close])).toEqual([
        ['11:30', '14:00'],
        ['17:00', '01:00'],
      ]);
      expect(await events(f.tenantId)).toEqual([
        {
          type: 'opening_hours.changed',
          actor: f.owner,
          payload: {
            weekday: 6,
            from: [],
            to: [
              { open: '11:30', close: '14:00' },
              { open: '17:00', close: '01:00' },
            ],
            confirmed_order_ids: [],
          },
        },
      ]);
      // Sonntag 00:30 gehoert zum Samstagsfenster.
      expect(await openAt(f.tenantId, new Date('2026-10-24T22:30:00.000Z'))).toEqual({
        open: true,
      });
    });

    it('changes nothing and logs nothing when the windows stay the same', async () => {
      const f = await fixture('Gleich');
      const result = await withTenant(f.tenantId, (tx) =>
        setOpeningDay(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            weekday: 3,
            windows: [
              { open: '17:00', close: '22:00' },
              { open: '11:30', close: '14:00' },
            ],
          },
          deps,
        ),
      );
      expect(result).toEqual({ ok: true, changed: false });
      expect(await events(f.tenantId)).toEqual([]);
    });

    it('refuses the annahme role (FA-18-T13)', async () => {
      const f = await fixture('Annahme Woche');
      const result = await withTenant(f.tenantId, (tx) =>
        setOpeningDay(tx, { role: 'annahme', actor: f.annahme, weekday: 1, windows: [] }, deps),
      );
      expect(result).toEqual({ ok: false, error: 'forbidden' });
      expect(await events(f.tenantId)).toEqual([]);
    });

    it('refuses a window around the day boundary and saves nothing (FA-18-T12)', async () => {
      const f = await fixture('Grenze');
      const result = await withTenant(f.tenantId, (tx) =>
        setOpeningDay(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            weekday: 6,
            windows: [{ open: '17:00', close: '05:00' }],
          },
          deps,
        ),
      );
      expect(result).toEqual({
        ok: false,
        error: 'invalid_windows',
        windows: [{ index: 0, problem: 'cutoff_inside' }],
      });
      expect((await read(f.tenantId)).week.find((d) => d.weekday === 6)?.windows).toEqual([]);
      expect(await events(f.tenantId)).toEqual([]);
    });

    it('names the preorders a change would close, saves only after confirmation, cancels nothing', async () => {
      const f = await fixture('Warnung Woche');
      const change = (confirmed?: string[]) =>
        withTenant(f.tenantId, (tx) =>
          setOpeningDay(
            tx,
            {
              role: 'owner',
              actor: f.owner,
              weekday: 3,
              windows: [{ open: '17:00', close: '22:00' }],
              ...(confirmed === undefined ? {} : { confirmed_order_ids: confirmed }),
            },
            deps,
          ),
        );

      const warned = await change();
      expect(warned).toEqual({
        ok: false,
        error: 'preorders_affected',
        orders: [
          {
            id: f.wednesday,
            order_number: expect.any(String),
            requested_time: WEDNESDAY_NOON.toISOString(),
            order_type: 'pickup',
            total_cents: 1250,
            contact_name: null,
          },
        ],
      });
      expect(await events(f.tenantId)).toEqual([]);

      expect(await change([f.wednesday])).toEqual({ ok: true, changed: true });
      expect(await statusOf(f.tenantId, f.wednesday)).toBe('received');
      const [event] = await events(f.tenantId);
      expect(event?.payload['confirmed_order_ids']).toEqual([f.wednesday]);
      // Die ersetzten Fenster bleiben als archivierte Zeilen, und keiner liest sie mehr.
      expect(await archivedRows(f.tenantId, 'opening_hours')).toBe(2);
      expect(await openAt(f.tenantId, WEDNESDAY_NOON)).toMatchObject({ open: false });
    });

    it('asks again when the confirmation does not cover every affected preorder', async () => {
      const f = await fixture('Unvollstaendig');
      const result = await withTenant(f.tenantId, (tx) =>
        setOpeningDay(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            weekday: 3,
            windows: [],
            confirmed_order_ids: [f.tuesday],
          },
          deps,
        ),
      );
      expect(result).toMatchObject({
        ok: false,
        error: 'preorders_affected',
        orders: [{ id: f.wednesday }],
      });
    });
  });

  describe('addClosure', () => {
    it('warns with the list, then enters the holiday after confirmation and closes the days', async () => {
      const f = await fixture('Urlaub');
      const holiday = (confirmed?: string[]) =>
        withTenant(f.tenantId, (tx) =>
          addClosure(
            tx,
            {
              role: 'owner',
              actor: f.owner,
              kind: 'urlaub',
              date_from: '2026-10-19',
              date_to: '2026-10-25',
              ...(confirmed === undefined ? {} : { confirmed_order_ids: confirmed }),
            },
            deps,
          ),
        );

      const warned = await holiday();
      expect(warned).toMatchObject({ ok: false, error: 'preorders_affected' });
      if (warned.ok || warned.error !== 'preorders_affected') throw new Error('no warning');
      expect(warned.orders.map((o) => [o.id, o.contact_name])).toEqual([
        [f.tuesday, NAME_A],
        [f.wednesday, null],
      ]);

      const saved = await holiday([f.tuesday, f.wednesday]);
      expect(saved).toEqual({ ok: true, closureId: expect.any(String) });
      expect(await statusOf(f.tenantId, f.tuesday)).toBe('received');
      expect(await openAt(f.tenantId, TUESDAY_EVENING)).toMatchObject({ open: false });
      const closures = (await read(f.tenantId)).closures;
      expect(closures).toEqual([
        {
          id: saved.ok ? saved.closureId : '',
          kind: 'urlaub',
          date_from: '2026-10-19',
          date_to: '2026-10-25',
          special_open: null,
          special_close: null,
          created_by_name: 'Sven (erfunden)',
        },
      ]);
      const logged = await events(f.tenantId);
      expect(logged).toHaveLength(1);
      expect(logged[0]).toMatchObject({
        type: 'closure.added',
        actor: f.owner,
        payload: {
          kind: 'urlaub',
          date_from: '2026-10-19',
          date_to: '2026-10-25',
          special_open: null,
          special_close: null,
          confirmed_order_ids: [f.tuesday, f.wednesday],
        },
      });
      expect(JSON.stringify(logged)).not.toContain('Marta');
    });

    it('lets the annahme enter a dated day and keeps who did it (FA-18-T14)', async () => {
      const f = await fixture('Annahme Tag');
      const result = await withTenant(f.tenantId, (tx) =>
        addClosure(
          tx,
          {
            role: 'annahme',
            actor: f.annahme,
            kind: 'feiertag',
            date_from: '2026-12-24',
            date_to: '2026-12-24',
          },
          deps,
        ),
      );
      expect(result).toMatchObject({ ok: true });
      expect((await read(f.tenantId)).closures[0]?.created_by_name).toBe('Jana (erfunden)');
      expect((await events(f.tenantId))[0]).toMatchObject({
        type: 'closure.added',
        actor: f.annahme,
      });
    });

    it('refuses other hours around the day boundary', async () => {
      const f = await fixture('Sonderzeit Grenze');
      const result = await withTenant(f.tenantId, (tx) =>
        addClosure(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            kind: 'sonderzeit',
            date_from: '2026-12-31',
            date_to: '2026-12-31',
            special_open: '20:00',
            special_close: '06:00',
          },
          deps,
        ),
      );
      expect(result).toEqual({
        ok: false,
        error: 'invalid_windows',
        windows: [{ index: 0, problem: 'cutoff_inside' }],
      });
    });

    it('refuses a closure in the past and one that overlaps an entered closure', async () => {
      const f = await fixture('Ueberschneidung');
      const add = (date_from: string, date_to: string) =>
        withTenant(f.tenantId, (tx) =>
          addClosure(
            tx,
            { role: 'owner', actor: f.owner, kind: 'ruhetag', date_from, date_to },
            deps,
          ),
        );
      expect(await add('2026-10-12', '2026-10-18')).toEqual({ ok: false, error: 'in_past' });
      const first = await add('2026-11-02', '2026-11-03');
      if (!first.ok) throw new Error('setup closure failed');
      expect(await add('2026-11-03', '2026-11-05')).toEqual({
        ok: false,
        error: 'closure_overlap',
        closure_id: first.closureId,
      });
    });
  });

  describe('removeClosure', () => {
    it('archives the closure, logs it, and the week rule applies again', async () => {
      const f = await fixture('Entfernen');
      const added = await withTenant(f.tenantId, (tx) =>
        addClosure(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            kind: 'feiertag',
            date_from: '2026-10-27',
            date_to: '2026-10-27',
          },
          deps,
        ),
      );
      if (!added.ok) throw new Error('setup closure failed');
      const remove = () =>
        withTenant(f.tenantId, (tx) =>
          removeClosure(tx, { role: 'owner', actor: f.owner, closure_id: added.closureId }, deps),
        );
      expect(await remove()).toEqual({ ok: true, changed: true });
      expect((await read(f.tenantId)).closures).toEqual([]);
      expect(await archivedRows(f.tenantId, 'closures')).toBe(1);
      expect(await openAt(f.tenantId, new Date('2026-10-27T17:00:00.000Z'))).toEqual({
        open: true,
      });
      expect((await events(f.tenantId)).map((e) => e.type)).toEqual([
        'closure.added',
        'closure.removed',
      ]);
      expect(await remove()).toEqual({ ok: false, error: 'not_found' });
    });

    it('warns when removing other hours closes a preorder that relied on them', async () => {
      const f = await fixture('Sonderzeit weg');
      const added = await withTenant(f.tenantId, (tx) =>
        addClosure(
          tx,
          {
            role: 'owner',
            actor: f.owner,
            kind: 'sonderzeit',
            date_from: '2026-10-20',
            date_to: '2026-10-20',
            special_open: '11:00',
            special_close: '22:00',
          },
          deps,
        ),
      );
      if (!added.ok) throw new Error('setup closure failed');
      // Dienstag 12:00 ist nur dank der Sonderzeit offen; 18:30 liegt auch in der Wochenregel.
      const lunch = await f.preorder('2026-10-20', '12:00', null);
      const remove = (confirmed?: string[]) =>
        withTenant(f.tenantId, (tx) =>
          removeClosure(
            tx,
            {
              role: 'owner',
              actor: f.owner,
              closure_id: added.closureId,
              ...(confirmed === undefined ? {} : { confirmed_order_ids: confirmed }),
            },
            deps,
          ),
        );
      const warned = await remove();
      expect(warned).toMatchObject({ ok: false, error: 'preorders_affected' });
      if (warned.ok || warned.error !== 'preorders_affected') throw new Error('no warning');
      expect(warned.orders.map((o) => o.id)).toEqual([lunch]);
      expect(await remove([lunch])).toEqual({ ok: true, changed: true });
      expect(await statusOf(f.tenantId, lunch)).toBe('received');
    });
  });

  describe('two tenants', () => {
    it('never touches or names the other restaurant', async () => {
      const a = await fixture('Zwei A');
      const b = await fixture('Zwei B');
      const bClosure = await withTenant(b.tenantId, (tx) =>
        addClosure(
          tx,
          {
            role: 'owner',
            actor: b.owner,
            kind: 'urlaub',
            date_from: '2026-11-09',
            date_to: '2026-11-15',
          },
          deps,
        ),
      );
      if (!bClosure.ok) throw new Error('setup closure failed');

      const foreign = await withTenant(a.tenantId, (tx) =>
        removeClosure(tx, { role: 'owner', actor: a.owner, closure_id: bClosure.closureId }, deps),
      );
      expect(foreign).toEqual({ ok: false, error: 'not_found' });
      expect((await read(b.tenantId)).closures.map((c) => c.id)).toEqual([bClosure.closureId]);

      const warned = await withTenant(a.tenantId, (tx) =>
        setOpeningDay(tx, { role: 'owner', actor: a.owner, weekday: 2, windows: [] }, deps),
      );
      expect(warned).toMatchObject({ ok: false, error: 'preorders_affected' });
      if (warned.ok || warned.error !== 'preorders_affected') throw new Error('no warning');
      expect(warned.orders.map((o) => o.id)).toEqual([a.tuesday]);

      expect(
        await withTenant(a.tenantId, (tx) =>
          setOpeningDay(
            tx,
            {
              role: 'owner',
              actor: a.owner,
              weekday: 2,
              windows: [],
              confirmed_order_ids: [a.tuesday],
            },
            deps,
          ),
        ),
      ).toEqual({ ok: true, changed: true });
      expect((await read(b.tenantId)).week.find((d) => d.weekday === 2)?.windows).toHaveLength(1);
      expect(await events(b.tenantId)).toHaveLength(1);
    });
  });
});
