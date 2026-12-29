import { randomUUID } from 'node:crypto';
import { pgError } from '@fluvo/db';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  type DbClient,
  runAsTenant,
} from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import {
  seedEventDispatch,
  seedOrder,
  seedOrderEvent,
  seedOrderItem,
  seedOrderRevision,
  seedTenant,
  type SeededTenant,
} from './helpers/seed.js';

// Nachweise lassen sich mit keiner Rolle der Software aendern, loeschen oder leeren, auch nicht mit der Eigentuemerin
// `fluvo_migrator` (Regel 7, ADR 0069). Bei den Rollen des Betriebs fehlt das Recht (42501). Bei der Eigentuemerin
// lehnt ein Trigger je Tabelle ab (23001): Ihr das Recht zu entziehen, liesse jedes Anfuegen in einer Tabelle mit
// Verweis dorthin scheitern, denn PostgreSQL prueft Verweise mit ihren Rechten. Nur auf Protokoll, Preisliste und
// Vertraege des Betreibers verweist niemand; dort ist auch ihr das Recht entzogen.
//
// Diese Datei meldet sich auch als `fluvo_operator` an und laeuft deshalb nach den uebrigen DB-Tests: Ein versuchtes
// Leeren sperrt die Tabelle kurz ganz und braechte parallele Tests sonst ins Stocken.
//
// Jeder Versuch laeuft in einer Transaktion, die danach verworfen wird: Fehlt der Schutz, wird der Test rot, aber keine
// Zeile veraendert. Die Tabellennamen kommen aus dieser Liste, nie aus Eingaben.

// Tabelle → eine Spalte, die der Aenderungsversuch auf sich selbst setzt.
const APPEND_ONLY_BY_TRIGGER = {
  order_events: 'tenant_id',
  order_revisions: 'tenant_id',
  order_items: 'tenant_id',
  order_combo_groups: 'tenant_id',
  order_collections: 'tenant_id',
  cash_settlements: 'tenant_id',
  cash_settlement_confirmations: 'tenant_id',
  business_day_closings: 'tenant_id',
  business_day_reopenings: 'tenant_id',
  deletion_log: 'tenant_id',
} as const;

const APPEND_ONLY_BY_REVOKED_RIGHT = {
  operator_audit_log: 'action',
  operator_price_list_versions: 'valid_from',
  operator_contract_versions: 'tenant_id',
} as const;

const APPEND_ONLY: Readonly<Record<string, string>> = {
  ...APPEND_ONLY_BY_TRIGGER,
  ...APPEND_ONLY_BY_REVOKED_RIGHT,
};

const REFUSED_BY_TRIGGER = { update: '23001', delete: '23001', truncate: '23001' };
const RIGHT_MISSING = { update: '42501', delete: '42501', truncate: '42501' };

let migrator: DbClient;
let app: DbClient;
let operator: DbClient;
let tenant: SeededTenant;

interface Answer {
  readonly code: string | undefined;
  readonly message: string;
}

async function answerTo(client: DbClient, statement: string): Promise<Answer> {
  await client.query('begin');
  try {
    await client.query(`select set_config('app.tenant_id', $1, true)`, [tenant.id]);
    await client.query(statement);
    return { code: undefined, message: 'no error' };
  } catch (error) {
    return { code: pgError(error).code, message: error instanceof Error ? error.message : '' };
  } finally {
    await client.query('rollback');
  }
}

async function codeIn(client: DbClient, statement: string): Promise<string> {
  const { code, message } = await answerTo(client, statement);
  return code ?? message;
}

// `cascade`: Eine Tabelle mit Verweisen darauf wiese das Leeren sonst schon deshalb ab, nicht wegen des Schutzes.
async function attempts(client: DbClient, table: string, column: string): Promise<object> {
  return {
    update: await codeIn(client, `update ${table} set ${column} = ${column}`),
    delete: await codeIn(client, `delete from ${table}`),
    truncate: await codeIn(client, `truncate ${table} cascade`),
  };
}

beforeAll(async () => {
  migrator = await connectMigrator();
  app = await connectApp();
  operator = await connectOperator();
  tenant = await seedTenant(migrator, { name: 'Test-Pizzeria Nachweise (erfunden)' });
});

afterAll(async () => {
  await closeQuietly(migrator);
  await closeQuietly(app);
  await closeQuietly(operator);
});

describe('evidence tables refuse update, delete and truncate', () => {
  it.each(Object.entries(APPEND_ONLY_BY_TRIGGER))(
    '%s: even for its owner, by a trigger (SQLSTATE 23001)',
    async (table, column) => {
      expect(await attempts(migrator, table, column)).toEqual(REFUSED_BY_TRIGGER);
    },
  );

  it.each(Object.entries(APPEND_ONLY_BY_REVOKED_RIGHT))(
    '%s: even for its owner, by a missing right (SQLSTATE 42501)',
    async (table, column) => {
      expect(await attempts(migrator, table, column)).toEqual(RIGHT_MISSING);
    },
  );

  it.each(Object.entries(APPEND_ONLY))(
    '%s: for fluvo_app and fluvo_operator by a missing right (SQLSTATE 42501)',
    async (table, column) => {
      expect({
        app: await attempts(app, table, column),
        operator: await attempts(operator, table, column),
      }).toEqual({ app: RIGHT_MISSING, operator: RIGHT_MISSING });
    },
  );

  // `cascade` erreicht auch verweisende Tabellen: Erst der Name in der Meldung zeigt, dass der eigene Trigger abgelehnt
  // hat und nicht der einer Tabelle dahinter.
  it.each(Object.keys(APPEND_ONLY_BY_TRIGGER))(
    '%s: emptying it is refused by its own trigger',
    async (table) => {
      expect(await answerTo(migrator, `truncate ${table} cascade`)).toEqual({
        code: '23001',
        message: `${table} is append-only: TRUNCATE refused`,
      });
    },
  );

  it('emptying a table that evidence refers to is refused as well (SQLSTATE 23001)', async () => {
    expect(await codeIn(migrator, 'truncate orders cascade')).toBe('23001');
    expect(await codeIn(migrator, 'truncate tenants cascade')).toBe('23001');
  });

  it('names the table and the operation, never a value', async () => {
    await migrator.query('begin');
    try {
      await migrator.query(`select set_config('app.tenant_id', $1, true)`, [tenant.id]);
      await expect(migrator.query('delete from deletion_log')).rejects.toMatchObject({
        code: '23001',
        message: 'deletion_log is append-only: DELETE refused',
        detail: undefined,
      });
    } finally {
      await migrator.query('rollback');
    }
  });
});

describe('the list of evidence tables is complete', () => {
  // Darf eine Rolle des Betriebs in eine Tabelle nur anfuegen, ist sie ein Nachweis und gehoert auf die Liste oben.
  it('every table a runtime role may only append to is on the list', async () => {
    const res = await migrator.query<{ relname: string }>(
      `select c.relname::text as relname
         from pg_class c
        where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'p')
          and exists (
            select 1 from unnest($1::text[]) as role
             where has_any_column_privilege(role, c.oid, 'INSERT')
               and not has_any_column_privilege(role, c.oid, 'UPDATE')
               and not has_table_privilege(role, c.oid, 'DELETE'))
        order by 1`,
      [['fluvo_app', 'fluvo_operator']],
    );
    expect(res.rows.map((row) => row.relname)).toEqual(Object.keys(APPEND_ONLY).sort());
  });

  it('no table refers to one whose owner lost the right, otherwise appending there would fail', async () => {
    const res = await migrator.query(
      `select conname from pg_constraint
        where contype = 'f' and confrelid = any($1::regclass[])`,
      [Object.keys(APPEND_ONLY_BY_REVOKED_RIGHT)],
    );
    expect(res.rows).toEqual([]);
  });
});

describe('appending to evidence and referring to it keeps working', () => {
  it('for the owner and for fluvo_app', async () => {
    const order = await seedOrder(migrator, tenant.id, randomUUID());
    await seedOrderRevision(migrator, tenant.id, order, 1);
    await seedOrderItem(migrator, tenant.id, order);
    const event = await seedOrderEvent(migrator, tenant.id, {
      orderId: null,
      type: 'consent.recorded',
      actor: 'system',
    });
    await seedEventDispatch(migrator, tenant.id, event);
    // Verweise auf geschuetzte Zeilen, angelegt mit der Laufzeitrolle: Notiz → Position, Zustellung → Ereignis.
    await runAsTenant(app, tenant.id, async () => {
      await app.query(
        `insert into order_item_notes (tenant_id, order_id, revision, position_no, note)
         values ($1, $2, 1, 1, 'ohne Salz (erfunden)')`,
        [tenant.id, order],
      );
      const added = await app.query<{ id: string }>(
        `insert into order_events (tenant_id, type, actor) values ($1, 'consent.recorded', 'system') returning id`,
        [tenant.id],
      );
      await app.query(`insert into event_dispatch (tenant_id, event_id) values ($1, $2)`, [
        tenant.id,
        added.rows[0]?.id,
      ]);
    });

    const events = await runAsTenant(app, tenant.id, () =>
      app.query<{ n: number }>('select count(*)::int as n from order_events'),
    );
    expect(events.rows).toEqual([{ n: 2 }]);
  });
});
