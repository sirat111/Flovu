import { randomBytes, randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { assertDatabaseEnv, pingDatabase, resolvePrinterByCredentials } from '@fluvo/db';
import {
  closeQuietly,
  connectMigrator,
  runAsTenant,
  seedTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { registerPrinterForTenant } from '../ops/register-printer-write.js';
import { runRegisterPrinter, type RegisterPrinterPorts } from '../ops/run-register-printer.js';

// `pnpm printer:register` gegen echtes PostgreSQL: Der Drucker entsteht als Laufzeitrolle `fluvo_app` unter
// `withTenant` beim genannten Restaurant A. Ein zweites Restaurant B bekommt nichts und sieht nichts. Mit Geraete-ID
// und Schluessel aus der Ausgabe weist sich der Drucker an der CloudPRNT-Route aus (`resolvePrinterByCredentials`).
// Eine Tenant-ID ohne Restaurant legt kein Geraet an. Ersetzt ist nur die Ausgabe. Erfundene Namen.

const NOW = new Date('2026-11-15T09:00:00.000Z');
const LABEL = 'Drucker Tresen (erfunden)';

// Unter VITEST lehnt der Lauf ab, weil der Laufzeit-Pool dann Test-Vorgaben naehme. Hier ist genau das gewollt:
// Pool und Migrator zeigen beide auf die Test-Datenbank. Die Laufzeit-Umgebung prueft der Port gegen die echte
// Prozess-Umgebung, aus der der Pool tatsaechlich liest.
const RUN_ENV = { PGHOST: 'localhost' };

interface DeviceRow {
  readonly id: string;
  readonly kind: string;
  readonly label: string | null;
}

interface EventRow {
  readonly type: string;
  readonly actor: string;
  readonly payload: unknown;
}

interface Run {
  readonly code: number;
  readonly out: string;
  readonly err: string;
}

describe('pnpm printer:register against the database', () => {
  let migrator: DbClient;
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = (await seedTenant(migrator, { name: 'Testlokal Drucker A (erfunden)' })).id;
    tenantB = (await seedTenant(migrator, { name: 'Testlokal Drucker B (erfunden)' })).id;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  async function printerRegister(argv: readonly string[]): Promise<Run> {
    const out: string[] = [];
    const err: string[] = [];
    const ports: RegisterPrinterPorts = {
      assertRuntimeEnv: () => {
        assertDatabaseEnv(process.env);
      },
      pingRuntime: pingDatabase,
      register: (tenantId, label) =>
        registerPrinterForTenant(tenantId, label, {
          now: () => NOW,
          randomBytes: (size) => randomBytes(size),
        }),
    };
    const code = await runRegisterPrinter(argv, RUN_ENV, ports, {
      out: (text) => {
        out.push(text);
      },
      err: (text) => {
        err.push(text);
      },
    });
    return { code, out: out.join('\n'), err: err.join('\n') };
  }

  async function devices(tenantId: string): Promise<readonly DeviceRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<DeviceRow>(
        `select id, kind, label from devices order by created_at, id`,
      );
      return res.rows;
    });
  }

  async function events(tenantId: string): Promise<readonly EventRow[]> {
    return runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<EventRow>(
        `select type, actor, payload from order_events order by occurred_at, id`,
      );
      return res.rows;
    });
  }

  function credentialsFrom(out: string): { readonly deviceId: string; readonly key: string } {
    const deviceId = /^Geräte-ID\s+(\S+)$/m.exec(out)?.[1];
    const key = /^Schlüssel\s+(\S+)$/m.exec(out)?.[1];
    if (deviceId === undefined || key === undefined) throw new Error('Ausgabe ohne Zugangsdaten');
    return { deviceId, key };
  }

  it('registers a printer only for the named tenant, and its key is accepted at the printer route', async () => {
    const beforeB = await devices(tenantB);

    const r = await printerRegister(['--tenant', tenantA, '--label', LABEL]);
    expect(r.err).toBe('');
    expect(r.code).toBe(0);
    const { deviceId, key } = credentialsFrom(r.out);

    expect(await devices(tenantA)).toEqual([{ id: deviceId, kind: 'printer', label: LABEL }]);
    expect(await devices(tenantB)).toEqual(beforeB);

    expect(await events(tenantA)).toContainEqual({
      type: 'device.registered',
      actor: 'system',
      payload: { device_id: deviceId, kind: 'printer' },
    });
    const eventsB = await events(tenantB);
    expect(JSON.stringify(eventsB)).not.toContain(deviceId);

    expect(await resolvePrinterByCredentials(deviceId, key)).toEqual({
      tenant_id: tenantA,
      device_id: deviceId,
    });
  });

  it('a second call registers a second printer with its own key', async () => {
    const firstRun = await printerRegister(['--tenant', tenantB]);
    const secondRun = await printerRegister(['--tenant', tenantB]);
    expect(firstRun.code).toBe(0);
    expect(secondRun.code).toBe(0);
    const first = credentialsFrom(firstRun.out);
    const second = credentialsFrom(secondRun.out);
    expect(second.deviceId).not.toBe(first.deviceId);
    expect(second.key).not.toBe(first.key);
    // Ein weiterer Drucker ersetzt keinen: der erste druckt weiter, bis er widerrufen wird.
    expect(await resolvePrinterByCredentials(first.deviceId, first.key)).toEqual({
      tenant_id: tenantB,
      device_id: first.deviceId,
    });
    expect(await resolvePrinterByCredentials(second.deviceId, second.key)).toEqual({
      tenant_id: tenantB,
      device_id: second.deviceId,
    });
    const ofB = await devices(tenantB);
    expect(ofB.map((d) => d.id)).toEqual(expect.arrayContaining([first.deviceId, second.deviceId]));
    expect(ofB.find((d) => d.id === first.deviceId)?.label).toBeNull();
    expect((await devices(tenantA)).map((d) => d.id)).not.toContain(first.deviceId);
  });

  it('creates no device and no event under a tenant id without a restaurant', async () => {
    const unknown = randomUUID();
    const beforeA = await devices(tenantA);
    const beforeB = await devices(tenantB);

    const r = await printerRegister(['--tenant', unknown, '--label', LABEL]);
    expect(r.code).toBe(1);
    expect(r.out).toBe('');
    expect(r.err).toMatch(/kein Restaurant/);

    expect(await devices(unknown)).toEqual([]);
    expect(await events(unknown)).toEqual([]);
    expect(await devices(tenantA)).toEqual(beforeA);
    expect(await devices(tenantB)).toEqual(beforeB);
  });
});
