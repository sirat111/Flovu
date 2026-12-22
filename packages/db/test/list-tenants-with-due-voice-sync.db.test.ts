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

// Rundblick des Abgleich-Takts (ADR 0068 Punkt 5): `listTenantsWithDueVoiceSync(now, role, templateVersion, limit)` nennt
// die Restaurants mit faelligem Abgleich ihres Agenten dieser Rolle (Trennung der Rollen: eigene Testdatei), nur ihre Kennungen, das am laengsten faellige zuerst und hoechstens `limit`.
// Faellig ist ein Stand
//  - `pending` nach 2 Minuten ohne Aenderung oder spaetestens 15 Minuten nach Beginn, sobald `next_attempt_at` erreicht
//    oder leer ist;
//  - mit aelterer Vorlagen-Version, als `synced` oder als `pending` nach seinem Rueckzug;
//  - `synced`, wenn die letzte Pruefung mehr als 24 Stunden her ist (taegliche lokale Pruefung) oder nie war;
//  - `failed`, wenn die letzte Meldung mehr als 24 Stunden her ist (Erinnerung) oder es nie gemeldet wurde, auch wenn
//    es eben erst aufgegeben hat.
// Ein gesetzter Rueckzug (`next_attempt_at`) gilt in jedem Status: Fruehestens dann ist ein Stand faellig, ein `synced`
// auch schon dann, wenn die taegliche Pruefung noch nicht dran ist.
// Nie faellig: `retired` und ein Stand, dessen Sperre noch gilt. Echtes PostgreSQL ueber den Produktions-Pool als
// `fluvo_app`. Die Uhr ist gestellt und liegt vor allen Zeiten, die andere Testdateien in die geteilte Datenbank
// schreiben; geprueft wird trotzdem auf Enthalten und Nicht-Enthalten. Erfundene Testdaten.

const NOW = new Date('2001-01-01T12:00:00.000Z');
const seconds = (n: number): number => n * 1_000;
const minutes = (n: number): number => n * 60_000;
const hours = (n: number): number => n * 3_600_000;
const ago = (ms: number): Date => new Date(NOW.getTime() - ms);
const ahead = (ms: number): Date => new Date(NOW.getTime() + ms);

const CURRENT = 1;
const NEWER = 2;
const ALL = 10_000;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

interface Case {
  readonly row: SeedDueVoiceSyncOptions;
  // Vorlagen-Version, nach der der Adapter heute baut.
  readonly templateVersion?: number;
}

const DUE: readonly (readonly [string, Case])[] = [
  [
    'synced and never checked',
    { row: { status: 'synced', checkedAt: null, updatedAt: ago(minutes(1)) } },
  ],
  [
    'pending with an older template version and no back-off, while the quiet time still runs',
    {
      row: { changedAt: ago(seconds(10)), pendingSince: ago(seconds(10)) },
      templateVersion: NEWER,
    },
  ],
  [
    'synced whose back-off has run out, though checked within the day',
    {
      row: {
        status: 'synced',
        checkedAt: ago(hours(1)),
        updatedAt: ago(hours(1)),
        nextAttemptAt: ago(seconds(1)),
      },
    },
  ],
  [
    'pending after two quiet minutes',
    { row: { changedAt: ago(minutes(2)), pendingSince: ago(minutes(5)) } },
  ],
  [
    'pending for fifteen minutes, even while it keeps changing',
    { row: { changedAt: ago(seconds(30)), pendingSince: ago(minutes(15)) } },
  ],
  [
    'pending whose back-off has run out',
    {
      row: { changedAt: ago(minutes(10)), pendingSince: ago(minutes(10)), nextAttemptAt: NOW },
    },
  ],
  [
    'pending without a change time, quiet since it became pending',
    { row: { changedAt: null, pendingSince: ago(minutes(3)) } },
  ],
  [
    'synced with an older template version',
    {
      row: { status: 'synced', checkedAt: ago(minutes(1)), updatedAt: ago(minutes(1)) },
      templateVersion: NEWER,
    },
  ],
  [
    'synced and last checked more than a day ago',
    { row: { status: 'synced', checkedAt: ago(hours(25)), updatedAt: ago(hours(25)) } },
  ],
  [
    'failed and last reported more than a day ago',
    {
      row: { status: 'failed', reportedAt: ago(hours(25)), updatedAt: ago(hours(30)) },
    },
  ],
  [
    'failed, never reported and unchanged for more than a day',
    { row: { status: 'failed', reportedAt: null, updatedAt: ago(hours(25)) } },
  ],
  [
    'failed a minute ago and never reported',
    { row: { status: 'failed', reportedAt: null, updatedAt: ago(minutes(1)) } },
  ],
  [
    'pending without a change time and without a start, quiet since its last update',
    { row: { changedAt: null, pendingSince: null, updatedAt: ago(minutes(2)) } },
  ],
  [
    'pending with a lease that has run out',
    {
      row: {
        changedAt: ago(minutes(10)),
        pendingSince: ago(minutes(10)),
        leaseUntil: ago(seconds(1)),
      },
    },
  ],
];

const NOT_DUE: readonly (readonly [string, Case])[] = [
  [
    'synced and checked more than 24 hours ago, but waiting for its back-off',
    {
      row: {
        status: 'synced',
        checkedAt: ago(hours(25)),
        updatedAt: ago(hours(25)),
        nextAttemptAt: ahead(minutes(1)),
      },
    },
  ],
  [
    'synced with a back-off still to come',
    {
      row: {
        status: 'synced',
        checkedAt: ago(hours(1)),
        updatedAt: ago(hours(1)),
        nextAttemptAt: ahead(seconds(1)),
      },
    },
  ],
  [
    'failed and last reported more than 24 hours ago, but waiting for its back-off',
    {
      row: {
        status: 'failed',
        reportedAt: ago(hours(30)),
        updatedAt: ago(hours(30)),
        nextAttemptAt: ahead(minutes(1)),
      },
    },
  ],
  [
    'failed and never reported, but waiting for its back-off',
    {
      row: {
        status: 'failed',
        reportedAt: null,
        updatedAt: ago(minutes(1)),
        nextAttemptAt: ahead(minutes(1)),
      },
    },
  ],
  [
    'pending without a change time and without a start, updated less than two minutes ago',
    { row: { changedAt: null, pendingSince: null, updatedAt: ago(seconds(119)) } },
  ],
  [
    'pending, changed less than two minutes ago',
    { row: { changedAt: ago(seconds(119)), pendingSince: ago(minutes(5)) } },
  ],
  [
    'pending for less than fifteen minutes and still changing',
    { row: { changedAt: ago(seconds(30)), pendingSince: ago(minutes(14) + seconds(59)) } },
  ],
  [
    'pending, waiting for its next attempt',
    {
      row: {
        changedAt: ago(minutes(10)),
        pendingSince: ago(minutes(10)),
        nextAttemptAt: ahead(seconds(1)),
      },
    },
  ],
  [
    'pending with an older template version, waiting for its next attempt',
    {
      row: {
        changedAt: ago(minutes(10)),
        pendingSince: ago(minutes(10)),
        nextAttemptAt: ahead(minutes(1)),
      },
      templateVersion: NEWER,
    },
  ],
  [
    'synced and checked within the day',
    { row: { status: 'synced', checkedAt: ago(hours(23)), updatedAt: ago(hours(23)) } },
  ],
  [
    'failed and reported within the day, even after a long time in failed',
    { row: { status: 'failed', reportedAt: ago(hours(1)), updatedAt: ago(hours(30)) } },
  ],
  [
    'failed with an older template version, reported within the day',
    {
      row: { status: 'failed', reportedAt: ago(hours(1)), updatedAt: ago(hours(30)) },
      templateVersion: NEWER,
    },
  ],
  [
    'retired, even with an older template version and old times',
    {
      row: {
        status: 'retired',
        changedAt: ago(hours(30)),
        pendingSince: ago(hours(30)),
        checkedAt: ago(hours(30)),
        updatedAt: ago(hours(30)),
      },
      templateVersion: NEWER,
    },
  ],
  [
    'held by a lease that still holds',
    {
      row: {
        changedAt: ago(minutes(10)),
        pendingSince: ago(minutes(10)),
        leaseUntil: ahead(minutes(1)),
      },
    },
  ],
];

describe('listTenantsWithDueVoiceSync — restaurants with a due sync, tenant-agnostic', () => {
  let migrator: Client;
  let label = 0;

  async function restaurantWith(row: SeedDueVoiceSyncOptions): Promise<string> {
    label += 1;
    const t = (await seedTenant(migrator, { name: `Test-Pizzeria Faellig ${label} (erfunden)` }))
      .id;
    await seedDueVoiceSync(migrator, t, row);
    return t;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it.each(DUE)('names a restaurant whose state is %s', async (_label, { row, templateVersion }) => {
    const t = await restaurantWith(row);
    expect(
      await listTenantsWithDueVoiceSync(NOW, 'order', templateVersion ?? CURRENT, ALL),
    ).toContain(t);
  });

  it.each(NOT_DUE)(
    'leaves out a restaurant whose state is %s',
    async (_label, { row, templateVersion }) => {
      const t = await restaurantWith(row);
      expect(
        await listTenantsWithDueVoiceSync(NOW, 'order', templateVersion ?? CURRENT, ALL),
      ).not.toContain(t);
    },
  );

  it('names the longest due first and at most the limit', async () => {
    const longest = await restaurantWith({
      status: 'synced',
      checkedAt: ago(hours(30)),
      updatedAt: ago(hours(30)),
    });
    const newest = await restaurantWith({
      status: 'synced',
      checkedAt: ago(hours(25)),
      updatedAt: ago(hours(25)),
    });
    const middle = await restaurantWith({
      status: 'synced',
      checkedAt: ago(hours(26)),
      updatedAt: ago(hours(26)),
    });

    const all = await listTenantsWithDueVoiceSync(NOW, 'order', CURRENT, ALL);
    expect(all.filter((t) => [longest, middle, newest].includes(t))).toEqual([
      longest,
      middle,
      newest,
    ]);
    const two = await listTenantsWithDueVoiceSync(NOW, 'order', CURRENT, 2);
    expect(two).toHaveLength(2);
    expect(two).toEqual(all.slice(0, 2));
  });

  it('names restaurants due at the same moment in the order of their ids', async () => {
    const same = {
      status: 'synced',
      checkedAt: ago(hours(27)),
      updatedAt: ago(hours(27)),
    } as const;
    const mine = [
      await restaurantWith(same),
      await restaurantWith(same),
      await restaurantWith(same),
    ];

    const all = await listTenantsWithDueVoiceSync(NOW, 'order', CURRENT, ALL);

    expect(all.filter((t) => mine.includes(t))).toEqual([...mine].sort());
  });

  it('returns only restaurant ids, each once, and changes no row', async () => {
    const t = await restaurantWith({ changedAt: ago(minutes(5)), pendingSince: ago(minutes(5)) });
    const before = await runAsTenant(migrator, t, () =>
      migrator.query('select * from voice_agent_syncs where tenant_id = $1', [t]),
    );

    const ids = await listTenantsWithDueVoiceSync(NOW, 'order', CURRENT, ALL);

    expect(ids).toContain(t);
    for (const id of ids) expect(id).toMatch(UUID);
    expect(new Set(ids).size).toBe(ids.length);
    const after = await runAsTenant(migrator, t, () =>
      migrator.query('select * from voice_agent_syncs where tenant_id = $1', [t]),
    );
    expect(after.rows).toEqual(before.rows);
  });

  it('runs in its own transaction: neither the scan switch nor a tenant stays on the connection', async () => {
    await restaurantWith({ changedAt: ago(minutes(5)), pendingSince: ago(minutes(5)) });
    await listTenantsWithDueVoiceSync(NOW, 'order', CURRENT, ALL);
    const left = await runInTransaction(async (tx) => {
      const res = await tx.execute<{ scan: string | null; tenant: string | null }>(sql`
        select nullif(current_setting('app.voice_sync_scan', true), '') as scan,
               nullif(current_setting('app.tenant_id', true), '') as tenant
      `);
      return res.rows[0];
    });
    expect(left).toEqual({ scan: null, tenant: null });
  });
});
