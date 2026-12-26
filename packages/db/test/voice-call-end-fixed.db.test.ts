import { randomUUID } from 'node:crypto';
import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { fakeProviderId } from './helpers/seed-voice.js';
import { seedOrder, seedTenant, type SeededTenant } from './helpers/seed.js';

// Beginn, Ende und Dauer eines beendeten Anrufs stehen fest (ADR 0069 Messvorgabe): Minuten und Monat lassen sich
// danach nicht mehr verfaelschen, weder von der Laufzeitrolle noch von der Eigentuemerin. Was beim Ende noch fehlte,
// laesst sich einmal nachtragen: Der Beginn kann nach dem Ende eintreffen. Bestellung und Ergebnis folgen ihren
// eigenen Regeln und bleiben nach dem Ende schreibbar.

const START = '2026-12-04T18:00:00.000Z';
const END = '2026-12-04T18:03:20.000Z';
const OTHER = '2026-11-30T23:59:00.000Z';

interface Times {
  readonly started_at: string | null;
  readonly ended_at: string | null;
  readonly duration_seconds: number | null;
}

const COMPLETE: Times = { started_at: START, ended_at: END, duration_seconds: 200 };

describe('voice_calls: start, end and duration of an ended call', () => {
  let migrator: Client;
  let app: Client;
  let tenant: SeededTenant;

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Anruf-Ende (erfunden)' });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  async function insertCall(times: Times): Promise<string> {
    const id = randomUUID();
    await runAsTenant(app, tenant.id, () =>
      app.query(
        `insert into voice_calls (id, tenant_id, provider, provider_call_id, started_at, ended_at, duration_seconds)
         values ($1, $2, 'retell', $3, $4, $5, $6)`,
        [
          id,
          tenant.id,
          fakeProviderId('call_end'),
          times.started_at,
          times.ended_at,
          times.duration_seconds,
        ],
      ),
    );
    return id;
  }

  // Feste Zuweisungen aus diesem Test, nie Eingaben.
  async function set(client: Client, call: string, assignment: string): Promise<number | null> {
    const res = await runAsTenant(client, tenant.id, () =>
      client.query(`update voice_calls set ${assignment} where id = $1`, [call]),
    );
    return res.rowCount;
  }

  async function timesOf(call: string): Promise<Times | undefined> {
    const res = await runAsTenant(app, tenant.id, () =>
      app.query<{
        started_at: Date | null;
        ended_at: Date | null;
        duration_seconds: number | null;
      }>('select started_at, ended_at, duration_seconds from voice_calls where id = $1', [call]),
    );
    const row = res.rows[0];
    return row === undefined
      ? undefined
      : {
          started_at: row.started_at?.toISOString() ?? null,
          ended_at: row.ended_at?.toISOString() ?? null,
          duration_seconds: row.duration_seconds,
        };
  }

  it.each([
    ['another start', `started_at = '${OTHER}'`],
    ['no start', 'started_at = null'],
    ['another end', `ended_at = '${OTHER}'`],
    ['no end', 'ended_at = null'],
    ['another duration', 'duration_seconds = 1'],
    ['no duration', 'duration_seconds = null'],
    ['everything anew', 'started_at = null, ended_at = null, duration_seconds = null'],
  ])('refuses %s, for fluvo_app and for the owner (23001)', async (_label, assignment) => {
    const call = await insertCall(COMPLETE);
    await expect(set(app, call, assignment)).rejects.toMatchObject({ code: '23001' });
    await expect(set(migrator, call, assignment)).rejects.toMatchObject({ code: '23001' });
    expect(await timesOf(call)).toEqual(COMPLETE);
  });

  // Ohne Treffer statt abgelehnt: Die Ablehnung verriete sonst, dass es den Anruf bei einem anderen Restaurant gibt.
  it('two restaurants: B does not reach an ended call of A and learns nothing about it', async () => {
    const call = await insertCall(COMPLETE);
    const other = await seedTenant(migrator, { name: 'Test-Pizzeria Anruf-Ende B (erfunden)' });
    for (const client of [app, migrator]) {
      const res = await runAsTenant(client, other.id, () =>
        client.query('update voice_calls set duration_seconds = 1 where id = $1', [call]),
      );
      expect(res.rowCount).toBe(0);
    }
    expect(await timesOf(call)).toEqual(COMPLETE);
  });

  it('a missing start is added once, then it is fixed', async () => {
    const call = await insertCall({ ...COMPLETE, started_at: null });
    expect(await set(app, call, `started_at = '${START}'`)).toBe(1);
    await expect(set(app, call, `started_at = '${OTHER}'`)).rejects.toMatchObject({
      code: '23001',
    });
    expect(await timesOf(call)).toEqual(COMPLETE);
  });

  it('a missing duration is added once, then it is fixed', async () => {
    const call = await insertCall({ ...COMPLETE, duration_seconds: null });
    expect(await set(app, call, 'duration_seconds = 200')).toBe(1);
    await expect(set(app, call, 'duration_seconds = 201')).rejects.toMatchObject({ code: '23001' });
    expect(await timesOf(call)).toEqual(COMPLETE);
  });

  it('an open call takes its start, its end and its duration, in any order', async () => {
    const call = await insertCall({ started_at: OTHER, ended_at: null, duration_seconds: 5 });
    expect(await set(app, call, `started_at = '${START}'`)).toBe(1);
    expect(await set(app, call, 'duration_seconds = null')).toBe(1);
    expect(await set(app, call, `ended_at = '${END}', duration_seconds = 200`)).toBe(1);
    expect(await timesOf(call)).toEqual(COMPLETE);
  });

  it('the same values again, the order and the outcome stay writable after the end', async () => {
    const order = await seedOrder(migrator, tenant.id, randomUUID());
    const call = await insertCall(COMPLETE);
    expect(
      await set(app, call, `started_at = '${START}', ended_at = '${END}', duration_seconds = 200`),
    ).toBe(1);
    expect(await set(app, call, `outcome = 'escalated'`)).toBe(1);
    expect(await set(app, call, `outcome = 'ordered', order_id = '${order}'`)).toBe(1);
    expect(await timesOf(call)).toEqual(COMPLETE);
  });
});
