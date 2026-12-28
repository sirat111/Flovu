import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator } from './helpers/db-clients.js';
import { APP_ROLE, hasTablePrivilege } from './helpers/grants.js';
import { seedTenant, type SeededTenant } from './helpers/seed.js';
import { fakeSiteLabel, seedSiteHost, siteHostsOf } from './helpers/seed-site.js';

// Zuordnung „Rechnername → Restaurant“ fuer die Website (ADR 0078 Punkt 2), Tabelle `site_hosts`. Vorbild ist
// `voice_agents` (Migration 0050): eine Restaurant-Tabelle mit `tenant_id` und erzwungener RLS. Ohne Tenant und mit
// transaktionslokal gesetztem `app.site_host_lookup` ist genau die Zeile dieses Rechnernamens lesbar, sonst nichts; mit
// gesetztem Tenant gilt immer der Tenant (Haertung aus Migration 0010). Der Lookup-Modus schreibt nie.
//
// Eingetragen werden Adressen nur ueber Migration und Seed, also als Eigentuemer unter dem Tenant der Zeile. Die
// Laufzeitrolle `fluvo_app` darf deshalb nur lesen: Koennte ein Restaurant einen Namen eintragen, finge es die Besucher
// eines fremden Auftritts ab. Ein Name gehoert ueber alle Restaurants hoechstens einem, und die Tabelle nimmt ihn nur in
// der vereinheitlichten Form auf (wie der CHECK auf der Agent-ID von `voice_agents`). Erfundene Namen.

type Role = 'app' | 'owner';

// Fuehrt `fn` auf einer frischen Verbindung der Rolle mit den angegebenen, transaktionslokalen Variablen aus; am Ende
// wird zurueckgerollt, ausser `fn` hat selbst festgeschrieben.
async function inContext<T>(
  role: Role,
  opts: { readonly tenantId?: string; readonly lookup?: string },
  fn: (c: Client) => Promise<T>,
): Promise<T> {
  const fresh = role === 'app' ? await connectApp() : await connectMigrator();
  try {
    await fresh.query('begin');
    try {
      if (opts.tenantId !== undefined) {
        await fresh.query(`select set_config('app.tenant_id', $1, true)`, [opts.tenantId]);
      }
      if (opts.lookup !== undefined) {
        await fresh.query(`select set_config('app.site_host_lookup', $1, true)`, [opts.lookup]);
      }
      return await fn(fresh);
    } finally {
      await fresh.query('rollback').catch(() => {});
    }
  } finally {
    await fresh.end().catch(() => {});
  }
}

interface HostRow {
  readonly host: string;
  readonly tenant_id: string;
}

async function visibleRows(c: Client): Promise<HostRow[]> {
  const res = await c.query<HostRow>('select host, tenant_id from site_hosts order by host');
  return res.rows.map((row) => ({ host: row.host, tenant_id: row.tenant_id }));
}

async function visibleHosts(c: Client): Promise<string[]> {
  return (await visibleRows(c)).map((row) => row.host);
}

// Ergebnis eines Schreibversuchs: die Zahl der getroffenen Zeilen oder der SQLSTATE des Fehlers.
async function writeOutcome(run: () => Promise<{ rowCount: number | null }>): Promise<unknown> {
  try {
    return (await run()).rowCount;
  } catch (error: unknown) {
    return typeof error === 'object' && error !== null ? Reflect.get(error, 'code') : error;
  }
}

describe('site_hosts lookup mode (RLS, fluvo_app)', () => {
  let migrator: Client;
  let a: SeededTenant;
  let b: SeededTenant;
  let hostA: string;
  let hostB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    a = await seedTenant(migrator, { name: 'Test-Pizzeria Auftritt A (erfunden)' });
    b = await seedTenant(migrator, { name: 'Test-Pizzeria Auftritt B (erfunden)' });
    hostA = (await seedSiteHost(migrator, a.id, `${fakeSiteLabel('beispiel-a')}.localhost`)).host;
    hostB = (await seedSiteHost(migrator, b.id, `${fakeSiteLabel('beispiel-b')}.localhost`)).host;
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('without a tenant, the lookup value opens exactly the one row of that host', async () => {
    expect(await inContext('app', { lookup: hostA }, visibleRows)).toEqual([
      { host: hostA, tenant_id: a.id },
    ]);
    expect(await inContext('app', { lookup: hostB }, visibleRows)).toEqual([
      { host: hostB, tenant_id: b.id },
    ]);
  });

  it('without a tenant, an unknown lookup value opens nothing', async () => {
    const unknown = `${fakeSiteLabel('beispiel-unbekannt')}.localhost`;
    expect(await inContext('app', { lookup: unknown }, visibleRows)).toEqual([]);
  });

  it('without tenant and lookup, listing the table fails loudly (42704) instead of returning rows', async () => {
    await expect(inContext('app', {}, visibleRows)).rejects.toMatchObject({ code: '42704' });
  });

  it('with a tenant set, only that tenant’s hosts are visible', async () => {
    const seenByA = await inContext('app', { tenantId: a.id }, visibleHosts);
    expect(seenByA).toContain(hostA);
    expect(seenByA).not.toContain(hostB);
    const seenByB = await inContext('app', { tenantId: b.id }, visibleHosts);
    expect(seenByB).toContain(hostB);
    expect(seenByB).not.toContain(hostA);
  });

  it('with a tenant set, the tenant wins: B never sees the host of A through the lookup value', async () => {
    const seen = await inContext('app', { tenantId: b.id, lookup: hostA }, async (c) => ({
      all: await visibleHosts(c),
      direct: (
        await c.query<HostRow>('select host, tenant_id from site_hosts where host = $1', [hostA])
      ).rows,
    }));
    expect(seen.all).not.toContain(hostA);
    expect(seen.all).toContain(hostB);
    expect(seen.direct).toEqual([]);
  });

  it('a restaurant may have several hosts; each one alone opens only its own row', async () => {
    const second = (
      await seedSiteHost(migrator, a.id, `karte.${fakeSiteLabel('beispiel-a')}.example`)
    ).host;
    expect(await inContext('app', { lookup: second }, visibleRows)).toEqual([
      { host: second, tenant_id: a.id },
    ]);
    const seenByA = await inContext('app', { tenantId: a.id }, visibleHosts);
    expect(seenByA).toEqual(expect.arrayContaining([hostA, second]));
  });

  it('the runtime role may only read the table: no insert, update, delete or truncate', async () => {
    expect(await hasTablePrivilege(migrator, 'site_hosts', 'SELECT')).toBe(true);
    for (const privilege of ['INSERT', 'UPDATE', 'DELETE', 'TRUNCATE']) {
      expect(await hasTablePrivilege(migrator, 'site_hosts', privilege), privilege).toBe(false);
    }
    const res = await migrator.query<{ insert: boolean; update: boolean }>(
      `select has_any_column_privilege($1, 'public.site_hosts', 'INSERT') as insert,
              has_any_column_privilege($1, 'public.site_hosts', 'UPDATE') as update`,
      [APP_ROLE],
    );
    expect(res.rows[0]).toEqual({ insert: false, update: false });
  });

  it('under tenant A the runtime role cannot add a host, neither for B nor for A', async () => {
    const forB = `${fakeSiteLabel('beispiel-fremd')}.localhost`;
    const forA = `${fakeSiteLabel('beispiel-eigen')}.localhost`;
    await expect(
      inContext('app', { tenantId: a.id }, (c) =>
        c.query('insert into site_hosts (tenant_id, host) values ($1, $2)', [b.id, forB]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      inContext('app', { tenantId: a.id }, (c) =>
        c.query('insert into site_hosts (tenant_id, host) values ($1, $2)', [a.id, forA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await siteHostsOf(migrator, b.id)).toEqual([hostB]);
    expect(await siteHostsOf(migrator, a.id)).not.toContain(forA);
  });

  it('under tenant A the runtime role cannot change or take over a host of B, nor change its own', async () => {
    const takeOver = (c: Client): Promise<unknown> =>
      c.query('update site_hosts set tenant_id = $1 where host = $2', [a.id, hostB]);
    const rename = (c: Client): Promise<unknown> =>
      c.query('update site_hosts set host = $1 where host = $2', [
        `${fakeSiteLabel('beispiel-neu')}.localhost`,
        hostB,
      ]);
    const renameOwn = (c: Client): Promise<unknown> =>
      c.query('update site_hosts set host = $1 where host = $2', [
        `${fakeSiteLabel('beispiel-neu')}.localhost`,
        hostA,
      ]);
    for (const write of [takeOver, rename, renameOwn]) {
      await expect(inContext('app', { tenantId: a.id }, write)).rejects.toMatchObject({
        code: '42501',
      });
    }
    expect(await siteHostsOf(migrator, b.id)).toEqual([hostB]);
    expect(await siteHostsOf(migrator, a.id)).toContain(hostA);
  });

  it('the runtime role cannot delete a host', async () => {
    await expect(
      inContext('app', { tenantId: a.id }, (c) =>
        c.query('delete from site_hosts where host = $1', [hostA]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    expect(await siteHostsOf(migrator, a.id)).toContain(hostA);
  });

  it('the lookup mode never writes, not even for the owner', async () => {
    // Laufzeitrolle: schon ohne Recht abgewiesen.
    await expect(
      inContext('app', { lookup: hostA }, (c) =>
        c.query('insert into site_hosts (tenant_id, host) values ($1, $2)', [
          a.id,
          `${fakeSiteLabel('beispiel-lookup')}.localhost`,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // Eigentuemer: Die Schreib-Policies kennen nur den Tenant; ohne ihn scheitern sie laut (42704) oder treffen keine
    // Zeile, nie die Zeile des Lookup-Werts.
    await expect(
      inContext('owner', { lookup: hostA }, (c) =>
        c.query('insert into site_hosts (tenant_id, host) values ($1, $2)', [
          a.id,
          `${fakeSiteLabel('beispiel-lookup')}.localhost`,
        ]),
      ),
    ).rejects.toMatchObject({ code: '42704' });
    const update = await inContext('owner', { lookup: hostA }, (c) =>
      writeOutcome(() =>
        c.query('update site_hosts set tenant_id = $1 where host = $2', [b.id, hostA]),
      ),
    );
    expect([0, '42704']).toContain(update);
    const remove = await inContext('owner', { lookup: hostA }, (c) =>
      writeOutcome(() => c.query('delete from site_hosts where host = $1', [hostA])),
    );
    expect([0, '42704']).toContain(remove);
    expect(await siteHostsOf(migrator, a.id)).toContain(hostA);
  });

  it('the lookup value opens rows only through a policy for SELECT, never for writing', async () => {
    const res = await migrator.query<{ cmd: string; uses_lookup: boolean }>(
      `select cmd,
              (coalesce(qual, '') || coalesce(with_check, '')) like '%site_host_lookup%'
                as uses_lookup
         from pg_policies where schemaname = 'public' and tablename = 'site_hosts'`,
    );
    expect(res.rows.length).toBeGreaterThan(0);
    expect(res.rows.filter((row) => row.uses_lookup).map((row) => row.cmd)).toEqual(['SELECT']);
    // Keine Policy fuer alle Befehle (sie verknuepfte Lesen und Schreiben) und keine zum Loeschen.
    const commands = res.rows.map((row) => row.cmd);
    expect(commands).not.toContain('ALL');
    expect(commands).not.toContain('DELETE');
  });

  it('the owner path writes only under the tenant of the row: no host for another restaurant', async () => {
    const forB = `${fakeSiteLabel('beispiel-fremd')}.localhost`;
    await expect(
      inContext('owner', { tenantId: a.id }, (c) =>
        c.query('insert into site_hosts (tenant_id, host) values ($1, $2)', [b.id, forB]),
      ),
    ).rejects.toMatchObject({ code: '42501' });
    // Fremde Zeilen sind fuer den Eigentuemer unter Tenant A unsichtbar: Uebernehmen trifft keine Zeile, ein eigenes
    // Umhaengen zu B scheitert an der Pruefung der neuen Zeile oder trifft ebenfalls keine.
    const takeOver = await inContext('owner', { tenantId: a.id }, (c) =>
      writeOutcome(() =>
        c.query('update site_hosts set tenant_id = $1 where host = $2', [a.id, hostB]),
      ),
    );
    expect(takeOver).toBe(0);
    const handOver = await inContext('owner', { tenantId: a.id }, (c) =>
      writeOutcome(() =>
        c.query('update site_hosts set tenant_id = $1 where host = $2', [b.id, hostA]),
      ),
    );
    expect([0, '42501']).toContain(handOver);
    expect(await siteHostsOf(migrator, b.id)).toEqual([hostB]);
    expect(await siteHostsOf(migrator, a.id)).toContain(hostA);
  });

  it('a host belongs to at most one restaurant, even when the other row is invisible', async () => {
    await expect(seedSiteHost(migrator, b.id, hostA)).rejects.toMatchObject({ code: '23505' });
    // Dieselbe Adresse in anderer Schreibweise kommt gar nicht erst bis zur Eindeutigkeit: Die Tabelle nimmt nur die
    // vereinheitlichte Form auf, Grossschreibung scheitert an der Form-Pruefung.
    await expect(seedSiteHost(migrator, b.id, hostA.toUpperCase())).rejects.toMatchObject({
      code: '23514',
    });
    // Auch dasselbe Restaurant traegt eine Adresse nur einmal.
    await expect(seedSiteHost(migrator, a.id, hostA)).rejects.toMatchObject({ code: '23505' });
    expect(await siteHostsOf(migrator, b.id)).toEqual([hostB]);
  });

  it.each([
    ['upper case', 'Beispiel-Gross.localhost'],
    ['a port', 'beispiel-port.localhost:4321'],
    ['a path', 'beispiel-pfad.localhost/karte'],
    ['a blank', 'beispiel leer.localhost'],
    ['a single part', 'beispiel-einzeln'],
    ['an IPv4 address', '192.0.2.10'],
    ['an IPv6 address', '2001:db8::1'],
    ['a wildcard', '*.beispiel.localhost'],
    ['a hyphen at the edge of a part', '-beispiel.localhost'],
    ['an empty text', ''],
    [
      'more than 253 characters',
      `${'a'.repeat(63)}.${'b'.repeat(63)}.${'c'.repeat(63)}.${'d'.repeat(62)}`,
    ],
  ])('the table keeps only the canonical form of a host name: rejects %s', async (_label, host) => {
    await expect(seedSiteHost(migrator, a.id, host)).rejects.toMatchObject({ code: '23514' });
  });

  it('a host cannot point to a restaurant that does not exist', async () => {
    const missing = '00000000-0000-4000-8000-0000000000aa';
    await expect(
      seedSiteHost(migrator, missing, `${fakeSiteLabel('beispiel-ohne')}.localhost`),
    ).rejects.toMatchObject({ code: '23503' });
  });

  it('is a tenant table with RLS enabled and forced, owned by the migrator, so the catalogue guard covers it', async () => {
    const res = await migrator.query<{
      owner: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
      tenant_id_not_null: boolean | null;
    }>(
      `select r.rolname as owner, c.relrowsecurity, c.relforcerowsecurity,
              (select a.attnotnull from pg_attribute a
                where a.attrelid = c.oid and a.attname = 'tenant_id' and not a.attisdropped)
                as tenant_id_not_null
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_roles r on r.oid = c.relowner
        where c.relname = 'site_hosts' and c.relkind = 'r'`,
    );
    expect(res.rows).toEqual([
      {
        owner: 'fluvo_migrator',
        relrowsecurity: true,
        relforcerowsecurity: true,
        tenant_id_not_null: true,
      },
    ]);
  });
});
