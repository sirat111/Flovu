// Eine einzige Pool-Verbindung, damit die Lesung nach dem Rundblick nachweislich auf derselben Verbindung laeuft wie er.
// Gesetzt, BEVOR der erste Zugriff den (lazy) Pool erzeugt.
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { listTenantsWithDueVoiceSync } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInTransaction } from '../src/pool.js';
import { closeQuietly, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { seedDueVoiceSync, type SeedDueVoiceSyncOptions } from './helpers/seed-voice.js';

// Rundblick des Abgleich-Takts je Rolle (ADR 0068): Bestell- und Notfall-Agent haben je einen eigenen Takt mit der
// Vorlagen-Version ihres Anbieter-Ports. Der Rundblick sieht deshalb nur die Staende der Agenten der gefragten Rolle:
// Ein Notfall-Stand mit seiner kleineren Vorlagen-Version ist nicht dauernd faellig, und kein Stand der einen Rolle
// macht ein Restaurant fuer die andere faellig. Er nennt weiter nur Kennungen, laeuft ohne Tenant und laesst keinen
// Schalter auf der Verbindung. Wann ein Stand faellig ist, pruefen die Tests des Rundblicks ohne Rollen. Die Uhr ist
// gestellt und liegt vor allen Zeiten anderer Testdateien in der geteilten Datenbank; geprueft wird auf Enthalten und
// Nicht-Enthalten. Erfundene Testdaten.

const NOW = new Date('2001-01-01T12:00:00.000Z');
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);

// Die Vorlagen-Versionen der beiden Rollen laufen unabhaengig; die des Bestell-Agenten ist weiter.
const ORDER_VERSION = 8;
const FALLBACK_VERSION = 1;
const ALL = 10_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

const RESTING = {
  status: 'synced',
  checkedAt: ago(hours(1)),
  updatedAt: ago(hours(1)),
} as const satisfies SeedDueVoiceSyncOptions;

const checkedHoursAgo = (n: number) =>
  ({
    status: 'synced',
    checkedAt: ago(hours(n)),
    updatedAt: ago(hours(n)),
  }) as const satisfies SeedDueVoiceSyncOptions;

describe('listTenantsWithDueVoiceSync — one role at a time', () => {
  let migrator: Client;
  let label = 0;

  // Ein Restaurant mit je einem Stand der genannten Rollen, jeder mit der heutigen Vorlagen-Version seiner Rolle.
  async function restaurantWith(states: {
    readonly order?: SeedDueVoiceSyncOptions;
    readonly fallback?: SeedDueVoiceSyncOptions;
  }): Promise<string> {
    label += 1;
    const t = (await seedTenant(migrator, { name: `Test-Pizzeria Rolle ${label} (erfunden)` })).id;
    if (states.order !== undefined) {
      await seedDueVoiceSync(migrator, t, {
        templateVersion: ORDER_VERSION,
        ...states.order,
        role: 'order',
      });
    }
    if (states.fallback !== undefined) {
      await seedDueVoiceSync(migrator, t, {
        templateVersion: FALLBACK_VERSION,
        ...states.fallback,
        role: 'fallback',
      });
    }
    return t;
  }

  const dueOrders = (version = ORDER_VERSION, limit = ALL) =>
    listTenantsWithDueVoiceSync(NOW, 'order', version, limit);
  const dueFallbacks = (version = FALLBACK_VERSION, limit = ALL) =>
    listTenantsWithDueVoiceSync(NOW, 'fallback', version, limit);

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('a fallback state with its own, lower template version is not due all the time', async () => {
    const t = await restaurantWith({ order: RESTING, fallback: RESTING });
    expect(await dueOrders()).not.toContain(t);
    expect(await dueFallbacks()).not.toContain(t);
  });

  it('a new template version of one role makes only that role due', async () => {
    const t = await restaurantWith({ order: RESTING, fallback: RESTING });
    expect(await dueFallbacks(FALLBACK_VERSION + 1)).toContain(t);
    expect(await dueOrders()).not.toContain(t);
    expect(await dueOrders(ORDER_VERSION + 1)).toContain(t);
    expect(await dueFallbacks()).not.toContain(t);
  });

  it.each<[string, SeedDueVoiceSyncOptions]>([
    [
      'a change after the quiet time',
      { status: 'pending', changedAt: ago(minutes(3)), pendingSince: ago(minutes(3)) },
    ],
    ['the daily check', checkedHoursAgo(25)],
    [
      'a given-up sync never reported',
      { status: 'failed', reportedAt: null, updatedAt: ago(minutes(1)) },
    ],
  ])('%s of one agent names the restaurant only for the role of that agent', async (_l, due) => {
    const onlyOrder = await restaurantWith({ order: due, fallback: RESTING });
    const onlyFallback = await restaurantWith({ order: RESTING, fallback: due });

    const orders = await dueOrders();
    const fallbacks = await dueFallbacks();

    expect(orders).toContain(onlyOrder);
    expect(orders).not.toContain(onlyFallback);
    expect(fallbacks).toContain(onlyFallback);
    expect(fallbacks).not.toContain(onlyOrder);
  });

  it('never names a restaurant without a fallback agent for that role, whatever its order agent waits for', async () => {
    const due = await restaurantWith({
      order: { status: 'pending', changedAt: ago(hours(2)), pendingSince: ago(hours(2)) },
    });
    const older = await restaurantWith({ order: { ...RESTING, templateVersion: 1 } });

    for (const version of [FALLBACK_VERSION, ORDER_VERSION, ORDER_VERSION + 1]) {
      const fallbacks = await dueFallbacks(version);
      expect(fallbacks).not.toContain(due);
      expect(fallbacks).not.toContain(older);
    }
    expect(await dueOrders()).toEqual(expect.arrayContaining([due, older]));
  });

  it('an open state whose agent was revoked by hand still belongs to the role of that agent', async () => {
    const open = {
      status: 'pending',
      changedAt: ago(minutes(3)),
      pendingSince: ago(minutes(3)),
      revokedAt: ago(minutes(2)),
    } as const;
    const t = await restaurantWith({ order: RESTING, fallback: open });
    expect(await dueFallbacks()).toContain(t);
    expect(await dueOrders()).not.toContain(t);
  });

  it('orders and limits by the states of the asked role alone', async () => {
    // Beim Bestell-Agenten waere die Reihenfolge umgekehrt.
    const first = await restaurantWith({
      order: checkedHoursAgo(40),
      fallback: checkedHoursAgo(60),
    });
    const second = await restaurantWith({
      order: checkedHoursAgo(60),
      fallback: checkedHoursAgo(40),
    });
    const mine = (all: readonly string[]) => all.filter((t) => t === first || t === second);

    const fallbacks = await dueFallbacks();
    expect(mine(fallbacks)).toEqual([first, second]);
    expect(mine(await dueOrders())).toEqual([second, first]);
    expect(await dueFallbacks(FALLBACK_VERSION, 1)).toEqual(fallbacks.slice(0, 1));
  });

  it('returns only restaurant ids, each once, across restaurants, and changes no row', async () => {
    const a = await restaurantWith({ order: checkedHoursAgo(25), fallback: checkedHoursAgo(25) });
    const b = await restaurantWith({ order: checkedHoursAgo(25), fallback: checkedHoursAgo(25) });
    const rowsOf = async (t: string) =>
      runAsTenant(migrator, t, async () => {
        const res = await migrator.query(
          'select * from voice_agent_syncs where tenant_id = $1 order by id',
          [t],
        );
        return res.rows;
      });
    const before = [await rowsOf(a), await rowsOf(b)];

    const ids = await dueFallbacks();

    expect(ids).toEqual(expect.arrayContaining([a, b]));
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(ids.length);
    expect([await rowsOf(a), await rowsOf(b)]).toEqual(before);
  });

  it('leaves neither a scan switch nor a tenant on the connection', async () => {
    const t = await restaurantWith({ fallback: checkedHoursAgo(25) });
    expect(await dueFallbacks()).toContain(t);
    const left = await runInTransaction(async (tx) => {
      const res = await tx.execute<Record<string, string | null>>(sql`
        select nullif(current_setting('app.voice_sync_scan', true), '') as sync_scan,
               nullif(current_setting('app.voice_call_audit_scan', true), '') as audit_scan,
               nullif(current_setting('app.tenant_id', true), '') as tenant
      `);
      return res.rows[0];
    });
    expect(left).toEqual({ sync_scan: null, audit_scan: null, tenant: null });
  });
});
