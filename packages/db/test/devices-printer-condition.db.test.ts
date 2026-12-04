import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, runAsTenant } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';

// Zustand eines Druckers an `devices` (Migration 0051, ADR 0058): Die Abfrage des Druckers schreibt den gemeldeten
// Zustand (`ok`, `paper_out`, `cover_open`, `fault`), seit wann er gilt und wann er zuletzt gemeldet wurde. Nur ein
// Drucker traegt einen Zustand; die Datenbank prueft Wert und Geraeteart per CHECK, und Zustand und beide Zeiten gibt es
// nur zusammen. Dazu der Index, ueber den der Druckzustand den neuesten Auftrag eines Exemplars findet. Als Laufzeitrolle `fluvo_app` unter RLS; Restaurant A aendert nie
// die Zeile eines Druckers von B. 23514 = check_violation. Erfundene Testdaten.

const AT = new Date('2026-10-06T10:00:00.000Z');
const REPORTED = new Date('2026-10-06T10:00:30.000Z');

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  return 'cause' in error ? pgCode(error.cause) : undefined;
}

type Outcome = { readonly rows: number } | { readonly code: string | undefined };

describe('devices printer condition (fluvo_app)', () => {
  let migrator: Client;
  let app: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let printerA: string;
  let printerB: string;
  let tabletA: string;

  function seedPrinterOf(tenantId: string): Promise<string> {
    return seedDevice(migrator, tenantId, { kind: 'printer', tokenHash: sha256Hex(freshToken()) });
  }

  // Setzt Zustand und Zeiten als `fluvo_app` unter dem Tenant; Anzahl geaenderter Zeilen oder der Fehlercode.
  function setHealth(
    tenantId: string,
    deviceId: string,
    health: {
      readonly condition: string | null;
      readonly at: Date | null;
      readonly reportedAt: Date | null;
    },
  ): Promise<Outcome> {
    return runAsTenant(app, tenantId, () =>
      app.query(
        `update devices
            set printer_condition = $1, printer_condition_at = $2, printer_condition_reported_at = $3
          where id = $4`,
        [health.condition, health.at, health.reportedAt, deviceId],
      ),
    ).then(
      (res) => ({ rows: res.rowCount ?? 0 }),
      (e: unknown) => ({ code: pgCode(e) }),
    );
  }

  function setCondition(tenantId: string, deviceId: string, condition: string): Promise<Outcome> {
    return setHealth(tenantId, deviceId, { condition, at: AT, reportedAt: REPORTED });
  }

  async function conditionOf(
    tenantId: string,
    deviceId: string,
  ): Promise<
    { condition: string | null; at: string | null; reported_at: string | null } | undefined
  > {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{
        condition: string | null;
        at: string | null;
        reported_at: string | null;
      }>(
        `select printer_condition as condition, to_json(printer_condition_at) #>> '{}' as at,
                to_json(printer_condition_reported_at) #>> '{}' as reported_at
           from devices where id = $1`,
        [deviceId],
      );
      const row = res.rows[0];
      const iso = (value: string | null) => (value === null ? null : new Date(value).toISOString());
      return row === undefined
        ? undefined
        : { condition: row.condition, at: iso(row.at), reported_at: iso(row.reported_at) };
    });
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    app = await connectApp();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria Zustand A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria Zustand B (erfunden)' });
    printerA = await seedPrinterOf(tenantA.id);
    printerB = await seedPrinterOf(tenantB.id);
    tabletA = await seedDevice(migrator, tenantA.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(freshToken()),
    });
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(migrator);
  });

  it('a new printer has no condition yet', async () => {
    const printer = await seedPrinterOf(tenantA.id);
    expect(await conditionOf(tenantA.id, printer)).toEqual({
      condition: null,
      at: null,
      reported_at: null,
    });
  });

  it.each(['ok', 'paper_out', 'cover_open', 'fault'])(
    'the runtime role records the condition %s at its own printer',
    async (condition) => {
      expect(await setCondition(tenantA.id, printerA, condition)).toEqual({ rows: 1 });
      expect(await conditionOf(tenantA.id, printerA)).toEqual({
        condition,
        at: AT.toISOString(),
        reported_at: REPORTED.toISOString(),
      });
    },
  );

  it.each(['offline', 'OK', '', '410 Out of paper'])(
    'an unknown condition %j fails at the check',
    async (condition) => {
      expect(await setCondition(tenantA.id, printerA, condition)).toEqual({ code: '23514' });
    },
  );

  it('a tablet carries no printer condition', async () => {
    expect(await setCondition(tenantA.id, tabletA, 'ok')).toEqual({ code: '23514' });
  });

  it('A does not change the condition of a printer of B', async () => {
    expect(await setCondition(tenantA.id, printerB, 'paper_out')).toEqual({ rows: 0 });
    expect(await conditionOf(tenantB.id, printerB)).toEqual({
      condition: null,
      at: null,
      reported_at: null,
    });
  });

  it.each([
    ['a condition without since when', { condition: 'ok', at: null, reportedAt: REPORTED }],
    ['a condition without when it was reported', { condition: 'ok', at: AT, reportedAt: null }],
    ['a since when without a condition', { condition: null, at: AT, reportedAt: null }],
    ['a report time without a condition', { condition: null, at: null, reportedAt: REPORTED }],
  ])('%s fails at the check', async (_label, health) => {
    expect(await setHealth(tenantA.id, printerA, health)).toEqual({ code: '23514' });
  });

  it('clearing condition and both times together is allowed', async () => {
    expect(await setCondition(tenantA.id, printerA, 'paper_out')).toEqual({ rows: 1 });
    expect(
      await setHealth(tenantA.id, printerA, { condition: null, at: null, reportedAt: null }),
    ).toEqual({ rows: 1 });
  });

  it('print jobs have an index for the newest job of a copy', async () => {
    const res = await migrator.query<{ indexdef: string }>(
      `select indexdef from pg_indexes
        where schemaname = 'public' and tablename = 'print_jobs'
          and indexname = 'print_jobs_copy_newest_idx'`,
    );
    expect(res.rows.map((row) => row.indexdef)).toEqual([
      'CREATE INDEX print_jobs_copy_newest_idx ON public.print_jobs USING btree ' +
        '(tenant_id, order_id, copy_label, created_at DESC, id DESC)',
    ]);
  });
});
