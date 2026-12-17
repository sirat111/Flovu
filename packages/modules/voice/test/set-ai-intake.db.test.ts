import { readOwnerLog } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedAlwaysOpen,
  seedTenant,
  seedUser,
  type DbClient,
} from '@fluvo/db/testing';
import { readAiIntakeState, setAiIntake } from '@fluvo/module-voice';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { aiIntakeEvents, aiIntakeRows } from './helpers/ai-intake.js';

// KI-Annahme ein- und ausschalten (FA-13): Inhaber und Annahme duerfen es. Jede echte Aenderung steht als genau ein
// `voice_intake.switched` mit altem und neuem Wert im Ereignisprotokoll, ohne Bestellbezug und ohne Personendaten,
// und im Protokoll des Inhabers unter „KI und Stopp". Gleicher Wert schreibt nichts. Geschrieben als `fluvo_app` ueber
// `withTenant`; Zwei-Tenant: Der Schalter von A wirkt nie auf B. Erfundene Restaurants und Personen.

const NOON_BERLIN = new Date('2026-12-15T11:00:00.000Z');
const DISPLAY_NAME = 'Henrike Probe (erfunden)';

type Input = Parameters<typeof setAiIntake>[1];

let migrator: DbClient;

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

interface Restaurant {
  readonly tenantId: string;
  readonly owner: string;
  readonly annahme: string;
}

async function restaurant(label: string): Promise<Restaurant> {
  const tenant = await seedTenant(migrator, { name: `Test-Pizzeria ${label} (erfunden)` });
  await seedAlwaysOpen(migrator, tenant.id);
  const ownerId = await seedUser(migrator, tenant.id, {
    role: 'owner',
    pinHash: null,
    displayName: DISPLAY_NAME,
  });
  const annahmeId = await seedUser(migrator, tenant.id, { role: 'annahme', pinHash: null });
  return { tenantId: tenant.id, owner: `user:${ownerId}`, annahme: `user:${annahmeId}` };
}

function set(tenantId: string, input: Record<string, unknown>) {
  // Bewusst auch ungueltige Formen: der Befehl prueft selbst.
  return withTenant(tenantId, (tx) => setAiIntake(tx, input as unknown as Input));
}

async function switchedOn(tenantId: string): Promise<boolean> {
  const state = await withTenant(tenantId, (tx) => readAiIntakeState(tx, NOON_BERLIN));
  return state.switched_on;
}

describe('setAiIntake', () => {
  it('lets the owner switch the AI on and records exactly one event from off to on', async () => {
    const r = await restaurant('Schalter Inhaber');
    expect(await set(r.tenantId, { enabled: true, role: 'owner', actor: r.owner })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await switchedOn(r.tenantId)).toBe(true);
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([
      { actor: r.owner, order_id: null, payload: { from: false, to: true } },
    ]);
  });

  it('lets the annahme switch on and off, one event per change in order', async () => {
    const r = await restaurant('Schalter Annahme');
    const annahme = { role: 'annahme', actor: r.annahme };
    expect(await set(r.tenantId, { enabled: true, ...annahme })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await set(r.tenantId, { enabled: false, ...annahme })).toEqual({
      ok: true,
      changed: true,
    });
    expect(await switchedOn(r.tenantId)).toBe(false);
    expect((await aiIntakeEvents(migrator, r.tenantId)).map((event) => event.payload)).toEqual([
      { from: false, to: true },
      { from: true, to: false },
    ]);
  });

  it('writes nothing when the value does not change', async () => {
    const r = await restaurant('Schalter gleich');
    const owner = { role: 'owner', actor: r.owner };
    // Ohne Einstellung ist die KI aus: „aus" ist keine Aenderung.
    expect(await set(r.tenantId, { enabled: false, ...owner })).toEqual({
      ok: true,
      changed: false,
    });
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([]);

    await set(r.tenantId, { enabled: true, ...owner });
    expect(await set(r.tenantId, { enabled: true, ...owner })).toEqual({
      ok: true,
      changed: false,
    });
    expect(await aiIntakeEvents(migrator, r.tenantId)).toHaveLength(1);
    expect(await aiIntakeRows(migrator, r.tenantId)).toEqual([{ enabled: true }]);
  });

  it.each([
    ['the switch as text', { enabled: 'true' }],
    ['the switch as a number', { enabled: 1 }],
    ['a missing switch', {}],
    ['an unknown field', { enabled: true, tenant_id: '11111111-1111-4111-8111-111111111111' }],
  ])('rejects %s and changes nothing', async (_label, values) => {
    const r = await restaurant('Schalter ungueltig');
    expect(await set(r.tenantId, { ...values, role: 'owner', actor: r.owner })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await aiIntakeRows(migrator, r.tenantId)).toEqual([]);
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([]);
  });

  it('rejects an actor that is not a valid actor and changes nothing', async () => {
    const r = await restaurant('Schalter Akteur');
    expect(await set(r.tenantId, { enabled: true, role: 'owner', actor: 'jemand' })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([]);
  });

  it('rejects a role that does not exist as invalid input and changes nothing', async () => {
    const r = await restaurant('Schalter Fahrer');
    expect(await set(r.tenantId, { enabled: true, role: 'fahrer', actor: r.annahme })).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(await aiIntakeRows(migrator, r.tenantId)).toEqual([]);
    expect(await aiIntakeEvents(migrator, r.tenantId)).toEqual([]);
  });

  it('keeps personal data out of the event: only from and to', async () => {
    const r = await restaurant('Schalter Personendaten');
    await set(r.tenantId, { enabled: true, role: 'owner', actor: r.owner });
    const [event] = await aiIntakeEvents(migrator, r.tenantId);
    expect(event).toBeDefined();
    expect(Object.keys(Object(event?.payload)).sort()).toEqual(['from', 'to']);
    expect(JSON.stringify(event?.payload)).not.toContain('erfunden');
    expect(event?.order_id).toBeNull();
  });
});

describe('setAiIntake in the owner log', () => {
  it('shows the change under AI and stop with old and new value and the person', async () => {
    const a = await restaurant('Protokoll A');
    const b = await restaurant('Protokoll B');
    await set(a.tenantId, { enabled: true, role: 'owner', actor: a.owner });

    const read = await withTenant(a.tenantId, (tx) =>
      readOwnerLog(tx, { area: 'ki_stop', limit: 50 }),
    );
    expect(read.brokenEventIds).toEqual([]);
    expect(read.page.entries).toHaveLength(1);
    expect(read.page.entries[0]).toMatchObject({
      area: 'ki_stop',
      change: { type: 'voice_intake.switched', from: false, to: true },
    });
    expect(JSON.stringify(read.page.entries[0])).toContain(DISPLAY_NAME);

    for (const area of ['orders', 'menu', 'hours_zones', 'people'] as const) {
      const other = await withTenant(a.tenantId, (tx) => readOwnerLog(tx, { area, limit: 50 }));
      expect(other.page.entries).toEqual([]);
    }
    const ofB = await withTenant(b.tenantId, (tx) => readOwnerLog(tx, { limit: 50 }));
    expect(ofB.page.entries).toEqual([]);
  });
});

describe('setAiIntake with two restaurants', () => {
  it('switches only the own restaurant, never the other one', async () => {
    const a = await restaurant('Zwei Schalter A');
    const b = await restaurant('Zwei Schalter B');
    await set(b.tenantId, { enabled: true, role: 'owner', actor: b.owner });

    await set(a.tenantId, { enabled: true, role: 'owner', actor: a.owner });
    await set(a.tenantId, { enabled: false, role: 'annahme', actor: a.annahme });

    expect(await switchedOn(a.tenantId)).toBe(false);
    expect(await switchedOn(b.tenantId)).toBe(true);
    expect(await aiIntakeEvents(migrator, a.tenantId)).toHaveLength(2);
    expect(await aiIntakeEvents(migrator, b.tenantId)).toEqual([
      { actor: b.owner, order_id: null, payload: { from: false, to: true } },
    ]);
  });
});
