// Eine einzige Pool-Verbindung, damit Aufloesung und folgende Lesungen nachweislich auf derselben Verbindung laufen.
// Gesetzt, BEVOR der erste Zugriff den (lazy) Pool erzeugt.
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { resolveTenantByHost, withTenant } from '@fluvo/db';
import { sql } from 'drizzle-orm';
import type { Client } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest';
import { getPool, runInTransaction, type Tx } from '../src/pool.js';
import { closeQuietly, connectMigrator } from './helpers/db-clients.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { fakeSiteLabel, seedSiteHost } from './helpers/seed-site.js';

// Aufloesung des vom Gast aufgerufenen Rechnernamens zum Restaurant (ADR 0078 Punkt 2), bevor ein Tenant gesetzt ist,
// ohne Rolle mit erhoehten Rechten — nach dem Vorbild von `resolveVoiceAgent`. Eigene kurze Transaktion ueber den
// Produktions-Pool als `fluvo_app`; `app.tenant_id` wird nie gesetzt. Ein Name wird vor der Abfrage vereinheitlicht
// und geprueft: Was kein Rechnername ist, ergibt `null`, ohne die Datenbank zu fragen und ohne zu werfen. Unbekannt und
// ungueltig sehen gleich aus. Seeds als Eigentuemer unter dem Tenant der Zeile, erfundene Namen.

function pgCode(error: unknown): string | undefined {
  if (typeof error !== 'object' || error === null) return undefined;
  if ('code' in error && typeof error.code === 'string') return error.code;
  // drizzle legt den Treiberfehler in `cause`.
  return 'cause' in error ? pgCode(error.cause) : undefined;
}

async function backendPid(tx: Tx): Promise<number> {
  const res = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
  const pid = res.rows[0]?.pid;
  if (pid === undefined) throw new Error('pg_backend_pid lieferte keine Zeile');
  return pid;
}

async function hostsVisibleTo(tenantId: string): Promise<string[]> {
  return withTenant(tenantId, async (tx) => {
    const res = await tx.execute<{ host: string }>(sql`select host from site_hosts order by host`);
    return res.rows.map((row) => row.host);
  });
}

// Ohne Seeds: Ein ungueltiger Name darf gar nicht erst bis zur Datenbank kommen.
describe('resolveTenantByHost — an invalid host name gives null without asking the database', () => {
  let acquired = 0;
  const onAcquire = (): void => {
    acquired += 1;
  };

  afterEach(() => {
    getPool().off('acquire', onAcquire);
  });

  it('counts a checkout of the pool for a valid host (the counter works)', async () => {
    acquired = 0;
    getPool().on('acquire', onAcquire);
    await resolveTenantByHost(`${fakeSiteLabel('beispiel-zaehler')}.localhost`);
    expect(acquired).toBeGreaterThan(0);
  });

  it.each([
    ['an empty text', ''],
    ['a port', 'beispiel-pizza.localhost:4321'],
    ['a scheme', 'https://beispiel-pizza.localhost'],
    ['a path', 'beispiel-pizza.localhost/karte'],
    ['a user part', 'gast@beispiel-pizza.localhost'],
    ['a blank', 'beispiel pizza.localhost'],
    ['a plain IPv4 address', '192.0.2.10'],
    ['an IPv6 address in brackets', '[2001:db8::1]'],
    ['a wildcard', '*'],
    ['a single part', 'localhost'],
    ['an overlong name', `${'a'.repeat(250)}.localhost`],
    ['a quote', "x' or '1'='1"],
    ['a pattern sign', '%.localhost'],
  ])(
    'returns null for %s, without a checkout of the pool and without throwing',
    async (_label, host) => {
      acquired = 0;
      getPool().on('acquire', onAcquire);
      await expect(resolveTenantByHost(host)).resolves.toBeNull();
      expect(acquired).toBe(0);
    },
  );
});

describe('resolveTenantByHost — host name of a site to its restaurant, before a tenant is set', () => {
  let migrator: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  // Ein Namensstamm je Lauf, damit sich die verwechselbaren Namen nur im Detail unterscheiden.
  let stem: string;
  let hostA: string;
  let hostA2: string;
  let hostB: string;
  let hostBOtherZone: string;
  let hostBSuffix: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Adresse A (erfunden)' });
    // Gleicher Name wie A: Verwechslungsgefahr auch beim Restaurant selbst.
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Adresse A (erfunden)' });
    stem = fakeSiteLabel('beispiel-pizza');
    hostA = (await seedSiteHost(migrator, a.id, `${stem}.localhost`)).host;
    hostA2 = (await seedSiteHost(migrator, a.id, `karte.${stem}.localhost`)).host;
    // B traegt Namen, die sich von denen von A nur durch Endung, Zusatz oder Zone unterscheiden.
    hostB = (await seedSiteHost(migrator, b.id, `${stem}-b.localhost`)).host;
    hostBOtherZone = (await seedSiteHost(migrator, b.id, `${stem}.example`)).host;
    hostBSuffix = (await seedSiteHost(migrator, b.id, `${stem}1.localhost`)).host;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('resolves each host to exactly its own restaurant', async () => {
    expect(await resolveTenantByHost(hostA)).toEqual({ tenant_id: a.id });
    expect(await resolveTenantByHost(hostA2)).toEqual({ tenant_id: a.id });
    expect(await resolveTenantByHost(hostB)).toEqual({ tenant_id: b.id });
  });

  it('keeps confusable hosts apart: another zone, a suffix or a sub-name belong to whom they are registered for', async () => {
    expect(await resolveTenantByHost(hostBOtherZone)).toEqual({ tenant_id: b.id });
    expect(await resolveTenantByHost(hostBSuffix)).toEqual({ tenant_id: b.id });
    expect(await resolveTenantByHost(`${stem}.localhost`)).toEqual({ tenant_id: a.id });
  });

  it('finds a host only by its whole name: no prefix, no parent name, no further sub-name', async () => {
    expect(await resolveTenantByHost(`${stem.slice(0, -1)}.localhost`)).toBeNull();
    expect(await resolveTenantByHost(`www.${stem}.localhost`)).toBeNull();
    expect(await resolveTenantByHost(`www.karte.${stem}.localhost`)).toBeNull();
    expect(await resolveTenantByHost(`${stem}-b.example`)).toBeNull();
  });

  it('ignores the case of the requested host', async () => {
    expect(await resolveTenantByHost(hostA.toUpperCase())).toEqual({ tenant_id: a.id });
    expect(await resolveTenantByHost(`Karte.${stem.toUpperCase()}.LocalHost`)).toEqual({
      tenant_id: a.id,
    });
    expect(await resolveTenantByHost(hostB.toUpperCase())).toEqual({ tenant_id: b.id });
  });

  it('returns null for an unknown host', async () => {
    expect(
      await resolveTenantByHost(`${fakeSiteLabel('beispiel-unbekannt')}.localhost`),
    ).toBeNull();
  });

  describe('nothing of a resolution remains on the pooled connection', () => {
    it('A, then B over the same connection: each resolves to its own restaurant, the tenant reads stay apart', async () => {
      const pid = await runInTransaction(backendPid);
      expect(await resolveTenantByHost(hostA)).toEqual({ tenant_id: a.id });
      const seenByB = await hostsVisibleTo(b.id);
      expect(seenByB).toContain(hostB);
      expect(seenByB).not.toContain(hostA);
      expect(await resolveTenantByHost(hostB)).toEqual({ tenant_id: b.id });
      const seenByA = await hostsVisibleTo(a.id);
      expect(seenByA).toContain(hostA);
      expect(seenByA).not.toContain(hostB);
      // Nach einer Transaktion unter A loest der Name von B weiter zu B auf, nie zu A.
      expect(await resolveTenantByHost(hostB)).toEqual({ tenant_id: b.id });
      expect(await runInTransaction(backendPid)).toBe(pid);
      expect(getPool().totalCount).toBe(1);
    });

    it('afterwards the same connection carries neither a lookup value nor a tenant', async () => {
      const before = await runInTransaction(backendPid);
      await resolveTenantByHost(hostA);
      const after = await runInTransaction(async (tx) => {
        const res = await tx.execute<{ lookup: string | null; tenant: string | null }>(
          sql`select current_setting('app.site_host_lookup', true) as lookup,
                     current_setting('app.tenant_id', true) as tenant`,
        );
        return { pid: await backendPid(tx), setting: res.rows[0] };
      });
      expect(after.pid).toBe(before);
      // Ein einmal transaktionslokal gesetzter Wert liest sich danach als leerer Text, nie als der Name.
      expect(after.setting?.lookup ?? '').toBe('');
      expect(after.setting?.tenant ?? '').toBe('');
    });

    it('afterwards a read of site_hosts without tenant on the same connection fails loudly and returns no row', async () => {
      await resolveTenantByHost(hostA);
      let code: string | undefined;
      let rows: unknown[] | undefined;
      try {
        rows = await runInTransaction(async (tx) => {
          const res = await tx.execute(sql`select tenant_id from site_hosts`);
          return res.rows;
        });
      } catch (error) {
        code = pgCode(error);
      }
      expect(rows).toBeUndefined();
      // 42704: `app.tenant_id` war auf der Verbindung nie gesetzt. 22P02: Ein frueheres `withTenant` hat die Variable
      // als leeren Platzhalter hinterlassen. Beides ist das laute Scheitern der Tenant-Policy; ein uebriger
      // Lookup-Wert lieferte stattdessen eine Zeile.
      expect(['42704', '22P02']).toContain(code);
    });
  });
});
