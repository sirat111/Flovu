import { randomUUID } from 'node:crypto';
import { createEventRegistry, runDispatchPass, type EventRegistry } from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  seedDueVoiceSync,
  voiceAgentSyncOf,
  type DbClient,
} from '@fluvo/db/testing';
import {
  createVoiceAgent,
  markVoiceSyncForMenuChange,
  registerVoiceModule,
  VOICE_MODULE_KEY,
} from '@fluvo/module-voice';
import { createFakeAgentAdmin } from '@fluvo/module-voice/testing';
import { DispatchedEventSchema, type DispatchedEvent } from '@fluvo/schemas';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  lastEventAt,
  renameDishByCommand,
  seedRestaurant,
  setDishAvailable,
  syncDeps,
  syncRow,
  type Dish,
} from './helpers/sync-db.js';

// Markieren bei Kartenereignissen (ADR 0068 Punkt 6, ADR 0056 Punkt 2) gegen echtes PostgreSQL als `fluvo_app`: Der
// Handler laeuft in der Transaktion des Verteilers, ohne Netz, und setzt nur den Abgleich-Stand des eigenen Restaurants
// auf „zu pruefen“ — Zaehler hoch, Ruhe ab dem Zeitpunkt des Ereignisses, Beginn des offenen Abgleichs der frueheste
// Zeitpunkt. Ein aufgegebener oder widerrufener Stand bleibt, wie er ist; ein Restaurant ohne Abgleich-Stand bleibt
// unberuehrt; eine erneute Zustellung schadet nicht. Restaurant B bleibt bei allem, was A tut, unberuehrt. Der Anbieter
// ist eine Attrappe und wird von keinem Handler gerufen. Erfundene Namen und Preise.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const minutes = (n: number): number => n * 60_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const DISHES: readonly Dish[] = [
  { name: 'Pizza Probe (erfunden)', priceCents: 750 },
  { name: 'Penne Probe (erfunden)', priceCents: 990 },
];

let migrator: DbClient;
let registry: EventRegistry;

function voiceRegistry(): EventRegistry {
  const created = createEventRegistry();
  created.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {});
  });
  return created;
}

// Ein Restaurant mit Agent und abgeglichenem Stand; die Attrappe zaehlt, ob jemand den Anbieter ruft.
async function managed(label: string) {
  const t = await seedRestaurant(migrator, `Trattoria Markierung ${label} (erfunden)`, DISHES);
  const admin = createFakeAgentAdmin();
  const created = await createVoiceAgent(
    syncDeps(admin, () => T0),
    t,
  );
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  return { t, admin };
}

function dispatch(...tenants: readonly string[]) {
  return runDispatchPass(registry, {
    now: () => new Date(),
    listTenants: () => Promise.resolve(tenants),
  });
}

function event(tenantId: string, occurredAt: Date): DispatchedEvent {
  return DispatchedEventSchema.parse({
    id: randomUUID(),
    tenant_id: tenantId,
    type: 'menu_item.details_changed',
    order_id: null,
    seq: null,
    payload: { item_id: randomUUID(), name_changed: true },
    actor: 'system',
    occurred_at: occurredAt.toISOString(),
  });
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

beforeEach(() => {
  registry = voiceRegistry();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('marking on menu events, through the dispatcher', () => {
  it('a renamed dish in A marks the state of A as to check, and never touches B', async () => {
    const a = await managed('A');
    const b = await managed('B');
    const beforeA = await syncRow(migrator, a.t);
    const beforeB = await syncRow(migrator, b.t);
    const callsA = a.admin.calls.length;

    await renameDishByCommand(migrator, a.t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const occurred = await lastEventAt(migrator, a.t, 'menu_item.details_changed');
    const summary = await dispatch(a.t, b.t);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await syncRow(migrator, a.t)).toMatchObject({
      status: 'pending',
      change_seq: String(Number(beforeA['change_seq']) + 1),
      changed_at: occurred,
      pending_since: occurred,
      synced_fingerprint: beforeA['synced_fingerprint'],
    });
    expect(await syncRow(migrator, b.t)).toEqual(beforeB);
    expect(a.admin.calls.length).toBe(callsA);
  });

  it('a dish set to not available marks nothing', async () => {
    const a = await managed('Verfuegbarkeit');
    const before = await syncRow(migrator, a.t);

    await setDishAvailable(migrator, a.t, 'Pizza Probe (erfunden)', false);
    const summary = await dispatch(a.t);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await syncRow(migrator, a.t)).toEqual(before);
  });

  it.each(['failed', 'retired'] as const)('a state that is %s stays as it is', async (status) => {
    const t = await seedRestaurant(migrator, `Trattoria Markierung ${status} (erfunden)`, DISHES);
    await seedDueVoiceSync(migrator, t, { status, updatedAt: at(minutes(-60)) });
    const before = await syncRow(migrator, t);

    await renameDishByCommand(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');
    const summary = await dispatch(t);

    expect(summary).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await syncRow(migrator, t)).toEqual(before);
  });

  it('a restaurant without a sync state: the event is delivered and nothing else happens', async () => {
    const t = await seedRestaurant(migrator, 'Trattoria Ohne Abgleich (erfunden)', DISHES);
    await renameDishByCommand(migrator, t, 'Pizza Probe (erfunden)', 'Pizza Neu (erfunden)');

    expect(await dispatch(t)).toMatchObject({ dispatched: 1, errored: 0 });
    expect(await voiceAgentSyncOf(migrator, t)).toBeUndefined();
  });
});

describe('marking, handler alone', () => {
  it('a second delivery of the same event does no harm', async () => {
    const a = await managed('Zweimal');
    const marked = event(a.t, at(minutes(3)));

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, marked));
    const once = await syncRow(migrator, a.t);
    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, marked));
    const twice = await syncRow(migrator, a.t);

    expect(once).toMatchObject({
      status: 'pending',
      changed_at: at(minutes(3)),
      pending_since: at(minutes(3)),
    });
    expect(twice).toMatchObject({
      status: 'pending',
      changed_at: at(minutes(3)),
      pending_since: at(minutes(3)),
    });
  });

  it('an open sync keeps its earlier start; a late, older event moves the start back', async () => {
    const a = await managed('Beginn');

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(5)))));
    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(8)))));
    expect(await syncRow(migrator, a.t)).toMatchObject({
      changed_at: at(minutes(8)),
      pending_since: at(minutes(5)),
    });

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(2)))));
    expect(await syncRow(migrator, a.t)).toMatchObject({ pending_since: at(minutes(2)) });
  });

  it('a late, older event never moves the last change back, so the quiet time is not cut short', async () => {
    const a = await managed('Spaet');

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(8)))));
    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(2)))));

    expect(await syncRow(migrator, a.t)).toMatchObject({
      changed_at: at(minutes(8)),
      pending_since: at(minutes(2)),
    });
  });

  it('counts each marking, so a sync running at the same time sees that something new came', async () => {
    const a = await managed('Zaehler');
    const before = Number((await syncRow(migrator, a.t))['change_seq']);

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(1)))));
    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(2)))));

    expect(Number((await syncRow(migrator, a.t))['change_seq'])).toBe(before + 2);
  });

  it('refuses an event that names another restaurant than the transaction, and marks neither', async () => {
    const a = await managed('Eigenes');
    const b = await managed('Fremdes');
    const beforeA = await syncRow(migrator, a.t);
    const beforeB = await syncRow(migrator, b.t);

    await expect(
      withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(b.t, at(minutes(1))))),
    ).rejects.toThrow();

    expect(await syncRow(migrator, a.t)).toEqual(beforeA);
    expect(await syncRow(migrator, b.t)).toEqual(beforeB);
  });

  it('a late, older event marks, but never moves the time of the last update back', async () => {
    const a = await managed('Stand Alt');
    const before = (await syncRow(migrator, a.t))['updated_at'];

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(-minutes(5)))));

    expect(await syncRow(migrator, a.t)).toMatchObject({
      status: 'pending',
      changed_at: at(-minutes(5)),
      updated_at: before,
    });
  });

  it('a marking moves the time of the last update', async () => {
    const a = await managed('Stand');
    const before = (await syncRow(migrator, a.t))['updated_at'];
    if (!(before instanceof Date)) throw new Error('Testaufbau: updated_at fehlt');

    await withTenant(a.t, (tx) => markVoiceSyncForMenuChange(tx, event(a.t, at(minutes(1)))));

    const after = (await syncRow(migrator, a.t))['updated_at'];
    expect(after).toBeInstanceOf(Date);
    expect(after instanceof Date && after.getTime() > before.getTime()).toBe(true);
  });
});
