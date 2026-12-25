import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant } from './helpers/seed.js';
import { fakeFingerprint, seedVoiceAgent, seedVoiceAgentSync } from './helpers/seed-voice.js';

// Die veroeffentlichten Fassungen eines Agenten (Migration 0074), als `fluvo_app` gegen echtes PostgreSQL: je
// Abgleich-Stand und Version hoechstens eine Zeile, zusammengesetzter Fremdschluessel auf den Stand desselben
// Restaurants. RLS je Befehl: lesen, anlegen und aendern nur im eigenen Restaurant; geaendert wird nur, ob eine Fassung
// zurueckgenommen ist; geloescht wird nie. Ohne Tenant scheitert jede Policy laut. Erfundene IDs.

interface Seeded {
  readonly t: string;
  readonly sync: string;
}

const INSERT = `insert into voice_agent_publications
  (tenant_id, voice_agent_sync_id, version, fingerprint, template_version, frame_fingerprint, published_at)
  values ($1, $2, $3, $4, 1, $5, now())`;

const valuesOf = (tenantId: string, sync: string, version: number): unknown[] => [
  tenantId,
  sync,
  version,
  fakeFingerprint('a'),
  fakeFingerprint('b'),
];

let migrator: Client;
let a: Seeded;
let b: Seeded;

async function seeded(label: string): Promise<Seeded> {
  const t = (await seedTenant(migrator, { name: `Test-Pizzeria Fassung ${label} (erfunden)` })).id;
  const agent = await seedVoiceAgent(migrator, t);
  const sync = await seedVoiceAgentSync(migrator, t, agent.id, { publishedVersion: 1 });
  return { t, sync: sync.id };
}

// Eine Anweisung als `fluvo_app` unter dem Tenant (ohne Angabe ohne Tenant), abgeschlossen; Ergebnis sind die Zeilen.
async function asApp(tenantId: string | null, statement: string, params: readonly unknown[] = []) {
  const app = await connectApp();
  try {
    await app.query('begin');
    try {
      if (tenantId !== null) {
        await app.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
      }
      const res = await app.query<Record<string, unknown>>(statement, [...params]);
      await app.query('commit');
      return { count: res.rowCount, rows: res.rows };
    } catch (error) {
      await app.query('rollback').catch(() => {});
      throw error;
    }
  } finally {
    await app.end().catch(() => {});
  }
}

const versionsOf = (tenantId: string) =>
  runAsTenant(migrator, tenantId, async () => {
    const res = await migrator.query<{ version: number; withdrawn: boolean }>(
      `select version, withdrawn_at is not null as withdrawn from voice_agent_publications
        where tenant_id = $1 order by version`,
      [tenantId],
    );
    return res.rows;
  });

beforeAll(async () => {
  migrator = await connectMigrator();
  a = await seeded('A');
  b = await seeded('B');
  for (const { t, sync } of [a, b]) {
    await asApp(t, INSERT, valuesOf(t, sync, 1));
    await asApp(t, INSERT, valuesOf(t, sync, 2));
  }
});

afterAll(async () => {
  await closeQuietly(migrator);
});

describe('voice_agent_publications (fluvo_app)', () => {
  it('has exactly these columns, none for personal data', async () => {
    const res = await migrator.query<{ column_name: string }>(
      `select column_name from information_schema.columns
        where table_schema = 'public' and table_name = 'voice_agent_publications' order by column_name`,
    );
    expect(res.rows.map((row) => row.column_name)).toEqual([
      'created_at',
      'fingerprint',
      'frame_fingerprint',
      'id',
      'published_at',
      'template_version',
      'tenant_id',
      'version',
      'voice_agent_sync_id',
      'withdrawn_at',
    ]);
  });

  it('holds each version of an agent at most once', async () => {
    await expect(asApp(a.t, INSERT, valuesOf(a.t, a.sync, 2))).rejects.toMatchObject({
      code: '23505',
    });
  });

  it('rejects a negative version, an unknown fingerprint and template version zero', async () => {
    const insert = (version: number, fingerprint: string, template: number) =>
      asApp(
        a.t,
        `insert into voice_agent_publications
           (tenant_id, voice_agent_sync_id, version, fingerprint, template_version, frame_fingerprint, published_at)
         values ($1, $2, $3, $4, $5, $6, now())`,
        [a.t, a.sync, version, fingerprint, template, fakeFingerprint('b')],
      );
    await expect(insert(-1, fakeFingerprint('a'), 1)).rejects.toMatchObject({ code: '23514' });
    await expect(insert(8, 'kein-fingerabdruck', 1)).rejects.toMatchObject({ code: '23514' });
    await expect(insert(8, fakeFingerprint('a'), 0)).rejects.toMatchObject({ code: '23514' });
  });
});

describe('voice_agent_publications — two restaurants', () => {
  it('each restaurant reads only its own versions', async () => {
    const rows = await asApp(a.t, 'select tenant_id, version from voice_agent_publications');
    expect(rows.rows).toHaveLength(2);
    expect(new Set(rows.rows.map((row) => row['tenant_id']))).toEqual(new Set([a.t]));
    const foreign = await asApp(
      a.t,
      'select 1 from voice_agent_publications where voice_agent_sync_id = $1',
      [b.sync],
    );
    expect(foreign.rows).toEqual([]);
  });

  it('withdrawing under A never reaches a version of B', async () => {
    const res = await asApp(
      a.t,
      'update voice_agent_publications set withdrawn_at = now() where voice_agent_sync_id = $1',
      [b.sync],
    );
    expect(res.count).toBe(0);
    expect(await versionsOf(b.t)).toEqual([
      { version: 1, withdrawn: false },
      { version: 2, withdrawn: false },
    ]);
  });

  it('A can neither insert for B nor attach a version to the state of B', async () => {
    await expect(asApp(a.t, INSERT, valuesOf(b.t, b.sync, 5))).rejects.toMatchObject({
      code: '42501',
    });
    await expect(asApp(a.t, INSERT, valuesOf(a.t, b.sync, 5))).rejects.toMatchObject({
      code: '23503',
    });
    expect((await versionsOf(b.t)).map((row) => row.version)).toEqual([1, 2]);
  });

  it('without a restaurant nothing is readable and nothing can be written', async () => {
    await expect(asApp(null, 'select 1 from voice_agent_publications')).rejects.toMatchObject({
      code: '42704',
    });
    await expect(asApp(null, INSERT, valuesOf(a.t, a.sync, 6))).rejects.toMatchObject({
      code: '42704',
    });
    await expect(
      asApp(null, 'update voice_agent_publications set withdrawn_at = now()'),
    ).rejects.toMatchObject({ code: '42704' });
  });

  it('on a reused connection the restaurant is gone after the transaction: nothing is readable', async () => {
    const app = await connectApp();
    try {
      await app.query('begin');
      await app.query(`select set_config('app.tenant_id', $1, true)`, [a.t]);
      expect((await app.query('select 1 from voice_agent_publications')).rowCount).toBe(2);
      await app.query('commit');
      await expect(app.query('select 1 from voice_agent_publications')).rejects.toMatchObject({
        code: '22P02',
      });
      await expect(
        app.query('update voice_agent_publications set withdrawn_at = now()'),
      ).rejects.toMatchObject({ code: '22P02' });
    } finally {
      await app.end().catch(() => {});
    }
  });

  it('no version is ever deleted, and only the withdrawal can change', async () => {
    await expect(asApp(a.t, 'delete from voice_agent_publications')).rejects.toMatchObject({
      code: '42501',
    });
    await expect(
      asApp(a.t, 'update voice_agent_publications set version = 9'),
    ).rejects.toMatchObject({ code: '42501' });
    const own = await asApp(
      a.t,
      'update voice_agent_publications set withdrawn_at = now() where version = 2',
    );
    expect(own.count).toBe(1);
    expect(await versionsOf(a.t)).toEqual([
      { version: 1, withdrawn: false },
      { version: 2, withdrawn: true },
    ]);
  });
});
