import { randomUUID } from 'node:crypto';
import {
  createEventRegistry,
  runDispatchPass,
  setTenantTransferPhone,
  type EventRegistry,
} from '@fluvo/core';
import { withTenant } from '@fluvo/db';
import { closeQuietly, connectMigrator, type DbClient } from '@fluvo/db/testing';
import {
  createVoiceAgent,
  markVoiceSyncForTransferPhoneChange,
  registerVoiceModule,
  VOICE_MODULE_KEY,
  type VoiceAgentSyncDeps,
} from '@fluvo/module-voice';
import { createFakeAgentAdmin, createFakeFallbackAgentAdmin } from '@fluvo/module-voice/testing';
import { DispatchedEventSchema, type DispatchedEvent } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  DISH,
  DISHES,
  fallbackDeps,
  roleRow,
  seedBothAgents,
  type WithBothAgents,
} from './helpers/role-db.js';
import {
  asOwner,
  lastEventAt,
  renameDishByCommand,
  seedRestaurant,
  syncDeps,
  syncRow,
} from './helpers/sync-db.js';

// Markieren je Rolle (ADR 0068) gegen echtes PostgreSQL als `fluvo_app`: Die Karte betrifft nur den Bestell-Agenten, die
// zweite Nummer des Restaurants nur den Notfall-Agenten. Für beide gelten dieselben Regeln: Ruhe ab dem Zeitpunkt des
// Ereignisses, Beginn des offenen Abgleichs der früheste Zeitpunkt, Zähler hoch, ein aufgegebener oder widerrufener Stand
// bleibt, ein Ereignis eines anderen Restaurants wird geworfen. Das Modul ist ohne Einstellungen für den Abgleich
// angemeldet: Markiert wird trotzdem. Erfundene Namen und Preise, Rufnummern aus dem Bereich +49 30 23125 xxx.

const T0 = new Date('2026-12-04T09:00:00.000Z');
const minutes = (n: number): number => n * 60_000;
const at = (offsetMs: number): Date => new Date(T0.getTime() + offsetMs);

const OWNER = { role: 'owner', actor: 'user:0a11ce00-0000-4000-8000-0000000000f4' } as const;
const NUMBER = '+493023125051';
const NEW_NUMBER = '+493023125052';

let migrator: DbClient;
let label = 0;

function voiceRegistry(): EventRegistry {
  const registry = createEventRegistry();
  registry.module(VOICE_MODULE_KEY, (ctx) => {
    registerVoiceModule(ctx, {});
  });
  return registry;
}

const dispatch = (...tenants: readonly string[]) =>
  runDispatchPass(voiceRegistry(), {
    now: () => new Date(),
    listTenants: () => Promise.resolve(tenants),
  });

const bothDeps = (): VoiceAgentSyncDeps =>
  syncDeps(createFakeAgentAdmin(), () => T0, {
    fallback: fallbackDeps(createFakeFallbackAgentAdmin()),
  });

function both(): Promise<WithBothAgents> {
  label += 1;
  const name = `Trattoria Markierung Rolle ${label} (erfunden)`;
  return seedBothAgents(migrator, bothDeps(), name, NUMBER);
}

async function orderOnly(): Promise<string> {
  label += 1;
  const t = await seedRestaurant(migrator, `Trattoria Nur Bestellung ${label} (erfunden)`, DISHES);
  const deps = syncDeps(createFakeAgentAdmin(), () => T0);
  const created = await createVoiceAgent(deps, t);
  if (!created.ok) throw new Error(`Testaufbau: Anlegen scheiterte (${created.error})`);
  return t;
}

async function changeNumber(tenantId: string): Promise<Date> {
  const result = await withTenant(tenantId, (tx) =>
    setTenantTransferPhone(tx, { ...OWNER, transfer_phone: NEW_NUMBER }),
  );
  if (!result.ok || !result.changed) throw new Error('Testaufbau: zweite Nummer nicht geändert');
  return lastEventAt(migrator, tenantId, 'tenant.transfer_phone_changed');
}

function phoneEvent(tenantId: string, occurredAt: Date): DispatchedEvent {
  return DispatchedEventSchema.parse({
    id: randomUUID(),
    tenant_id: tenantId,
    type: 'tenant.transfer_phone_changed',
    order_id: null,
    seq: null,
    payload: { previously_set: true },
    actor: 'system',
    occurred_at: occurredAt.toISOString(),
  });
}

const markPhone = (tenantId: string, occurredAt: Date): Promise<void> =>
  withTenant(tenantId, (tx) =>
    markVoiceSyncForTransferPhoneChange(tx, phoneEvent(tenantId, occurredAt)),
  );

const rowsOf = async (t: string) => ({
  order: await roleRow(migrator, t, 'order'),
  fallback: await roleRow(migrator, t, 'fallback'),
});

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('marking by role, through the dispatcher', () => {
  it('a menu change marks the order agent and leaves the fallback agent as it is', async () => {
    const { t } = await both();
    const before = await rowsOf(t);

    await renameDishByCommand(migrator, t, DISH, 'Pizza Neu (erfunden)');
    expect(await dispatch(t)).toMatchObject({ dispatched: 1, errored: 0 });

    expect(await roleRow(migrator, t, 'order')).toMatchObject({
      status: 'pending',
      change_seq: String(Number(before.order['change_seq']) + 1),
    });
    expect(await roleRow(migrator, t, 'fallback')).toEqual(before.fallback);
  });

  it('a new second number marks the fallback agent alone, and never another restaurant', async () => {
    const a = await both();
    const b = await both();
    const before = await rowsOf(a.t);
    const beforeB = await rowsOf(b.t);

    const occurred = await changeNumber(a.t);
    expect(await dispatch(a.t, b.t)).toMatchObject({ dispatched: 1, errored: 0 });

    expect(await roleRow(migrator, a.t, 'fallback')).toMatchObject({
      status: 'pending',
      change_seq: String(Number(before.fallback['change_seq']) + 1),
      changed_at: occurred,
      pending_since: occurred,
      synced_fingerprint: before.fallback['synced_fingerprint'],
    });
    expect(await roleRow(migrator, a.t, 'order')).toEqual(before.order);
    expect(await rowsOf(b.t)).toEqual(beforeB);
  });

  it('without a fallback agent a new second number is delivered and nothing else happens', async () => {
    const t = await orderOnly();
    const before = await syncRow(migrator, t);

    const occurred = await changeNumber(t);
    expect(await dispatch(t)).toMatchObject({ dispatched: 1, errored: 0 });
    await markPhone(t, occurred);

    expect(await syncRow(migrator, t)).toEqual(before);
  });
});

describe('marking for a new second number, handler alone', () => {
  it('keeps the last change and the earliest start, and counts every marking', async () => {
    const { t } = await both();
    const before = await roleRow(migrator, t, 'fallback');

    await markPhone(t, at(minutes(8)));
    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'pending',
      changed_at: at(minutes(8)),
      pending_since: at(minutes(8)),
      updated_at: at(minutes(8)),
    });
    // Ein verspätetes, älteres Ereignis kürzt die Ruhezeit nicht, zieht aber den Beginn vor.
    await markPhone(t, at(minutes(2)));

    expect(await roleRow(migrator, t, 'fallback')).toMatchObject({
      status: 'pending',
      changed_at: at(minutes(8)),
      pending_since: at(minutes(2)),
      updated_at: at(minutes(8)),
      change_seq: String(Number(before['change_seq']) + 2),
    });
  });

  it.each(['failed', 'retired'] as const)('a fallback state that is %s stays', async (status) => {
    const { t } = await both();
    await asOwner(
      migrator,
      t,
      `update voice_agent_syncs set status = $1
        where voice_agent_id in (select id from voice_agents where role = 'fallback')`,
      [status],
    );
    const before = await rowsOf(t);

    await markPhone(t, at(minutes(1)));

    expect(await rowsOf(t)).toEqual(before);
  });

  it('refuses an event of another restaurant and marks neither', async () => {
    const a = await both();
    const b = await both();
    const beforeA = await rowsOf(a.t);
    const beforeB = await rowsOf(b.t);

    await expect(
      withTenant(a.t, (tx) =>
        markVoiceSyncForTransferPhoneChange(tx, phoneEvent(b.t, at(minutes(1)))),
      ),
    ).rejects.toThrow(/another tenant/);

    expect(await rowsOf(a.t)).toEqual(beforeA);
    expect(await rowsOf(b.t)).toEqual(beforeB);
  });
});
