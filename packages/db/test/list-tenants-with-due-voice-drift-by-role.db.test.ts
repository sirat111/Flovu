// Eine einzige Pool-Verbindung, damit die Lesung nach dem Rundblick nachweislich auf derselben Verbindung laeuft wie er.
// Gesetzt, BEVOR der erste Zugriff den (lazy) Pool erzeugt.
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { listTenantsWithDueVoiceDrift } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { runInTransaction } from '../src/pool.js';
import { closeQuietly, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { fakeFingerprint, seedDueVoiceSync } from './helpers/seed-voice.js';

// Rundblick des Drift-Abgleichs je Rolle (ADR 0068): Bestell- und Notfall-Agent haben je einen eigenen Takt. Der Rundblick
// sieht nur die Staende der Agenten der gefragten Rolle: Ist der eine geprueft oder zurueckgehalten, bleibt der andere
// faellig, und umgekehrt. Er nennt nur Kennungen, laeuft ohne Tenant und laesst keinen Schalter auf der Verbindung. Wann
// ein Stand faellig ist, prueft list-tenants-with-due-voice-drift.db.test.ts. Die Uhr ist gestellt und liegt vor allen
// Zeiten anderer Testdateien in der geteilten Datenbank; geprueft wird auf Enthalten und Nicht-Enthalten. Erfundene
// Testdaten.

const NOW = new Date('2001-01-01T12:00:00.000Z');
const hours = (n: number): number => n * 3_600_000;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const ahead = (ms: number): Date => new Date(NOW.getTime() + ms);
const ALL = 100_000;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

// Ein veroeffentlichter, abgeglichener Stand einer Rolle.
interface Live {
  readonly checkedAt: Date | null;
  readonly retryAt?: Date;
  readonly revokedAt?: Date;
}

const CHECKED: Live = { checkedAt: ago(hours(1)) };
const DUE: Live = { checkedAt: ago(hours(25)) };
const HELD_BACK: Live = { checkedAt: ago(hours(25)), retryAt: ahead(hours(1)) };

describe('listTenantsWithDueVoiceDrift — one role at a time', () => {
  let migrator: Client;
  let label = 0;

  async function seedLive(t: string, role: 'order' | 'fallback', live: Live): Promise<void> {
    const seeded = await seedDueVoiceSync(migrator, t, {
      role,
      status: 'synced',
      checkedAt: ago(hours(1)),
      updatedAt: ago(hours(1)),
      ...(live.revokedAt === undefined ? {} : { revokedAt: live.revokedAt }),
    });
    await runAsTenant(migrator, t, async () => {
      await migrator.query(
        `update voice_agent_syncs
            set published_version = 0, published_fingerprint = $2, published_template_version = 1,
                published_frame_fingerprint = $2, published_at = $3, live_checked_at = $4,
                live_retry_at = $5
          where id = $1`,
        [seeded.id, fakeFingerprint('d'), ago(hours(90)), live.checkedAt, live.retryAt ?? null],
      );
    });
  }

  async function restaurantWith(states: {
    readonly order?: Live;
    readonly fallback?: Live;
  }): Promise<string> {
    label += 1;
    const t = (await seedTenant(migrator, { name: `Test-Pizzeria Driftrolle ${label} (erfunden)` }))
      .id;
    if (states.order !== undefined) await seedLive(t, 'order', states.order);
    if (states.fallback !== undefined) await seedLive(t, 'fallback', states.fallback);
    return t;
  }

  const dueOrders = (limit = ALL) => listTenantsWithDueVoiceDrift(NOW, 'order', limit);
  const dueFallbacks = (limit = ALL) => listTenantsWithDueVoiceDrift(NOW, 'fallback', limit);

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each<[string, Live]>([
    ['checked within the day', CHECKED],
    ['held back after an error', HELD_BACK],
  ])('an agent %s does not hide the due agent of the other role', async (_label, resting) => {
    const onlyOrder = await restaurantWith({ order: DUE, fallback: resting });
    const onlyFallback = await restaurantWith({ order: resting, fallback: DUE });

    const orders = await dueOrders();
    const fallbacks = await dueFallbacks();

    expect(orders).toContain(onlyOrder);
    expect(orders).not.toContain(onlyFallback);
    expect(fallbacks).toContain(onlyFallback);
    expect(fallbacks).not.toContain(onlyOrder);
  });

  it('never names a restaurant without a fallback agent for that role', async () => {
    const t = await restaurantWith({ order: DUE });
    expect(await dueFallbacks()).not.toContain(t);
    expect(await dueOrders()).toContain(t);
  });

  it('a state whose agent was revoked by hand still belongs to the role of that agent', async () => {
    const t = await restaurantWith({
      order: CHECKED,
      fallback: { ...DUE, revokedAt: ago(hours(2)) },
    });
    expect(await dueFallbacks()).toContain(t);
    expect(await dueOrders()).not.toContain(t);
  });

  it('orders and limits by the states of the asked role alone', async () => {
    // Beim Bestell-Agenten ist die Reihenfolge umgekehrt.
    const first = await restaurantWith({
      order: { checkedAt: ago(hours(40)) },
      fallback: { checkedAt: ago(hours(60)) },
    });
    const second = await restaurantWith({
      order: { checkedAt: ago(hours(60)) },
      fallback: { checkedAt: ago(hours(40)) },
    });
    const mine = (all: readonly string[]) => all.filter((t) => t === first || t === second);

    const fallbacks = await dueFallbacks();
    expect(mine(fallbacks)).toEqual([first, second]);
    expect(mine(await dueOrders())).toEqual([second, first]);
    expect(await dueFallbacks(1)).toEqual(fallbacks.slice(0, 1));
  });

  it('returns only restaurant ids, each once, across restaurants', async () => {
    const a = await restaurantWith({ order: DUE, fallback: DUE });
    const b = await restaurantWith({ order: DUE, fallback: DUE });
    const ids = await dueFallbacks();
    expect(ids).toEqual(expect.arrayContaining([a, b]));
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('leaves neither a scan switch nor a tenant on the connection', async () => {
    const t = await restaurantWith({ fallback: DUE });
    expect(await dueFallbacks()).toContain(t);
    const left = await runInTransaction(async (tx) => {
      const res = await tx.execute<Record<string, string | null>>(sql`
        select nullif(current_setting('app.voice_sync_scan', true), '') as sync_scan,
               nullif(current_setting('app.tenant_id', true), '') as tenant
      `);
      return res.rows[0];
    });
    expect(left).toEqual({ sync_scan: null, tenant: null });
  });
});
