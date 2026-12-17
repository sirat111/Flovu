import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedClosure,
  seedOpeningHours,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { readAiIntakeState } from '@fluvo/module-voice';
import { AiIntakeStateSchema } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiIntakeRows, seedAiIntake } from './helpers/ai-intake.js';

// Ob die KI eines Restaurants jetzt annimmt (FA-13, Q15), gelesen als `fluvo_app` unter dessen Tenant: nur
// eingeschaltet und innerhalb der Oeffnungszeit. Ohne Zeile ist sie aus. Die Uhr wird hereingereicht, die Zeitzone
// kommt aus dem Restaurant; Mittagspause, Fenster ueber Mitternacht, Zeitumstellung und Schliesstag entscheidet
// dieselbe Regel wie die Oeffnungspruefung des Kerns. Lesen schreibt nichts. Erfundene Restaurants.

const SATURDAY = 6;
const TUESDAY = 2;

// Dienstag, 2026-12-15, Winterzeit (UTC+1).
const TUE_NOON = new Date('2026-12-15T11:00:00.000Z');
const TUE_1500 = new Date('2026-12-15T14:00:00.000Z');
const TUE_2230 = new Date('2026-12-15T21:30:00.000Z');
const TUE_2330 = new Date('2026-12-15T22:30:00.000Z');
const WED_0159 = new Date('2026-12-16T00:59:00.000Z');
const WED_0200 = new Date('2026-12-16T01:00:00.000Z');

let migrator: DbClient;

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

async function restaurant(
  label: string,
  windows: ReadonlyArray<{ weekday: number; openTime: string; closeTime: string }>,
): Promise<string> {
  const tenant = await seedTenant(migrator, {
    name: `Test-Pizzeria ${label} (erfunden)`,
    timezone: 'Europe/Berlin',
  });
  for (const window of windows) await seedOpeningHours(migrator, tenant.id, window);
  return tenant.id;
}

// Mittagspause: 11:30–14:00 und 17:00–22:00, nur dienstags.
function withLunchBreak(label: string): Promise<string> {
  return restaurant(label, [
    { weekday: TUESDAY, openTime: '11:30', closeTime: '14:00' },
    { weekday: TUESDAY, openTime: '17:00', closeTime: '22:00' },
  ]);
}

async function stateOf(tenantId: string, now: Date) {
  const state = await withTenant(tenantId, (tx) => readAiIntakeState(tx, now));
  // Die Form ist die eine Definition aus dem Schema.
  expect(AiIntakeStateSchema.safeParse(state).success).toBe(true);
  return state;
}

describe('readAiIntakeState: the switch', () => {
  it('is switched off without a stored setting and writes no row by reading', async () => {
    const t = await withLunchBreak('KI ohne Einstellung');
    expect(await stateOf(t, TUE_NOON)).toEqual({
      decision: 'switched_off',
      switched_on: false,
      opening: { outcome: 'open', next_step: 'proceed', open_until: '14:00' },
    });
    expect(await aiIntakeRows(migrator, t)).toEqual([]);
  });

  it('is switched off when the stored setting is off', async () => {
    const t = await withLunchBreak('KI aus');
    await seedAiIntake(migrator, t, false);
    expect(await stateOf(t, TUE_NOON)).toMatchObject({
      decision: 'switched_off',
      switched_on: false,
    });
  });

  it('is active when switched on inside the opening hours', async () => {
    const t = await withLunchBreak('KI an offen');
    await seedAiIntake(migrator, t, true);
    expect(await stateOf(t, TUE_NOON)).toEqual({
      decision: 'active',
      switched_on: true,
      opening: { outcome: 'open', next_step: 'proceed', open_until: '14:00' },
    });
  });

  it('says switched off, not closed, when switched off outside the opening hours', async () => {
    const t = await withLunchBreak('KI aus und zu');
    await seedAiIntake(migrator, t, false);
    expect(await stateOf(t, TUE_1500)).toEqual({
      decision: 'switched_off',
      switched_on: false,
      opening: {
        outcome: 'closed',
        next_step: 'inform_closed',
        reopens_at: '2026-12-15T16:00:00.000Z',
        timezone: 'Europe/Berlin',
      },
    });
  });
});

describe('readAiIntakeState: the opening hours', () => {
  it('is closed in the lunch break and names 17:00 as the reopening', async () => {
    const t = await withLunchBreak('Mittagspause');
    await seedAiIntake(migrator, t, true);
    expect(await stateOf(t, TUE_1500)).toEqual({
      decision: 'closed',
      switched_on: true,
      opening: {
        outcome: 'closed',
        next_step: 'inform_closed',
        // 17:00 in Berlin im Winter.
        reopens_at: '2026-12-15T16:00:00.000Z',
        timezone: 'Europe/Berlin',
      },
    });
  });

  it('is active again in the evening window and closed after closing time', async () => {
    const t = await withLunchBreak('Abend');
    await seedAiIntake(migrator, t, true);
    expect(await stateOf(t, new Date('2026-12-15T16:00:00.000Z'))).toMatchObject({
      decision: 'active',
      opening: { outcome: 'open', open_until: '22:00' },
    });
    expect(await stateOf(t, TUE_2230)).toMatchObject({
      decision: 'closed',
      opening: { outcome: 'closed', reopens_at: '2026-12-22T10:30:00.000Z' },
    });
  });

  it('is closed without maintained hours, with no next opening', async () => {
    const t = await restaurant('Ohne Zeiten', []);
    await seedAiIntake(migrator, t, true);
    expect(await stateOf(t, TUE_NOON)).toEqual({
      decision: 'closed',
      switched_on: true,
      opening: {
        outcome: 'closed',
        next_step: 'inform_closed',
        reopens_at: null,
        timezone: 'Europe/Berlin',
      },
    });
  });

  it('follows a window over midnight: active at 01:59, closed at 02:00', async () => {
    const t = await restaurant('Nachtfenster', [
      { weekday: TUESDAY, openTime: '18:00', closeTime: '02:00' },
    ]);
    await seedAiIntake(migrator, t, true);
    expect(await stateOf(t, TUE_2330)).toMatchObject({ decision: 'active' });
    expect(await stateOf(t, WED_0159)).toMatchObject({
      decision: 'active',
      opening: { outcome: 'open', open_until: '02:00' },
    });
    expect(await stateOf(t, WED_0200)).toMatchObject({
      decision: 'closed',
      opening: { outcome: 'closed', reopens_at: '2026-12-22T17:00:00.000Z' },
    });
  });

  it('follows a window over midnight in the night the clocks go forward', async () => {
    // Samstag 2026-03-28, 18:00–02:00; in der Nacht springt 02:00 MEZ auf 03:00 MESZ.
    const t = await restaurant('Sommerzeit', [
      { weekday: SATURDAY, openTime: '18:00', closeTime: '02:00' },
    ]);
    await seedAiIntake(migrator, t, true);
    // 01:59 MEZ.
    expect(await stateOf(t, new Date('2026-03-29T00:59:00.000Z'))).toMatchObject({
      decision: 'active',
    });
    // Eine Minute spaeter ist es 03:00 MESZ.
    expect(await stateOf(t, new Date('2026-03-29T01:00:00.000Z'))).toEqual({
      decision: 'closed',
      switched_on: true,
      opening: {
        outcome: 'closed',
        next_step: 'inform_closed',
        // Naechster Samstag 18:00, schon in der Sommerzeit (UTC+2).
        reopens_at: '2026-04-04T16:00:00.000Z',
        timezone: 'Europe/Berlin',
      },
    });
  });

  it('follows a window over midnight in the night the clocks go back', async () => {
    // Samstag 2026-10-24, 18:00–01:00; um 01:00 gilt noch die Sommerzeit (UTC+2).
    const t = await restaurant('Winterzeit', [
      { weekday: SATURDAY, openTime: '18:00', closeTime: '01:00' },
    ]);
    await seedAiIntake(migrator, t, true);
    // 00:59 MESZ.
    expect(await stateOf(t, new Date('2026-10-24T22:59:00.000Z'))).toMatchObject({
      decision: 'active',
    });
    // 01:00 MESZ.
    expect(await stateOf(t, new Date('2026-10-24T23:00:00.000Z'))).toMatchObject({
      decision: 'closed',
      // Naechster Samstag 18:00, schon in der Winterzeit (UTC+1).
      opening: { outcome: 'closed', reopens_at: '2026-10-31T17:00:00.000Z' },
    });
  });

  it('is closed on a closing day even inside the regular hours', async () => {
    const t = await withLunchBreak('Schliesstag');
    await seedAiIntake(migrator, t, true);
    await seedClosure(migrator, t, {
      kind: 'feiertag',
      dateFrom: '2026-12-15',
      dateTo: '2026-12-15',
    });
    expect(await stateOf(t, TUE_NOON)).toEqual({
      decision: 'closed',
      switched_on: true,
      opening: {
        outcome: 'closed',
        next_step: 'inform_closed',
        // Der naechste Dienstag 11:30.
        reopens_at: '2026-12-22T10:30:00.000Z',
        timezone: 'Europe/Berlin',
      },
    });
  });

  it('reads the hours in the time zone of the restaurant, not of the caller', async () => {
    // 03:00 UTC am Dienstag: 04:00 in Berlin (zu), 12:00 in Tokio (offen).
    const tokyo = await seedTenant(migrator, {
      name: 'Test-Pizzeria Zeitzone Tokio (erfunden)',
      timezone: 'Asia/Tokyo',
    });
    await seedOpeningHours(migrator, tokyo.id, {
      weekday: TUESDAY,
      openTime: '11:30',
      closeTime: '14:00',
    });
    await seedAiIntake(migrator, tokyo.id, true);
    const berlin = await withLunchBreak('Zeitzone Berlin');
    await seedAiIntake(migrator, berlin, true);
    const at = new Date('2026-12-15T03:00:00.000Z');
    expect(await stateOf(tokyo.id, at)).toMatchObject({ decision: 'active' });
    expect(await stateOf(berlin, at)).toMatchObject({ decision: 'closed' });
  });
});

describe('readAiIntakeState: two restaurants', () => {
  it('reads only the switch of its own restaurant', async () => {
    const a = await withLunchBreak('Zwei A');
    const b = await withLunchBreak('Zwei B');
    await seedAiIntake(migrator, a, true);
    expect(await stateOf(a, TUE_NOON)).toMatchObject({ decision: 'active', switched_on: true });
    expect(await stateOf(b, TUE_NOON)).toMatchObject({
      decision: 'switched_off',
      switched_on: false,
    });

    await seedAiIntake(migrator, b, true);
    await seedAiIntake(migrator, a, false);
    expect(await stateOf(a, TUE_NOON)).toMatchObject({ decision: 'switched_off' });
    expect(await stateOf(b, TUE_NOON)).toMatchObject({ decision: 'active' });
  });
});
