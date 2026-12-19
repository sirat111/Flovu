import { listTenantsWithDueVoiceDrift } from '@fluvo/db';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { fakeFingerprint, seedDueVoiceSync } from './helpers/seed-voice.js';

// Rundblick des taeglichen Drift-Abgleichs: `listTenantsWithDueVoiceDrift(now, role, limit)` nennt die Restaurants,
// deren veroeffentlichte Einrichtung wieder beim Anbieter zu pruefen ist, nur ihre Kennungen, das am laengsten faellige zuerst
// und hoechstens `limit`. Dran ist ein Stand `synced` mit veroeffentlichter Version, dessen letzte Pruefung
// (`live_checked_at`) fehlt oder mindestens 24 Stunden her ist, dessen Sperre nicht gilt und der nicht nach einem
// Fehler zurueckgehalten ist (`live_retry_at` in der Zukunft). Echtes PostgreSQL als
// `fluvo_app` ueber die Lesefreigabe des Abgleich-Takts (`app.voice_sync_scan`); die Uhr liegt vor allen Zeiten anderer
// Testdateien. Gefragt wird nach dem Bestell-Agenten; die Trennung der Rollen prueft
// list-tenants-with-due-voice-drift-by-role.db.test.ts. Erfundene Testdaten.

const NOW = new Date('2001-01-01T12:00:00.000Z');
const hours = (n: number): number => n * 3_600_000;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const ahead = (ms: number): Date => new Date(NOW.getTime() + ms);
const ALL = 100_000;

let migrator: Client;
let label = 0;

interface Row {
  readonly status?: 'pending' | 'synced' | 'failed' | 'retired';
  readonly published?: boolean;
  readonly liveCheckedAt?: Date | null;
  readonly leaseUntil?: Date | null;
  readonly liveRetryAt?: Date | null;
}

async function restaurant(row: Row): Promise<string> {
  label += 1;
  const t = (await seedTenant(migrator, { name: `Test-Pizzeria Drift ${label} (erfunden)` })).id;
  // Erst `synced` und veroeffentlicht, dann der Status des Falls: Ein `retired` laesst sich danach nicht mehr aendern.
  const seeded = await seedDueVoiceSync(migrator, t, {
    status: 'synced',
    checkedAt: ago(hours(1)),
    updatedAt: ago(hours(1)),
    leaseUntil: row.leaseUntil ?? null,
  });
  await runAsTenant(migrator, t, async () => {
    if (row.published ?? true) {
      await migrator.query(
        `update voice_agent_syncs
            set published_version = 0, published_fingerprint = $2, published_template_version = 1,
                published_frame_fingerprint = $2, published_at = $3
          where id = $1`,
        [seeded.id, fakeFingerprint('d'), ago(hours(30))],
      );
    }
    await migrator.query(
      'update voice_agent_syncs set live_checked_at = $2, status = $3, live_retry_at = $4 where id = $1',
      [seeded.id, row.liveCheckedAt ?? null, row.status ?? 'synced', row.liveRetryAt ?? null],
    );
  });
  return t;
}

beforeAll(async () => {
  migrator = await connectMigrator();
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('listTenantsWithDueVoiceDrift', () => {
  it('names a published, synced agent never checked live and one checked 24 hours ago', async () => {
    const never = await restaurant({});
    const day = await restaurant({ liveCheckedAt: ago(hours(24)) });
    const due = await listTenantsWithDueVoiceDrift(NOW, 'order', ALL);
    expect(due).toContain(never);
    expect(due).toContain(day);
  });

  it('does not name one checked within the day', async () => {
    const recent = await restaurant({ liveCheckedAt: ago(hours(23)) });
    expect(await listTenantsWithDueVoiceDrift(NOW, 'order', ALL)).not.toContain(recent);
  });

  it('does not name an unpublished, pending, failed or retired agent, nor one whose lease holds', async () => {
    const unpublished = await restaurant({ published: false });
    const pending = await restaurant({ status: 'pending' });
    const failed = await restaurant({ status: 'failed' });
    const retired = await restaurant({ status: 'retired' });
    const leased = await restaurant({ leaseUntil: ahead(hours(1)) });
    const due = await listTenantsWithDueVoiceDrift(NOW, 'order', ALL);
    for (const t of [unpublished, pending, failed, retired, leased]) expect(due).not.toContain(t);
  });

  it('does not name one held back after an error until its retry time', async () => {
    const held = await restaurant({ liveCheckedAt: ago(hours(30)), liveRetryAt: ahead(hours(1)) });
    const retry = await restaurant({ liveCheckedAt: ago(hours(30)), liveRetryAt: NOW });
    const due = await listTenantsWithDueVoiceDrift(NOW, 'order', ALL);
    expect(due).not.toContain(held);
    expect(due).toContain(retry);
  });

  it('puts the longest due first and returns at most limit', async () => {
    const older = await restaurant({ liveCheckedAt: ago(hours(30)) });
    const newer = await restaurant({ liveCheckedAt: ago(hours(25)) });
    const due = await listTenantsWithDueVoiceDrift(NOW, 'order', ALL);
    expect(due.indexOf(older)).toBeLessThan(due.indexOf(newer));
    expect(await listTenantsWithDueVoiceDrift(NOW, 'order', 1)).toHaveLength(1);
  });

  it.each(['live_checked_at', 'live_retry_at', 'live_pending_since'])(
    'keeps %s of the live check: a time the runtime role may update',
    async (column) => {
      const res = await migrator.query<{ data_type: string; updatable: boolean }>(
        `select data_type,
                has_column_privilege('fluvo_app', 'public.voice_agent_syncs', $1, 'UPDATE') as updatable
           from information_schema.columns
          where table_schema = 'public' and table_name = 'voice_agent_syncs' and column_name = $1`,
        [column],
      );
      expect(res.rows).toEqual([{ data_type: 'timestamp with time zone', updatable: true }]);
    },
  );
});
