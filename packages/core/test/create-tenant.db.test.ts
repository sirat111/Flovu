// Pool-Groesse 1, BEVOR das erste withTenant den Pool erzeugt: A und B laufen dann nacheinander ueber
// dieselbe Verbindung (Skill fluvo-multi-tenant, Schritt 5).
process.env['FLOVU_PG_POOL_MAX'] = '1';

import { randomUUID } from 'node:crypto';
import { createMenuCategory } from '@fluvo/core';
import { sql, withTenant } from '@fluvo/db';
import { createTenant } from '@fluvo/db/maintenance';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from '@fluvo/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

// Ein leeres, echtes Restaurant anlegen (ADR 0026 Teilentscheidung 6-A: Tenant-Anlage per
// Betreiber-Skript). Laeuft als Migrator mit gesetztem `app.tenant_id` auf die neue id, ohne BYPASSRLS,
// und legt genau eine `tenants`- und eine `menus`-Zeile, das Ereignis `tenant.created` und die Zeile im
// Verzeichnis des Betreiber-Bereichs an — sonst nichts, gemessen an den Tabellen mit `tenant_id` (Tabellen ohne sie
// sind nicht Teil dieser Aussage). Die Verzeichniszeile prueft
// packages/db/test/operator-tenant-directory.db.test.ts. Erfundene Namen.

const NOW = new Date('2026-11-11T09:00:00.000Z');
const OWNER_ACTOR = 'user:0a11ce00-0000-4000-8000-0000000000aa';

const deps = { now: () => NOW, newId: () => randomUUID() };

const VALID = {
  name: '  Testlokal Neuanlage (erfunden)  ',
  timezone: 'Europe/Berlin',
  business_day_cutoff: '05:30',
  transfer_phone: '+49 30 23125 910',
};

// Was die Laufzeitrolle unter dem Tenant sieht — der Weg, den die App nimmt.
async function rowsAs(
  tenantId: string,
  query: ReturnType<typeof sql>,
): Promise<Record<string, unknown>[]> {
  return withTenant(tenantId, async (tx) => (await tx.execute(query)).rows);
}

async function createOrFail(migrator: DbClient, name: string): Promise<string> {
  const result = await createTenant(migrator, randomUUID(), { ...VALID, name }, deps);
  if (!result.ok) throw new Error(`createTenant failed: ${result.error}`);
  return result.tenantId;
}

describe('createTenant', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('creates the tenant with trimmed name, time zone, cutoff and the injected clock', async () => {
    const result = await createTenant(migrator, randomUUID(), VALID, deps);
    if (!result.ok) throw new Error(result.error);

    const tenants = await rowsAs(
      result.tenantId,
      sql`select id, name, timezone, business_day_cutoff::text as cutoff,
                 to_char(created_at at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') as created_at
            from tenants`,
    );
    expect(tenants).toEqual([
      {
        id: result.tenantId,
        name: 'Testlokal Neuanlage (erfunden)',
        timezone: 'Europe/Berlin',
        cutoff: '05:30:00',
        created_at: NOW.toISOString(),
      },
    ]);
  });

  // Testmarke (ADR 0069, ADR 0070 Punkt 6): nur auf ausdruecklichen Wunsch, sonst ein echtes Restaurant.
  it('sets the test mark when asked and leaves a real restaurant otherwise', async () => {
    const marked = await createTenant(migrator, randomUUID(), { ...VALID, is_test: true }, deps);
    const unmarked = await createTenant(migrator, randomUUID(), VALID, deps);
    const explicit = await createTenant(migrator, randomUUID(), { ...VALID, is_test: false }, deps);
    if (!marked.ok || !unmarked.ok || !explicit.ok) throw new Error('createTenant failed');

    const markOf = async (tenantId: string) =>
      rowsAs(tenantId, sql`select is_test from tenants where id = ${tenantId}`);
    expect(await markOf(marked.tenantId)).toEqual([{ is_test: true }]);
    expect(await markOf(unmarked.tenantId)).toEqual([{ is_test: false }]);
    expect(await markOf(explicit.tenantId)).toEqual([{ is_test: false }]);
  });

  it('keeps tenant.created free of the test mark', async () => {
    const result = await createTenant(migrator, randomUUID(), { ...VALID, is_test: true }, deps);
    if (!result.ok) throw new Error(result.error);
    expect(await rowsAs(result.tenantId, sql`select payload from order_events`)).toEqual([
      { payload: { timezone: 'Europe/Berlin', business_day_cutoff: '05:30' } },
    ]);
  });

  it('creates exactly one empty menu for the tenant', async () => {
    const result = await createTenant(migrator, randomUUID(), VALID, deps);
    if (!result.ok) throw new Error(result.error);

    const menus = await rowsAs(result.tenantId, sql`select id, version from menus`);
    expect(menus).toEqual([{ id: result.menuId, version: 1 }]);
  });

  it('writes nothing else: no categories, dishes, people, zones, hours, devices or orders', async () => {
    const result = await createTenant(migrator, randomUUID(), VALID, deps);
    if (!result.ok) throw new Error(result.error);
    const tenantId = result.tenantId;

    // Jede Tabelle mit `tenant_id` — auch kuenftige — muss fuer das neue Restaurant leer sein, bis auf
    // die eine Karte und das Ereignis. Eine Tabelle, die die Wartungsrolle unter dem erzwungenen RLS gar nicht lesen
    // darf, zaehlte hier still null; sie wird deshalb eigens benannt statt mitgezaehlt. Lesbar macht sie nur eine
    // permissive Policy: Eine restriktive allein laesst keine Zeile durch.
    const { counts, unreadable } = await runAsTenant(migrator, tenantId, async () => {
      const tables = await migrator.query<{ table_name: string; readable: boolean }>(
        `select c.relname as table_name,
                not (c.relrowsecurity and c.relforcerowsecurity)
                  or exists (select 1 from pg_policy p
                              where p.polrelid = c.oid and p.polcmd in ('r', '*') and p.polpermissive
                                and exists (select 1 from unnest(p.polroles) r
                                             where r = 0 or pg_has_role(current_user, r, 'member')))
                  as readable
           from pg_class c
           join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
           join pg_attribute a on a.attrelid = c.oid and a.attname = 'tenant_id'
                              and a.attnum > 0 and not a.attisdropped
          where c.relkind in ('r', 'p', 'v', 'm')
          order by c.relname`,
      );
      const byTable: Record<string, number> = {};
      for (const { table_name: table } of tables.rows.filter((row) => row.readable)) {
        // Tabellennamen aus dem Katalog, nur Kleinbuchstaben, Ziffern und Unterstrich.
        if (!/^[a-z_][a-z0-9_]*$/.test(table)) throw new Error('unexpected table name');
        const res = await migrator.query<{ n: string }>(
          `select count(*)::text as n from "${table}" where tenant_id = $1`,
          [tenantId],
        );
        byTable[table] = Number(res.rows[0]?.n ?? '0');
      }
      return {
        counts: byTable,
        unreadable: tables.rows.filter((row) => !row.readable).map((row) => row.table_name),
      };
    });

    // Nur das Verzeichnis, die Rechnungsdaten und der Vertrag des Betreiber-Bereichs bleiben der Wartungsrolle
    // verschlossen (ADR 0069, Nachträge 2026-12-10, 2026-12-16 und 2026-12-22); in Rechnungsdaten und Vertrag darf sie
    // auch nicht schreiben. Dass
    // `createTenant` im Verzeichnis genau eine Zeile mit dieser Kennung schreibt, belegt
    // packages/db/test/operator-tenant-directory.db.test.ts ueber die Betreiber-Verbindung; dieser Test darf den
    // Betreiber-Zugang nach der Importregel `operator-db-unreachable-outside-operator-code` nicht erreichen.
    expect(unreadable).toEqual([
      'operator_billing_details',
      'operator_contract_versions',
      'tenant_directory',
    ]);

    for (const table of [
      'menu_categories',
      'menu_items',
      'users',
      'delivery_zones',
      'opening_hours',
      'devices',
      'orders',
      'invitations',
    ]) {
      expect(counts, table).toHaveProperty(table, 0);
    }
    const nonEmpty = Object.entries(counts).filter(([, n]) => n > 0);
    expect(nonEmpty).toEqual([
      ['menus', 1],
      ['order_events', 1],
    ]);
  });

  it('records tenant.created once, by the system, with time zone and cutoff only', async () => {
    const result = await createTenant(migrator, randomUUID(), VALID, deps);
    if (!result.ok) throw new Error(result.error);

    const events = await rowsAs(
      result.tenantId,
      sql`select tenant_id, type, actor, payload, order_id, seq, idempotency_key from order_events`,
    );
    expect(events).toEqual([
      {
        tenant_id: result.tenantId,
        type: 'tenant.created',
        actor: 'system',
        payload: { timezone: 'Europe/Berlin', business_day_cutoff: '05:30' },
        order_id: null,
        seq: null,
        idempotency_key: null,
      },
    ]);
  });

  // Das Ereignis entsteht in derselben Transaktion wie das Restaurant: scheitert ein spaeterer Schritt
  // (hier eine schon vergebene Karten-id, 23505), bleibt weder Restaurant noch Ereignis zurueck.
  it('leaves neither tenant nor event behind when a later step fails', async () => {
    const first = await createTenant(migrator, randomUUID(), VALID, deps);
    if (!first.ok) throw new Error(first.error);
    const tenantId = randomUUID();
    const reusingMenuId = { now: () => NOW, newId: () => first.menuId };

    await expect(createTenant(migrator, tenantId, VALID, reusingMenuId)).rejects.toMatchObject({
      code: '23505',
    });
    const left = await runAsTenant(migrator, tenantId, async () => {
      const res = await migrator.query<{ tenants: string; events: string }>(
        `select (select count(*) from tenants where id = $1)::text as tenants,
                (select count(*) from order_events where tenant_id = $1)::text as events`,
        [tenantId],
      );
      return res.rows[0];
    });
    expect(left).toEqual({ tenants: '0', events: '0' });
  });

  it('rejects invalid input with invalid_input without touching the database', async () => {
    const queries: string[] = [];
    const recording = {
      query: (text: string, values?: unknown[]) => {
        queries.push(text);
        return migrator.query(text, values);
      },
    };
    const tenantId = randomUUID();
    for (const input of [
      { ...VALID, name: '   ' },
      { ...VALID, timezone: 'Mars/Olympus' },
      { ...VALID, business_day_cutoff: '25:00' },
    ]) {
      expect(await createTenant(recording, tenantId, input, deps)).toEqual({
        ok: false,
        error: 'invalid_input',
      });
    }
    expect(queries).toEqual([]);
    expect(await rowsAs(tenantId, sql`select id from tenants`)).toEqual([]);
  });

  it('rejects a tenant id that is not a UUID with invalid_input before any query', async () => {
    const queries: string[] = [];
    const recording = {
      query: (text: string, values?: unknown[]) => {
        queries.push(text);
        return migrator.query(text, values);
      },
    };
    expect(await createTenant(recording, 'keine-uuid', VALID, deps)).toEqual({
      ok: false,
      error: 'invalid_input',
    });
    expect(queries).toEqual([]);
  });

  it('keeps nothing when the menu cannot be written (one transaction)', async () => {
    const tenantId = randomUUID();
    const failingOnMenu = {
      query: async (text: string, values?: unknown[]) => {
        if (/insert\s+into\s+menus/i.test(text)) throw new Error('simulated failure');
        return migrator.query(text, values);
      },
    };
    await expect(createTenant(failingOnMenu, tenantId, VALID, deps)).rejects.toThrow(
      'simulated failure',
    );
    expect(await rowsAs(tenantId, sql`select id from tenants`)).toEqual([]);
    // Die Verbindung ist danach wieder frei fuer die naechste Transaktion.
    expect((await migrator.query('select 1 as ok')).rows).toEqual([{ ok: 1 }]);
  });

  // `set_config(..., true)` gilt nur bis zum Ende der Transaktion; sonst liefe die naechste Arbeit auf
  // dieser Verbindung still im Kontext des neuen Restaurants.
  it('leaves no tenant context on the migrator connection after success and after failure', async () => {
    const setting = async () =>
      (
        await migrator.query<{ v: string | null }>(
          `select current_setting('app.tenant_id', true) as v`,
        )
      ).rows[0]?.v;

    const created = await createTenant(migrator, randomUUID(), VALID, deps);
    expect(created.ok).toBe(true);
    expect(['', null]).toContain(await setting());

    const failingOnMenu = {
      query: async (text: string, values?: unknown[]) => {
        if (/insert\s+into\s+menus/i.test(text)) throw new Error('simulated failure');
        return migrator.query(text, values);
      },
    };
    await expect(createTenant(failingOnMenu, randomUUID(), VALID, deps)).rejects.toThrow(
      'simulated failure',
    );
    expect(['', null]).toContain(await setting());
  });

  it('cannot be run as the runtime role fluvo_app (no new right, 42501)', async () => {
    const app = await connectApp();
    try {
      await expect(createTenant(app, randomUUID(), VALID, deps)).rejects.toMatchObject({
        code: '42501',
      });
    } finally {
      await closeQuietly(app);
    }
  });
});

describe('createTenant — two tenants stay apart', () => {
  let migrator: DbClient;
  let tenantA: string;
  let tenantB: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    // Derselbe Name mit Absicht: unter RLS kann das System Doppelte nicht erkennen, die Trennung haengt
    // allein an der id.
    tenantA = await createOrFail(migrator, 'Testlokal Zwilling (erfunden)');
    tenantB = await createOrFail(migrator, 'Testlokal Zwilling (erfunden)');
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('as fluvo_app under A only A is visible; B by id is empty', async () => {
    expect(await rowsAs(tenantA, sql`select id from tenants`)).toEqual([{ id: tenantA }]);
    expect(await rowsAs(tenantA, sql`select id from tenants where id = ${tenantB}`)).toEqual([]);
    const menus = await rowsAs(tenantA, sql`select tenant_id from menus`);
    expect(menus).toEqual([{ tenant_id: tenantA }]);
    expect(await rowsAs(tenantA, sql`select id from menus where tenant_id = ${tenantB}`)).toEqual(
      [],
    );
  });

  it('a category created under A lands in A only and leaves B unchanged', async () => {
    const created = await withTenant(tenantA, (tx) =>
      createMenuCategory(
        tx,
        { role: 'owner', actor: OWNER_ACTOR, name: 'Vorspeisen (erfunden)' },
        deps,
      ),
    );
    expect(created.ok).toBe(true);

    const countIn = async (tenantId: string) =>
      Number((await rowsAs(tenantId, sql`select count(*)::text as n from menu_categories`))[0]?.n);
    expect(await countIn(tenantA)).toBe(1);
    expect(await countIn(tenantB)).toBe(0);
    const eventsB = await rowsAs(tenantB, sql`select type from order_events`);
    expect(eventsB).toEqual([{ type: 'tenant.created' }]);
  });

  it('a test tenant next to a real one: each sees only its own mark, never the other', async () => {
    const testTenant = await createTenant(
      migrator,
      randomUUID(),
      { ...VALID, name: 'Testlokal Probe (erfunden)', is_test: true },
      deps,
    );
    if (!testTenant.ok) throw new Error(testTenant.error);
    const marks = async (asTenant: string) =>
      rowsAs(asTenant, sql`select id, is_test from tenants order by id`);

    expect(await marks(testTenant.tenantId)).toEqual([{ id: testTenant.tenantId, is_test: true }]);
    expect(await marks(tenantA)).toEqual([{ id: tenantA, is_test: false }]);
    expect(
      await rowsAs(tenantA, sql`select is_test from tenants where id = ${testTenant.tenantId}`),
    ).toEqual([]);
    expect(
      await rowsAs(testTenant.tenantId, sql`select is_test from tenants where id = ${tenantA}`),
    ).toEqual([]);
  });

  it('each tenant sees only its own tenant.created event', async () => {
    const seenBy = async (tenantId: string) =>
      rowsAs(tenantId, sql`select tenant_id from order_events where type = 'tenant.created'`);
    expect(await seenBy(tenantA)).toEqual([{ tenant_id: tenantA }]);
    expect(await seenBy(tenantB)).toEqual([{ tenant_id: tenantB }]);
  });

  it('without a tenant context fluvo_app gets an error, never rows', async () => {
    const fresh = await connectApp();
    try {
      // Frische Verbindung: die Einstellung existiert nicht.
      await expect(fresh.query('select id from tenants')).rejects.toMatchObject({
        code: '42704',
      });
      await expect(fresh.query('select id from menus')).rejects.toMatchObject({ code: '42704' });
      // Benutzte Verbindung: der Wert ist mit dem Transaktionsende verfallen (leerer Text).
      await runAsTenant(fresh, tenantA, async () => fresh.query('select 1'));
      await expect(fresh.query('select id from tenants')).rejects.toMatchObject({
        code: '22P02',
      });
      await expect(fresh.query('select id from menus')).rejects.toMatchObject({ code: '22P02' });
    } finally {
      await closeQuietly(fresh);
    }
  });

  it('A, then B, then A over the same pool connection keep their own context', async () => {
    const seen: { pid: number; ids: string[] }[] = [];
    for (const tenantId of [tenantA, tenantB, tenantA]) {
      seen.push(
        await withTenant(tenantId, async (tx) => {
          const pid = await tx.execute<{ pid: number }>(sql`select pg_backend_pid() as pid`);
          const ids = await tx.execute<{ id: string }>(sql`select id from tenants`);
          return { pid: pid.rows[0]?.pid ?? -1, ids: ids.rows.map((r) => r.id) };
        }),
      );
    }
    expect(new Set(seen.map((s) => s.pid)).size).toBe(1);
    expect(seen.map((s) => s.ids)).toEqual([[tenantA], [tenantB], [tenantA]]);
  });

  it('refuses an id that already belongs to B (23505) and leaves B and its one menu as they were', async () => {
    const before = await rowsAs(
      tenantB,
      sql`select name, timezone, business_day_cutoff::text as cutoff from tenants`,
    );
    const menusBefore = await rowsAs(tenantB, sql`select id from menus`);
    expect(menusBefore).toHaveLength(1);

    await expect(
      createTenant(
        migrator,
        tenantB,
        {
          name: 'Testlokal Eindringling (erfunden)',
          timezone: 'Europe/Vienna',
          business_day_cutoff: '03:00',
          transfer_phone: '+49 30 23125 910',
        },
        deps,
      ),
    ).rejects.toMatchObject({ code: '23505' });

    expect(
      await rowsAs(
        tenantB,
        sql`select name, timezone, business_day_cutoff::text as cutoff from tenants`,
      ),
    ).toEqual(before);
    expect(before).toEqual([
      { name: 'Testlokal Zwilling (erfunden)', timezone: 'Europe/Berlin', cutoff: '05:30:00' },
    ]);
    expect(await rowsAs(tenantB, sql`select id from menus`)).toEqual(menusBefore);
  });

  it('FORCE row level security still holds on tenants and menus', async () => {
    const res = await migrator.query<{
      relname: string;
      relrowsecurity: boolean;
      relforcerowsecurity: boolean;
    }>(
      `select relname, relrowsecurity, relforcerowsecurity from pg_class
        where relname in ('tenants', 'menus') and relnamespace = 'public'::regnamespace
        order by relname`,
    );
    expect(res.rows).toEqual([
      { relname: 'menus', relrowsecurity: true, relforcerowsecurity: true },
      { relname: 'tenants', relrowsecurity: true, relforcerowsecurity: true },
    ]);
  });
});
