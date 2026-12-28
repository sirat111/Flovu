import { checkRequestedTime } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedClosure,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import type { RequestedTimeCheck } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { TUESDAY_NOON_BERLIN } from './helpers/clock.js';

// Tag und Uhrzeit, wie der Gast sie sagt, gegen die Oeffnungszeiten des Restaurants (FA-01 3b): Was fehlt, was vorbei
// ist, Ruhetag, Urlaub und eine Uhrzeit ausserhalb der Oeffnung sind Rueckfragen; „spaeter“ geht an einen Menschen. Zwei
// Restaurants mit verschiedenen Zeiten. Als Laufzeitrolle gegen echtes PostgreSQL, Uhr hereingereicht, alles erfunden.

const TUESDAY = 2;
const WEDNESDAY = 3;
const FRIDAY = 5;
const SATURDAY = 6;

describe('checkRequestedTime', () => {
  let migrator: DbClient;
  let a: string;
  let b: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = (await seedTenant(migrator, { name: 'Wunschzeit A (erfunden)' })).id;
    b = (await seedTenant(migrator, { name: 'Wunschzeit B (erfunden)' })).id;
    for (const [openTime, closeTime] of [
      ['11:00', '14:00'],
      ['17:00', '22:00'],
    ] as const) {
      await seedOpeningHours(migrator, a, { weekday: TUESDAY, openTime, closeTime });
    }
    // Freitag bis nach Mitternacht.
    await seedOpeningHours(migrator, a, { weekday: FRIDAY, openTime: '17:00', closeTime: '01:00' });
    await seedOpeningHours(migrator, a, {
      weekday: SATURDAY,
      openTime: '17:00',
      closeTime: '22:00',
    });
    await seedClosure(migrator, a, {
      kind: 'urlaub',
      dateFrom: '2026-10-10',
      dateTo: '2026-10-10',
    });
    await seedOpeningHours(migrator, b, {
      weekday: WEDNESDAY,
      openTime: '18:00',
      closeTime: '20:00',
    });
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  function check(
    said: Parameters<typeof checkRequestedTime>[1],
    { tenant = a, now = TUESDAY_NOON_BERLIN } = {},
  ): Promise<RequestedTimeCheck | undefined> {
    return withTenant(tenant, (tx) => checkRequestedTime(tx, said, { now }));
  }

  it('turns the day and the time of the guest into a date of the restaurant', async () => {
    expect(await check({ day: 'freitag', time: '19 Uhr' })).toEqual({
      outcome: 'ok',
      next_step: 'proceed',
      requested_time: { date: '2026-10-09', time: '19:00' },
    });
    expect(await check({ day: 'today', time: '17:00' })).toMatchObject({
      outcome: 'ok',
      requested_time: { date: '2026-10-06', time: '17:00' },
    });
  });

  it('accepts a time after midnight carried by the window of the evening before', async () => {
    expect(
      await check(
        { day: 'today', time: '00:30' },
        { now: new Date('2026-10-09T23:00:00.000+02:00') },
      ),
    ).toMatchObject({ outcome: 'ok', requested_time: { date: '2026-10-10', time: '00:30' } });
  });

  it('knows no requested time when neither day nor time was said', async () => {
    expect(await check({})).toBeUndefined();
    expect(await check({ day: 'none' })).toBeUndefined();
  });

  it('asks for the day when only a time was said, and never picks one', async () => {
    const asked = { outcome: 'day_missing', next_step: 'ask_time' };
    expect(await check({ time: '19:00' })).toEqual(asked);
    expect(await check({ day: 'none', time: '19:00' })).toEqual(asked);
  });

  it('asks for the time when it is missing or unreadable', async () => {
    const asked = { outcome: 'time_missing', next_step: 'ask_time' };
    expect(await check({ day: 'freitag' })).toEqual(asked);
    expect(await check({ day: 'freitag', time: 'abends' })).toEqual(asked);
  });

  it('says that a time of today has passed', async () => {
    expect(await check({ day: 'today', time: '11:30' })).toEqual({
      outcome: 'time_past',
      next_step: 'ask_time',
    });
  });

  it('names a rest day and a holiday apart, already before the time is known', async () => {
    const restDay = {
      outcome: 'rest_day',
      next_step: 'ask_time',
      date: '2026-10-12',
      reason: 'ruhetag',
    };
    expect(await check({ day: 'montag', time: '19:00' })).toEqual(restDay);
    expect(await check({ day: 'montag' })).toEqual(restDay);
    expect(await check({ day: 'samstag', time: '19:00' })).toEqual({
      outcome: 'rest_day',
      next_step: 'ask_time',
      date: '2026-10-10',
      reason: 'urlaub',
    });
  });

  it('names the opening hours of the day when the time lies outside of them', async () => {
    expect(await check({ day: 'today', time: '15:00' })).toEqual({
      outcome: 'closed_at_time',
      next_step: 'ask_time',
      date: '2026-10-06',
      hours: [
        { open: '11:00', close: '14:00' },
        { open: '17:00', close: '22:00' },
      ],
    });
  });

  it('hands over what lies further ahead than a week', async () => {
    const tooFar = { outcome: 'preorder_too_far', next_step: 'hand_to_human' };
    expect(await check({ day: 'later' })).toEqual(tooFar);
    expect(await check({ day: 'later', time: '19:00' })).toEqual(tooFar);
  });

  it('goes by the hours of the own restaurant only', async () => {
    const wednesday = { day: 'mittwoch', time: '19:00' } as const;
    expect(await check(wednesday, { tenant: b })).toMatchObject({ outcome: 'ok' });
    expect(await check(wednesday)).toMatchObject({ outcome: 'rest_day', reason: 'ruhetag' });
    // Der Urlaub von A gilt nicht fuer B; dort ist der Samstag schlicht Ruhetag.
    expect(await check({ day: 'samstag', time: '19:00' }, { tenant: b })).toMatchObject({
      outcome: 'rest_day',
      reason: 'ruhetag',
    });
  });
});
