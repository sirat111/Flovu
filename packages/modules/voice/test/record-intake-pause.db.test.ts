import { withTenant } from '@fluvo/db';
import { recordIntakePause } from '@fluvo/module-voice';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedDevice,
  seedIntakeTablet,
  seedTenant,
  setLastSeenAt,
  sha256Hex,
  freshToken,
  type DbClient,
} from '@fluvo/db/testing';
import { INTAKE_DEVICE_SILENT_AFTER_MS } from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Gab die KI einen Anruf ab, weil kein Annahme-Tablet mehr da war, steht das im Ereignisprotokoll (ADR 0013, 0045): je
// Stille genau einmal, gleich wie viele Anrufe und Funktionsaufrufe sie trifft, ohne Geraet, ohne Person, ohne
// Bestellung. Echte Datenbank, Laufzeitrolle, erfundene Daten.

const NOW = new Date('2026-12-01T10:00:00.000Z');
const SEEN = new Date(NOW.getTime() - INTAKE_DEVICE_SILENT_AFTER_MS);

let migrator: DbClient;

async function newTenant(): Promise<string> {
  return (await seedTenant(migrator, { name: 'Test-Pizzeria Pause (erfunden)' })).id;
}

function record(tenantId: string, trigger: 'inbound' | 'function_call', now = NOW) {
  return withTenant(tenantId, (tx) => recordIntakePause(tx, { trigger }, { now: () => now }));
}

async function pausesOf(tenantId: string) {
  return runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query(
      `select payload, actor, order_id, seq from order_events
        where tenant_id = $1 and type = 'voice_intake.device_unreachable' order by occurred_at, id`,
      [tenantId],
    );
    return res.rows;
  });
}

const pause = (trigger: string, lastSeenAt: Date | null) => ({
  payload: { trigger, last_seen_at: lastSeenAt?.toISOString() ?? null },
  actor: 'system',
  order_id: null,
  seq: null,
});

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('recordIntakePause', () => {
  it('records the silence once, with what met it first', async () => {
    const tenantId = await newTenant();
    await seedIntakeTablet(migrator, tenantId, SEEN);

    expect(await record(tenantId, 'inbound')).toBe('recorded');
    expect(await record(tenantId, 'function_call')).toBe('already_recorded');
    expect(await record(tenantId, 'inbound', new Date(NOW.getTime() + 3_600_000))).toBe(
      'already_recorded',
    );

    expect(await pausesOf(tenantId)).toEqual([pause('inbound', SEEN)]);
  });

  it('records the next silence again, after the tablet was back', async () => {
    const tenantId = await newTenant();
    const tablet = await seedIntakeTablet(migrator, tenantId, SEEN);
    await record(tenantId, 'function_call');
    const back = new Date(NOW.getTime() + 60_000);
    await setLastSeenAt(migrator, tenantId, tablet, back);

    expect(await record(tenantId, 'inbound', new Date(back.getTime() + 1_000))).toBe('reachable');
    const later = new Date(back.getTime() + INTAKE_DEVICE_SILENT_AFTER_MS);
    expect(await record(tenantId, 'inbound', later)).toBe('recorded');

    expect(await pausesOf(tenantId)).toEqual([
      pause('function_call', SEEN),
      pause('inbound', back),
    ]);
  });

  it('writes one event when two calls meet the silence at the same time', async () => {
    const tenantId = await newTenant();
    await seedIntakeTablet(migrator, tenantId, SEEN);
    const results = await Promise.all([record(tenantId, 'inbound'), record(tenantId, 'inbound')]);
    expect([...results].sort()).toEqual(['already_recorded', 'recorded']);
    expect(await pausesOf(tenantId)).toHaveLength(1);
  });

  it('names no time when no tablet was ever heard of, and counts the last of several', async () => {
    const never = await newTenant();
    await seedIntakeTablet(migrator, never, null);
    expect(await record(never, 'inbound')).toBe('recorded');
    expect(await pausesOf(never)).toEqual([pause('inbound', null)]);

    const several = await newTenant();
    await seedIntakeTablet(migrator, several, new Date(SEEN.getTime() - 60_000));
    await seedIntakeTablet(migrator, several, SEEN);
    const phone = await seedDevice(migrator, several, {
      kind: 'owner_phone',
      tokenHash: sha256Hex(freshToken()),
    });
    await setLastSeenAt(migrator, several, phone, NOW);
    expect(await record(several, 'inbound')).toBe('recorded');
    expect(await pausesOf(several)).toEqual([pause('inbound', SEEN)]);
  });

  it('keeps two restaurants apart, also with the same time of the last sign', async () => {
    const a = await newTenant();
    const b = await newTenant();
    await seedIntakeTablet(migrator, a, SEEN);
    await seedIntakeTablet(migrator, b, SEEN);

    expect(await record(a, 'inbound')).toBe('recorded');
    expect(await pausesOf(b)).toEqual([]);
    expect(await record(b, 'function_call')).toBe('recorded');
    expect(await pausesOf(a)).toEqual([pause('inbound', SEEN)]);
    expect(await pausesOf(b)).toEqual([pause('function_call', SEEN)]);
  });
});
