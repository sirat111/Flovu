import type { Client } from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { connectApp, connectMigrator, closeQuietly } from './helpers/db-clients.js';
import {
  seedEventDispatch,
  seedOrderEvent,
  seedTenant,
  type SeededTenant,
} from './helpers/seed.js';

// Outbox `event_dispatch` als Warteschlange des Verteilers (ADR 0056, Migration 0035), gegen echtes
// PostgreSQL als Laufzeitrolle `fluvo_app` (nie Eigentuemer, sonst greift RLS nicht):
//  - Fehlerbuchfuehrung: `attempts`, `last_error_code`, `next_attempt_at`; `status` nur
//    `pending | dispatched | failed`.
//  - Scan ueber alle Tenants ohne BYPASSRLS: Bei transaktionslokal gesetztem `app.dispatch_scan = 'on'`
//    sind die `pending`-Zeilen aller Tenants lesbar — nur lesbar, nie aenderbar, und nie erledigte
//    oder gescheiterte Zeilen. Ohne Scan und ohne Tenant: keine Zeile. Unter Tenant-Kontext aendert
//    der Scan nichts (gleiche Regel wie beim Token-Lookup, Migration 0010).
//  - Partieller Index fuer den Scan auf die offenen Zeilen.
// Seeds als `fluvo_migrator` unter dem Tenant-Kontext der Zeile; erfundene Testdaten.

function pgCode(error: unknown): string | undefined {
  return typeof error === 'object' &&
    error !== null &&
    'code' in error &&
    typeof error.code === 'string'
    ? error.code
    : undefined;
}

interface Context {
  readonly tenantId?: string;
  readonly scan?: string;
}

// Fuehrt `fn` auf einer frischen `fluvo_app`-Verbindung in einer Transaktion aus, mit den
// angegebenen transaktionslokalen Variablen, und rollt danach zurueck (kein Rest im Pool, keine
// bleibende Aenderung).
async function inAppContext<T>(ctx: Context, fn: (c: Client) => Promise<T>): Promise<T> {
  const fresh = await connectApp();
  try {
    await fresh.query('begin');
    try {
      if (ctx.tenantId !== undefined) {
        await fresh.query(`select set_config('app.tenant_id', $1, true)`, [ctx.tenantId]);
      }
      if (ctx.scan !== undefined) {
        await fresh.query(`select set_config('app.dispatch_scan', $1, true)`, [ctx.scan]);
      }
      return await fn(fresh);
    } finally {
      await fresh.query('rollback').catch(() => {});
    }
  } finally {
    await fresh.end().catch(() => {});
  }
}

interface DispatchRow {
  readonly tenant_id: string;
  readonly event_id: string;
  readonly status: string;
}

async function selectDispatch(c: Client): Promise<DispatchRow[]> {
  const res = await c.query<DispatchRow>(`select tenant_id, event_id, status from event_dispatch`);
  return res.rows;
}

// Liest eine Zeile als Eigentuemer unter ihrem eigenen Tenant-Kontext — der unbestechliche Blick
// auf den Zustand nach einem Schreibversuch der Laufzeitrolle.
async function ownerStatus(
  migrator: Client,
  tenantId: string,
  eventId: string,
): Promise<string | undefined> {
  await migrator.query('begin');
  try {
    await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenantId]);
    const res = await migrator.query<{ status: string }>(
      `select status from event_dispatch where tenant_id = $1 and event_id = $2`,
      [tenantId, eventId],
    );
    return res.rows[0]?.status;
  } finally {
    await migrator.query('rollback').catch(() => {});
  }
}

async function seedEvent(migrator: Client, tenantId: string): Promise<string> {
  return seedOrderEvent(migrator, tenantId, {
    orderId: null,
    type: 'consent.recorded',
    actor: 'system',
  });
}

interface TenantRows {
  readonly pending: string;
  readonly dispatched: string;
  readonly failed: string;
  // Ein Ereignis ohne Outbox-Zeile, fuer Einfuege-Versuche.
  readonly undispatched: string;
}

describe('event_dispatch outbox: columns, status and scan policy (fluvo_app)', () => {
  let migrator: Client;
  let tenantA: SeededTenant;
  let tenantB: SeededTenant;
  let rowsA: TenantRows;
  let rowsB: TenantRows;

  async function seedRows(tenantId: string): Promise<TenantRows> {
    const pending = await seedEvent(migrator, tenantId);
    const dispatched = await seedEvent(migrator, tenantId);
    const failed = await seedEvent(migrator, tenantId);
    const undispatched = await seedEvent(migrator, tenantId);
    await seedEventDispatch(migrator, tenantId, pending, 'pending');
    await seedEventDispatch(migrator, tenantId, dispatched, 'dispatched');
    await seedEventDispatch(migrator, tenantId, failed, 'failed');
    return { pending, dispatched, failed, undispatched };
  }

  function mine(rows: readonly DispatchRow[]): DispatchRow[] {
    const ids = new Set([
      rowsA.pending,
      rowsA.dispatched,
      rowsA.failed,
      rowsB.pending,
      rowsB.dispatched,
      rowsB.failed,
    ]);
    return rows.filter((r) => ids.has(r.event_id));
  }

  beforeAll(async () => {
    migrator = await connectMigrator();
    tenantA = await seedTenant(migrator, { name: 'Test-Pizzeria A (erfunden)' });
    tenantB = await seedTenant(migrator, { name: 'Test-Pizzeria B (erfunden)' });
    rowsA = await seedRows(tenantA.id);
    rowsB = await seedRows(tenantB.id);
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  describe('bookkeeping columns and status', () => {
    it('has attempts (int, not null, default 0), last_error_code (text, nullable) and next_attempt_at (timestamptz, nullable)', async () => {
      const res = await migrator.query<{
        column_name: string;
        data_type: string;
        is_nullable: string;
        column_default: string | null;
      }>(
        `select column_name, data_type, is_nullable, column_default
           from information_schema.columns
          where table_schema = 'public' and table_name = 'event_dispatch'
            and column_name in ('attempts', 'last_error_code', 'next_attempt_at')
          order by column_name`,
      );
      expect(res.rows).toEqual([
        { column_name: 'attempts', data_type: 'integer', is_nullable: 'NO', column_default: '0' },
        {
          column_name: 'last_error_code',
          data_type: 'text',
          is_nullable: 'YES',
          column_default: null,
        },
        {
          column_name: 'next_attempt_at',
          data_type: 'timestamp with time zone',
          is_nullable: 'YES',
          column_default: null,
        },
      ]);
    });

    it('a new outbox row written by fluvo_app starts with attempts 0 and no error or retry time', async () => {
      const row = await inAppContext({ tenantId: tenantA.id }, async (c) => {
        const res = await c.query<{
          status: string;
          attempts: number;
          last_error_code: string | null;
          next_attempt_at: Date | null;
        }>(
          `insert into event_dispatch (tenant_id, event_id) values ($1, $2)
           returning status, attempts, last_error_code, next_attempt_at`,
          [tenantA.id, rowsA.undispatched],
        );
        return res.rows[0];
      });
      expect(row).toEqual({
        status: 'pending',
        attempts: 0,
        last_error_code: null,
        next_attempt_at: null,
      });
    });

    it.each(['pending', 'dispatched', 'failed'])(
      'accepts status %s from fluvo_app',
      async (status) => {
        const count = await inAppContext({ tenantId: tenantA.id }, async (c) => {
          const res = await c.query(
            `insert into event_dispatch (tenant_id, event_id, status) values ($1, $2, $3)`,
            [tenantA.id, rowsA.undispatched, status],
          );
          return res.rowCount;
        });
        expect(count).toBe(1);
      },
    );

    it.each(['done', 'processing', ''])(
      'rejects status %j outside pending | dispatched | failed (check violation 23514)',
      async (status) => {
        const code = await inAppContext({ tenantId: tenantA.id }, async (c) => {
          try {
            await c.query(
              `insert into event_dispatch (tenant_id, event_id, status) values ($1, $2, $3)`,
              [tenantA.id, rowsA.undispatched, status],
            );
            return undefined;
          } catch (error) {
            return pgCode(error);
          }
        });
        expect(code).toBe('23514');
      },
    );

    it('rejects an UPDATE to a status outside the three values (check violation 23514)', async () => {
      const code = await inAppContext({ tenantId: tenantA.id }, async (c) => {
        try {
          await c.query(`update event_dispatch set status = 'done' where event_id = $1`, [
            rowsA.pending,
          ]);
          return undefined;
        } catch (error) {
          return pgCode(error);
        }
      });
      expect(code).toBe('23514');
    });
    it.each(['handler_failed', 'timeout', 'pg.40P01', 'printing:not_found'])(
      'accepts the error code %j (code or class only)',
      async (errorCode) => {
        const count = await inAppContext({ tenantId: tenantA.id }, async (c) => {
          const res = await c.query(
            `update event_dispatch set last_error_code = $1 where event_id = $2`,
            [errorCode, rowsA.pending],
          );
          return res.rowCount;
        });
        expect(count).toBe(1);
      },
    );

    // Der Scan zeigt offene Zeilen aller Tenants. Ein Freitext im Fehlercode waere dort fuer jeden
    // Tenant lesbar, deshalb laesst die Datenbank nur kurze Codes zu (Regel 8).
    it.each(['Kunde Erika Beispiel nicht erreichbar', 'a'.repeat(65), 'fehler\nzeile', ''])(
      'rejects the error code %j that is no short code (check violation 23514)',
      async (errorCode) => {
        const code = await inAppContext({ tenantId: tenantA.id }, async (c) => {
          try {
            await c.query(`update event_dispatch set last_error_code = $1 where event_id = $2`, [
              errorCode,
              rowsA.pending,
            ]);
            return undefined;
          } catch (error) {
            return pgCode(error);
          }
        });
        expect(code).toBe('23514');
      },
    );
  });

  describe('scan across tenants (app.dispatch_scan)', () => {
    it('with the scan on and no tenant set, fluvo_app sees the pending rows of A and B', async () => {
      const rows = await inAppContext({ scan: 'on' }, selectDispatch);
      const ids = new Set(mine(rows).map((r) => r.event_id));
      expect(ids).toEqual(new Set([rowsA.pending, rowsB.pending]));
    });

    it('with the scan on, no dispatched or failed row of any tenant is visible', async () => {
      const rows = await inAppContext({ scan: 'on' }, selectDispatch);
      expect(rows.length).toBeGreaterThan(0);
      expect(rows.every((r) => r.status === 'pending')).toBe(true);
      const ids = rows.map((r) => r.event_id);
      for (const hidden of [rowsA.dispatched, rowsA.failed, rowsB.dispatched, rowsB.failed]) {
        expect(ids).not.toContain(hidden);
      }
    });

    it('the scan lists the tenants with open work, including A and B', async () => {
      const tenants = await inAppContext({ scan: 'on' }, async (c) => {
        const res = await c.query<{ tenant_id: string }>(
          `select distinct tenant_id from event_dispatch where status = 'pending'`,
        );
        return res.rows.map((r) => r.tenant_id);
      });
      expect(tenants).toEqual(expect.arrayContaining([tenantA.id, tenantB.id]));
    });

    it('the scan policy exists on event_dispatch and is limited to SELECT', async () => {
      const res = await migrator.query<{ polcmd: string; polpermissive: boolean }>(
        `select polcmd, polpermissive from pg_policy
          where polrelid = 'public.event_dispatch'::regclass and polname = 'dispatch_scan'`,
      );
      expect(res.rows).toEqual([{ polcmd: 'r', polpermissive: true }]);
    });
  });

  describe('without scan and without tenant nothing is visible', () => {
    it('a fresh connection with neither variable set fails loudly and returns no row (42704)', async () => {
      const outcome = await inAppContext({}, async (c) => {
        try {
          return { rows: await selectDispatch(c), code: undefined };
        } catch (error) {
          return { rows: undefined, code: pgCode(error) };
        }
      });
      expect(outcome.rows).toBeUndefined();
      expect(outcome.code).toBe('42704');
    });

    it.each(['off', '', 'true', 'ON', ' on '])(
      'a scan value other than "on" (%j) does not open the scan — no row (42704)',
      async (value) => {
        const outcome = await inAppContext({ scan: value }, async (c) => {
          try {
            return { rows: await selectDispatch(c), code: undefined };
          } catch (error) {
            return { rows: undefined, code: pgCode(error) };
          }
        });
        expect(outcome.rows).toBeUndefined();
        expect(outcome.code).toBe('42704');
      },
    );

    it('the scan is transaction-local: the next transaction on the same connection sees no row', async () => {
      const used = await connectApp();
      try {
        await used.query('begin');
        await used.query(`select set_config('app.dispatch_scan', 'on', true)`);
        await used.query('commit');
        let rows: DispatchRow[] | undefined;
        let code: string | undefined;
        try {
          rows = await selectDispatch(used);
        } catch (error) {
          code = pgCode(error);
        }
        expect(rows).toBeUndefined();
        // app.tenant_id wurde auf dieser Verbindung nie gesetzt.
        expect(code).toBe('42704');
      } finally {
        await used.end().catch(() => {});
      }
    });
  });

  describe('tenant context is unaffected by the scan, and the scan is read-only', () => {
    it('under tenant A, fluvo_app sees all of A (any status) and nothing of B', async () => {
      const rows = mine(await inAppContext({ tenantId: tenantA.id }, selectDispatch));
      expect(new Set(rows.map((r) => r.event_id))).toEqual(
        new Set([rowsA.pending, rowsA.dispatched, rowsA.failed]),
      );
      expect(rows.every((r) => r.tenant_id === tenantA.id)).toBe(true);
    });

    it('under tenant A, additionally switching the scan on reveals nothing of B', async () => {
      const rows = mine(await inAppContext({ tenantId: tenantA.id, scan: 'on' }, selectDispatch));
      expect(new Set(rows.map((r) => r.event_id))).toEqual(
        new Set([rowsA.pending, rowsA.dispatched, rowsA.failed]),
      );
      expect(rows.map((r) => r.tenant_id)).not.toContain(tenantB.id);
    });

    it("with the scan on, an UPDATE of B's pending row changes nothing", async () => {
      const rowCount = await inAppContext({ scan: 'on' }, async (c) => {
        try {
          const res = await c.query(
            `update event_dispatch set status = 'dispatched', dispatched_at = now()
              where event_id = $1`,
            [rowsB.pending],
          );
          return res.rowCount ?? 0;
        } catch {
          // Abgelehnt ist ebenso richtig wie 0 Zeilen; massgeblich ist der Zustand danach.
          return 0;
        }
      });
      expect(rowCount).toBe(0);
      expect(await ownerStatus(migrator, tenantB.id, rowsB.pending)).toBe('pending');
    });

    it("with the scan on, inserting an outbox row for B's event is rejected", async () => {
      const inserted = await inAppContext({ scan: 'on' }, async (c) => {
        try {
          const res = await c.query(
            `insert into event_dispatch (tenant_id, event_id) values ($1, $2)`,
            [tenantB.id, rowsB.undispatched],
          );
          return res.rowCount ?? 0;
        } catch {
          // Abgelehnt ist die erwartete Antwort; der Zustand danach wird unten geprueft.
          return 0;
        }
      });
      expect(inserted).toBe(0);
      expect(await ownerStatus(migrator, tenantB.id, rowsB.undispatched)).toBeUndefined();
    });

    it("under tenant A with the scan on, an UPDATE of B's pending row affects 0 rows", async () => {
      const rowCount = await inAppContext({ tenantId: tenantA.id, scan: 'on' }, async (c) => {
        const res = await c.query(
          `update event_dispatch set status = 'dispatched' where event_id = $1`,
          [rowsB.pending],
        );
        return res.rowCount;
      });
      expect(rowCount).toBe(0);
      expect(await ownerStatus(migrator, tenantB.id, rowsB.pending)).toBe('pending');
    });
    it('with the scan on, the order events of another tenant stay unreadable (42704)', async () => {
      const code = await inAppContext({ scan: 'on' }, async (c) => {
        try {
          await c.query(`select id from order_events where id = $1`, [rowsB.pending]);
          return undefined;
        } catch (error) {
          return pgCode(error);
        }
      });
      expect(code).toBe('42704');
    });

    it("under tenant A, moving A's row to tenant B is rejected", async () => {
      const code = await inAppContext({ tenantId: tenantA.id }, async (c) => {
        try {
          await c.query(`update event_dispatch set tenant_id = $1 where event_id = $2`, [
            tenantB.id,
            rowsA.pending,
          ]);
          return undefined;
        } catch (error) {
          return pgCode(error);
        }
      });
      // 42501: WITH CHECK der Tenant-Policy; 23503: der zusammengesetzte Fremdschluessel.
      expect(['42501', '23503']).toContain(code);
      expect(await ownerStatus(migrator, tenantA.id, rowsA.pending)).toBe('pending');
    });
  });

  describe('partial index for the scan', () => {
    it('event_dispatch has an index on (tenant_id) restricted to pending rows', async () => {
      const res = await migrator.query<{ columns: string[]; predicate: string | null }>(
        `select array(
                  select a.attname::text
                    from unnest(i.indkey) with ordinality as k(attnum, ord)
                    join pg_attribute a on a.attrelid = i.indrelid and a.attnum = k.attnum
                   order by k.ord
                ) as columns,
                pg_get_expr(i.indpred, i.indrelid) as predicate
           from pg_index i
          where i.indrelid = 'public.event_dispatch'::regclass`,
      );
      expect(res.rows).toContainEqual({
        columns: ['tenant_id'],
        predicate: "(status = 'pending'::text)",
      });
    });
  });
});
