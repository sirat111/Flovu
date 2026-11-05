// Eine Verbindung, damit eine verlorene oder kaputte sofort auffaellt statt von einer zweiten verdeckt zu
// werden. Client-Limit 600 ms: kurz fuer den Testlauf, das Server-Limit bleibt lang genug fuer normale
// Abfragen. Beides, BEVOR der erste Zugriff den (lazy) Pool erzeugt.
process.env['FLUVO_PG_POOL_MAX'] = '1';
process.env['FLUVO_STATEMENT_TIMEOUT_MS'] = '500';
process.env['FLUVO_QUERY_TIMEOUT_BUFFER_MS'] = '100';

import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { resolveDeviceByToken } from '../src/auth-resolvers.js';
import { type PoolErrorLogEntry, type Tx, getPool, setDatabaseErrorLog } from '../src/pool.js';
import { withTenant } from '../src/with-tenant.js';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';
import { type DbLinkProxy, startDbLinkProxy } from './helpers/db-link-proxy.js';
import { freshToken, seedDevice, sha256Hex } from './helpers/seed-auth.js';
import { type SeededTenant, seedTenant } from './helpers/seed.js';

// Antwortet eine Verbindung nicht mehr, beantwortet das Client-Limit von pg nur den Aufrufer: die Verbindung
// selbst bleibt offen und blockiert. Der Pool darf sie danach nicht wieder ausgeben und nicht verlieren,
// sonst stehen nach und nach alle Bestellungen bis zum Neustart. Echtes PostgreSQL als `fluvo_app`, nur die
// Leitung dazwischen wird gestoert.

const CLIENT_TIME_LIMIT_MESSAGE = 'Query read timeout';

async function backendPid(tx: Tx): Promise<number> {
  const result = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = result.rows[0]?.pid;
  if (pid === undefined) throw new Error('pg_backend_pid lieferte keine Zeile');
  return pid;
}

function poolCounts(): { total: number; idle: number; waiting: number } {
  const pool = getPool();
  return { total: pool.totalCount, idle: pool.idleCount, waiting: pool.waitingCount };
}

const ONE_IDLE = { total: 1, idle: 1, waiting: 0 };
const EMPTY = { total: 0, idle: 0, waiting: 0 };

// drizzle legt den Treiberfehler in `cause`.
function causeMessage(error: unknown): string | undefined {
  if (!(error instanceof Error) || !(error.cause instanceof Error)) return undefined;
  return error.cause.message;
}

describe('pooled connection after a failure', { timeout: 15_000 }, () => {
  let migrator: Client;
  let proxy: DbLinkProxy;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  const deviceToken = freshToken();
  let deviceId: string;

  // Stellt eine ruhende Verbindung bereit und liefert ihre Server-Prozess-ID.
  async function warmConnection(): Promise<number> {
    const pid = await withTenant(tenantA.id, backendPid);
    expect(poolCounts()).toEqual(ONE_IDLE);
    return pid;
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator);
    tenantB = await seedTenant(migrator);
    deviceId = await seedDevice(migrator, tenantA.id, {
      kind: 'annahme_tablet',
      tokenHash: sha256Hex(deviceToken),
    });
    proxy = await startDbLinkProxy({
      host: process.env['PGHOST'] ?? 'localhost',
      port: Number(process.env['PGPORT'] ?? 5432),
    });
    // Der Pool entsteht erst beim ersten Zugriff und liest die Umgebung dann.
    process.env['PGHOST'] = '127.0.0.1';
    process.env['PGPORT'] = String(proxy.port);
  });

  afterEach(() => {
    setDatabaseErrorLog();
  });

  afterAll(async () => {
    await getPool().end();
    await proxy.close();
    await closeQuietly(migrator);
  });

  it('verwirft die Verbindung nach dem Client-Zeitlimit; die nächste Transaktion läuft frisch und im richtigen Tenant', async () => {
    const stalePid = await warmConnection();

    const error: unknown = await withTenant(tenantA.id, async (tx) => {
      proxy.freezeOpenConnections();
      await tx.execute(sql`select 1`);
    }).catch((caught: unknown) => caught);

    expect(causeMessage(error)).toBe(CLIENT_TIME_LIMIT_MESSAGE);
    expect(poolCounts()).toEqual(EMPTY);

    const next = await withTenant(tenantB.id, async (tx) => {
      const tenants = await tx.execute<{ id: string }>(sql`select id from tenants`);
      return { pid: await backendPid(tx), tenantIds: tenants.rows.map((row) => row.id) };
    });
    expect(next.pid).not.toBe(stalePid);
    expect(next.tenantIds).toEqual([tenantB.id]);
    expect(poolCounts()).toEqual(ONE_IDLE);
  });

  it('verwirft die Verbindung, wenn schon begin scheitert, statt sie zu verlieren', async () => {
    const stalePid = await warmConnection();
    proxy.freezeOpenConnections();
    let callbackRan = false;

    const error: unknown = await withTenant(tenantA.id, async () => {
      callbackRan = true;
    }).catch((caught: unknown) => caught);

    expect(causeMessage(error)).toBe(CLIENT_TIME_LIMIT_MESSAGE);
    expect(callbackRan).toBe(false);
    expect(poolCounts()).toEqual(EMPTY);

    expect(await withTenant(tenantA.id, backendPid)).not.toBe(stalePid);
    expect(poolCounts()).toEqual(ONE_IDLE);
  });

  it('verwirft die Verbindung auch auf dem Auth-Weg, wenn begin scheitert', async () => {
    const stalePid = await warmConnection();
    proxy.freezeOpenConnections();

    const error: unknown = await resolveDeviceByToken(deviceToken).catch(
      (caught: unknown) => caught,
    );

    expect(causeMessage(error)).toBe(CLIENT_TIME_LIMIT_MESSAGE);
    expect(poolCounts()).toEqual(EMPTY);

    expect(await resolveDeviceByToken(deviceToken)).toMatchObject({ device_id: deviceId });
    expect(poolCounts()).toEqual(ONE_IDLE);
    expect(await withTenant(tenantA.id, backendPid)).not.toBe(stalePid);
  });

  // Ohne Zuhoerer an der ausgeliehenen Verbindung wirft Node den Abriss als unbehandelten Fehler und
  // beendet den ganzen Server, denn pg-pool lauscht nur an ruhenden Verbindungen.
  it('überlebt den Abriss mitten in der Transaktion und meldet ihn ohne Fehlertext', async () => {
    const entries: PoolErrorLogEntry[] = [];
    setDatabaseErrorLog((entry) => entries.push(entry));
    await warmConnection();

    await expect(
      withTenant(tenantA.id, async (tx) => {
        proxy.dropOpenConnections();
        await tx.execute(sql`select 1`);
      }),
    ).rejects.toBeInstanceOf(Error);

    expect(poolCounts()).toEqual(EMPTY);
    expect(entries[0]?.event).toBe('db_pool_checked_out_error');
    expect(JSON.stringify(entries)).not.toContain('terminated');

    await withTenant(tenantA.id, backendPid);
    expect(poolCounts()).toEqual(ONE_IDLE);
  });

  it('verwirft die Verbindung bei einem Fehler im Rückruf und gibt genau diesen Fehler weiter', async () => {
    const stalePid = await warmConnection();
    const failure = new Error('failed inside the transaction');

    await expect(
      withTenant(tenantA.id, async () => {
        throw failure;
      }),
    ).rejects.toBe(failure);

    expect(poolCounts()).toEqual(EMPTY);
    expect(await withTenant(tenantA.id, backendPid)).not.toBe(stalePid);
  });

  it('nimmt bei einem Fehler im Rückruf auch die Änderungen zurück', async () => {
    const menuId = '5e1ec7ed-0000-4000-8000-000000000001';
    await expect(
      withTenant(tenantA.id, async (tx) => {
        await tx.execute(
          sql`insert into menus (id, tenant_id, version, updated_at) values (${menuId}, ${tenantA.id}, 1, now())`,
        );
        throw new Error('failed after the insert');
      }),
    ).rejects.toThrow('failed after the insert');

    const rows = await withTenant(tenantA.id, (tx) =>
      tx.execute(sql`select 1 from menus where id = ${menuId}`),
    );
    expect(rows.rows).toEqual([]);
  });

  it('gibt die Verbindung nach Erfolg zurück und verwendet sie weiter, ohne Tenant-Kontext', async () => {
    const pid = await warmConnection();

    const next = await withTenant(tenantB.id, async (tx) => {
      const tenants = await tx.execute<{ id: string }>(sql`select id from tenants`);
      return { pid: await backendPid(tx), tenantIds: tenants.rows.map((row) => row.id) };
    });

    expect(next).toEqual({ pid, tenantIds: [tenantB.id] });
    expect(poolCounts()).toEqual(ONE_IDLE);

    const lookup = await resolveDeviceByToken(deviceToken);
    expect(lookup).toMatchObject({ tenant_id: tenantA.id, device_id: deviceId });
    expect(poolCounts()).toEqual(ONE_IDLE);
    expect(await withTenant(tenantA.id, backendPid)).toBe(pid);
  });

  it('lässt nach vielen Transaktionen keine Zuhörer an der Verbindung zurück', async () => {
    await warmConnection();
    for (let i = 0; i < 5; i += 1) await withTenant(tenantA.id, backendPid);

    const client = await getPool().connect();
    try {
      expect(client.listenerCount('error')).toBe(0);
    } finally {
      client.release();
    }
  });
});
