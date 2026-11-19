// Pool > 1 erzwingen, BEVOR das erste withTenant den (lazy) Pool erzeugt — so laufen die gehaltene Transaktion des
// Tests und die Anfrage der Route wirklich nebenlaeufig auf getrennten Verbindungen.
process.env['FLOVU_PG_POOL_MAX'] = '4';

import { addOfferHoliday } from '@fluvo/core';
import { sql, withTenant, type Tx } from '@fluvo/db';
import { closeQuietly, connectMigrator, runAsTenant, type DbClient } from '@fluvo/db/testing';
import {
  AddOfferHolidayResponseSchema,
  CreateOfferResponseSchema,
  OfferCommandResponseSchema,
  OwnerOffersResponseSchema,
} from '@fluvo/schemas';
import type { LightMyRequestResponse } from 'fastify';
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../src/app.js';
import { pizzaDayBody, seedOfferFixture, type OfferFixture } from './helpers/offer-fixture.js';
import { movableClock } from './helpers/clock.js';
import { SLOW_MACHINE_TIMEOUT_MS } from './helpers/throttle.js';

// Feiertage der Angebote ueber die Routen (ADR 0065, Variante B): eintragen und entfernen, nur der Inhaber, und zwar vor
// jeder Pruefung des Bodys. Tenant, Akteur und Rolle stammen aus der Sitzung; ein Fremdfeld ist 400. Eine ungueltige,
// fremde oder unbekannte ID sieht aus wie „gibt es nicht“ und aendert nichts. Fachliche Ablehnungen sind 409 mit Code.
// Die Bezeichnung steht nie im Protokoll des Servers. Die Uhr ist fest. Erfundene Testdaten.

type App = ReturnType<typeof buildApp>;

const GENEROUS = {
  limit: 1000,
  tenantLimit: 1000,
  windowMs: 60_000,
  maxKeys: 100,
  globalLimit: 1000,
};

// Feste Uhr: Mittwoch 2026-11-18 12:00 in Berlin. Die Daten liegen danach, innerhalb der zwei Jahre, die ein Feiertag
// hoechstens voraus eingetragen werden darf; `TOO_FAR` einen Tag dahinter.
const NOW = new Date('2026-11-18T11:00:00.000Z');
const clock = movableClock(NOW);
const DAY_10 = '2026-12-10';
const DAY_11 = '2026-12-11';
const DAY_12 = '2026-12-12';
const DAY_13 = '2026-12-13';
const DAY_14 = '2026-12-14';
const DAY_15 = '2026-12-15';
const DAY_16 = '2026-12-16';
const DAY_17 = '2026-12-17';
const DAY_18 = '2026-12-18';
const DAY_19 = '2026-12-19';
const DAY_20 = '2026-12-20';
const DAY_21 = '2026-12-21';
const DAY_22 = '2026-12-22';
const DAY_23 = '2026-12-23';
const TOO_FAR = '2028-11-19';

const SECRET_LABEL = 'Geheimfeiertag Omega (erfunden)';
const LOCK_WAIT_LIMIT_MS = 10_000;

function collectingLog(lines: string[]) {
  return {
    level: 'info',
    stream: {
      write(line: string): void {
        lines.push(line);
      },
    },
  };
}

function post(app: App, url: string, cookie: string | undefined, payload: object) {
  return app.inject({
    method: 'POST',
    url,
    ...(cookie === undefined ? {} : { headers: { cookie } }),
    payload,
  });
}

const body = (holiday_date: string, change: Record<string, unknown> = {}) => ({
  holiday_date,
  label: SECRET_LABEL,
  idempotency_key: `holiday-${randomUUID()}`,
  ...change,
});

describe('owner offer holiday routes', () => {
  let migrator: DbClient;
  let app: App;
  let a: OfferFixture;
  let b: OfferFixture;
  const logLines: string[] = [];

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedOfferFixture(migrator, 'Feiertagsrouten A', NOW);
    b = await seedOfferFixture(migrator, 'Feiertagsrouten B', NOW);
    app = buildApp({
      deps: clock.deps,
      ownerMenuThrottle: GENEROUS,
      log: collectingLog(logLines),
    });
  });

  afterAll(async () => {
    await app.close();
    await closeQuietly(migrator);
  });

  async function added(f: OfferFixture, date: string): Promise<string> {
    const res = await post(app, '/api/offer-holidays', f.owner.cookie, body(date));
    expect(res.statusCode, res.body).toBe(201);
    return AddOfferHolidayResponseSchema.parse(res.json()).holidayId;
  }

  async function read(f: OfferFixture) {
    const res = await app.inject({
      method: 'GET',
      url: '/api/offers',
      headers: { cookie: f.owner.cookie },
    });
    expect(res.statusCode).toBe(200);
    return OwnerOffersResponseSchema.parse(res.json());
  }

  async function footprint(f: OfferFixture) {
    return runAsTenant(migrator, f.tenantId, async () => {
      const res = await migrator.query<{ holidays: string; events: number }>(
        `select (select coalesce(json_agg(h order by h.id)::text, '[]') from offer_holidays h) as holidays,
                (select count(*)::int from order_events) as events`,
      );
      return res.rows[0];
    });
  }

  describe('POST /offer-holidays', () => {
    it('adds a holiday: 201, listed as coming, the event carries the actor and no label', async () => {
      const holidayId = await added(a, DAY_10);
      expect((await read(a)).upcoming_holidays).toContainEqual({
        id: holidayId,
        holiday_date: DAY_10,
        label: SECRET_LABEL,
      });
      const events = await runAsTenant(migrator, a.tenantId, async () => {
        const res = await migrator.query<{ type: string; actor: string; payload: unknown }>(
          `select type, actor, payload from order_events where payload->>'holiday_id' = $1`,
          [holidayId],
        );
        return res.rows;
      });
      expect(events).toEqual([
        {
          type: 'offer_holiday.added',
          actor: a.owner.actor,
          payload: { holiday_id: holidayId, holiday_date: DAY_10 },
        },
      ]);
      expect(logLines.join('\n')).not.toContain('Geheimfeiertag');
    });

    it('adds one holiday for the same key twice', async () => {
      const once = body(DAY_11);
      const first = await post(app, '/api/offer-holidays', a.owner.cookie, once);
      const second = await post(app, '/api/offer-holidays', a.owner.cookie, once);
      expect(first.statusCode).toBe(201);
      expect(second.statusCode).toBe(201);
      expect(second.json()).toEqual(first.json());
      const reused = await post(app, '/api/offer-holidays', a.owner.cookie, {
        ...once,
        holiday_date: DAY_12,
      });
      expect(reused.statusCode).toBe(409);
      expect(reused.json()).toEqual({ ok: false, error: 'idempotency_key_reused' });
    });

    it.each<[string, string, string]>([
      ['holiday_exists', DAY_13, 'holiday_exists'],
      ['date_in_past', '2020-01-01', 'date_in_past'],
      ['date_too_far', TOO_FAR, 'date_too_far'],
    ])('answers 409 %s and writes nothing', async (_case, date, error) => {
      if (error === 'holiday_exists') await added(a, date);
      const before = await footprint(a);
      const res = await post(app, '/api/offer-holidays', a.owner.cookie, body(date));
      expect(res.statusCode).toBe(409);
      expect(res.json()).toEqual({ ok: false, error });
      expect(await footprint(a)).toEqual(before);
    });

    it('answers 400 for role, actor, tenant, a missing key or a wrong date and writes nothing', async () => {
      const before = await footprint(a);
      for (const change of [
        { role: 'owner' },
        { actor: a.owner.actor },
        { tenant_id: b.tenantId },
        { holiday_date: '25.12.2031' },
        { label: 'x'.repeat(61) },
      ]) {
        const res = await post(app, '/api/offer-holidays', a.owner.cookie, body(DAY_14, change));
        expect(res.statusCode).toBe(400);
      }
      const withoutKey: Record<string, unknown> = body(DAY_15);
      Reflect.deleteProperty(withoutKey, 'idempotency_key');
      expect((await post(app, '/api/offer-holidays', a.owner.cookie, withoutKey)).statusCode).toBe(
        400,
      );
      expect(await footprint(a)).toEqual(before);
    });

    it('answers 403 for the annahme role before looking at the body and 401 without a session', async () => {
      expect(
        (await post(app, '/api/offer-holidays', a.desk.cookie, { kaputt: true })).statusCode,
      ).toBe(403);
      expect((await post(app, '/api/offer-holidays', undefined, body(DAY_16))).statusCode).toBe(
        401,
      );
    });
  });

  describe('offers without any day', () => {
    it('answers 409 no_days for creating and for changing an offer to no day', async () => {
      const created = await post(
        app,
        '/api/offers',
        a.owner.cookie,
        pizzaDayBody(a, { weekdays: [] }),
      );
      expect(created.statusCode).toBe(409);
      expect(created.json()).toEqual({ ok: false, error: 'no_days' });
      const ok = await post(app, '/api/offers', a.owner.cookie, pizzaDayBody(a));
      expect(ok.statusCode).toBe(201);
      const offerId = CreateOfferResponseSchema.parse(ok.json()).offerId;
      const changed = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        weekdays: [],
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(changed.statusCode).toBe(409);
      expect(changed.json()).toEqual({ ok: false, error: 'no_days' });
      const holidaysOnly = await post(app, `/api/offers/${offerId}`, a.owner.cookie, {
        weekdays: [],
        holidays: true,
        idempotency_key: `offer-update-${randomUUID()}`,
      });
      expect(holidaysOnly.json()).toEqual({ ok: true, changed: true });
    });
  });

  describe('POST /offer-holidays/:id/archive', () => {
    it('removes once and answers the second time without change', async () => {
      const holidayId = await added(a, DAY_17);
      const first = await post(app, `/api/offer-holidays/${holidayId}/archive`, a.owner.cookie, {});
      expect(first.statusCode).toBe(200);
      expect(OfferCommandResponseSchema.parse(first.json())).toEqual({ ok: true, changed: true });
      const again = await post(app, `/api/offer-holidays/${holidayId}/archive`, a.owner.cookie, {});
      expect(again.json()).toEqual({ ok: true, changed: false });
      expect((await read(a)).upcoming_holidays.map((h) => h.id)).not.toContain(holidayId);
    });

    it('answers 404 without a trace for a holiday of another restaurant, an unknown and an invalid id', async () => {
      const holidayA = await added(a, DAY_18);
      const beforeA = await footprint(a);
      const beforeB = await footprint(b);
      for (const id of [holidayA, randomUUID(), 'Weihnachten']) {
        const res = await post(app, `/api/offer-holidays/${id}/archive`, b.owner.cookie, {});
        expect(res.statusCode).toBe(404);
        expect(res.json()).toEqual({ error: 'not_found' });
      }
      expect(await footprint(a)).toEqual(beforeA);
      expect(await footprint(b)).toEqual(beforeB);
      expect((await read(b)).upcoming_holidays).toEqual([]);
    });

    it('answers 400 for a body and 403 for the annahme role', async () => {
      const holidayId = await added(a, DAY_19);
      expect(
        (await post(app, `/api/offer-holidays/${holidayId}/archive`, a.owner.cookie, { x: 1 }))
          .statusCode,
      ).toBe(400);
      expect(
        (await post(app, `/api/offer-holidays/${holidayId}/archive`, a.desk.cookie, {})).statusCode,
      ).toBe(403);
    });
  });

  describe('the same key in two requests at once', () => {
    async function pidOf(tx: Tx): Promise<number> {
      const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
      return Number(res.rows[0]?.pid ?? 0);
    }

    async function untilBlockedBy(holder: number): Promise<void> {
      const deadline = Date.now() + LOCK_WAIT_LIMIT_MS;
      while (Date.now() < deadline) {
        const res = await migrator.query<{ n: string }>(
          `select count(*)::text as n from pg_stat_activity where $1 = any(pg_blocking_pids(pid))`,
          [holder],
        );
        if (Number(res.rows[0]?.n ?? '0') > 0) return;
        await new Promise((resolve) => setImmediate(resolve));
      }
      throw new Error(`test: no request waits on connection ${holder}`);
    }

    it('for another date: the later request is 409 request_in_progress and leaves no entry', async () => {
      const key = `holiday-${randomUUID()}`;
      let holder = 0;
      let release: () => void = () => undefined;
      const released = new Promise<void>((resolve) => {
        release = resolve;
      });
      let holding: () => void = () => undefined;
      const held = new Promise<void>((resolve) => {
        holding = resolve;
      });
      const first = withTenant(a.tenantId, async (tx) => {
        holder = await pidOf(tx);
        const result = await addOfferHoliday(
          tx,
          { role: 'owner', actor: a.owner.actor, holiday_date: DAY_20, idempotency_key: key },
          clock.deps,
        );
        holding();
        await released;
        return result;
      });
      await held;
      const second: Promise<LightMyRequestResponse> = post(
        app,
        '/api/offer-holidays',
        a.owner.cookie,
        body(DAY_21, { idempotency_key: key }),
      );
      try {
        await untilBlockedBy(holder);
      } finally {
        release();
      }
      expect(await first).toMatchObject({ ok: true });
      const response = await second;
      expect(response.statusCode).toBe(409);
      expect(response.json()).toEqual({ ok: false, error: 'request_in_progress' });
      expect((await read(a)).upcoming_holidays.map((h) => h.holiday_date)).not.toContain(DAY_21);
    });
  });

  describe('throttle', () => {
    it(
      'brakes a device that keeps adding, with Retry-After',
      async () => {
        const braked = buildApp({
          deps: clock.deps,
          ownerMenuThrottle: {
            limit: 1,
            tenantLimit: 100,
            windowMs: 60_000,
            maxKeys: 100,
            globalLimit: 100,
          },
        });
        try {
          expect(
            (await post(braked, '/api/offer-holidays', b.owner.cookie, body(DAY_22))).statusCode,
          ).toBe(201);
          const limited = await post(braked, '/api/offer-holidays', b.owner.cookie, body(DAY_23));
          expect(limited.statusCode).toBe(429);
          expect(limited.headers['retry-after']).toBeDefined();
        } finally {
          await braked.close();
        }
      },
      SLOW_MACHINE_TIMEOUT_MS,
    );
  });
});
