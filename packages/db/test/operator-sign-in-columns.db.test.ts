import { randomUUID } from 'node:crypto';
import {
  OPERATOR_AUDIT_ACTIONS,
  OPERATOR_CUSTOMER_AUDIT_ACTIONS,
  OPERATOR_LOGIN_NAME_PATTERN,
} from '@fluvo/schemas';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectApp, connectMigrator, type DbClient } from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';

// Konto-Spalten und Protokoll der Betreiber-Anmeldung (ADR 0071 Punkt 6, Migration nach 0055). `fluvo_operator` liest
// und legt Konten an (mit `id` aus dem Code) und ändert nur die Spalten der Anmeldung; `login_name` und `id` nie,
// löschen und leeren nie. Das Protokoll bleibt nur anfügbar; eingefügt werden nur Handlung, Konto, Weg, Kunde,
// geänderte Feldnamen und der Grund eines Endes, die Handlung aus einer festen Liste. `fluvo_app` hat weiter keinerlei Recht. Geprüft als Laufzeitrollen; den Katalog
// liest die Eigentümer-Rolle.

const OPERATOR = 'fluvo_operator';
const UPDATABLE = [
  'credentials_changed_at',
  'disabled_at',
  'locked_at',
  'password_hash',
  'totp_failures',
  'totp_last_step',
  'totp_secret_enc',
];

const freshLogin = (): string => `op.${randomUUID().slice(0, 8)}`;

async function insertAccount(
  client: DbClient,
  overrides: { id?: string; login?: string } = {},
): Promise<string> {
  const id = overrides.id ?? randomUUID();
  await client.query(
    `insert into operator_accounts (id, login_name, password_hash, totp_secret_enc, credentials_changed_at)
     values ($1, $2, 'scrypt$probe', 'v1$probe', now())`,
    [id, overrides.login ?? freshLogin()],
  );
  return id;
}

describe('operator_accounts columns', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('carry the sign-in columns with their types and nullability', async () => {
    const result = await migrator.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
      column_default: string | null;
    }>(
      `select column_name, data_type, is_nullable, column_default
         from information_schema.columns
        where table_schema = 'public' and table_name = 'operator_accounts'
        order by column_name`,
    );
    const columns = Object.fromEntries(
      result.rows.map((row) => [
        row.column_name,
        { type: row.data_type, nullable: row.is_nullable === 'YES', default: row.column_default },
      ]),
    );
    expect(columns).toMatchObject({
      id: { type: 'uuid', nullable: false },
      created_at: { type: 'timestamp with time zone', nullable: false },
      login_name: { type: 'text', nullable: false, default: null },
      password_hash: { type: 'text', nullable: false, default: null },
      totp_secret_enc: { type: 'text', nullable: false, default: null },
      totp_last_step: { type: 'bigint', nullable: true },
      totp_failures: { type: 'smallint', nullable: false, default: '0' },
      credentials_changed_at: { type: 'timestamp with time zone', nullable: false, default: null },
      locked_at: { type: 'timestamp with time zone', nullable: true },
      disabled_at: { type: 'timestamp with time zone', nullable: true },
    });
  });

  it('let fluvo_operator update exactly the sign-in columns', async () => {
    const result = await migrator.query<{ column_name: string }>(
      `select a.attname as column_name
         from pg_attribute a
        where a.attrelid = 'public.operator_accounts'::regclass and a.attnum > 0 and not a.attisdropped
          and has_column_privilege($1, a.attrelid, a.attnum, 'UPDATE')
        order by 1`,
      [OPERATOR],
    );
    expect(result.rows.map((row) => row.column_name)).toEqual(UPDATABLE);
  });

  it('checks the account name with the pattern of the schema', async () => {
    const result = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
        where c.conrelid = 'public.operator_accounts'::regclass and c.contype = 'c'`,
    );
    expect(result.rows.map((row) => row.def).join('\n')).toContain(
      `'${OPERATOR_LOGIN_NAME_PATTERN.source}'`,
    );
  });
});

describe('operator_accounts as fluvo_operator', () => {
  let operator: DbClient;

  beforeAll(async () => {
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
  });

  it('creates an account with the id from the code', async () => {
    const id = randomUUID();
    await insertAccount(operator, { id });
    const read = await operator.query(`select 1 from operator_accounts where id = $1`, [id]);
    expect(read.rowCount).toBe(1);
  });

  it('starts the code failures at 0', async () => {
    const id = await insertAccount(operator);
    const read = await operator.query<{ totp_failures: number }>(
      `select totp_failures from operator_accounts where id = $1`,
      [id],
    );
    expect(read.rows).toEqual([{ totp_failures: 0 }]);
  });

  it.each([
    ['upper case letters', 'Betrieb'],
    ['an at sign', 'betrieb@example.invalid'],
    ['two characters', 'op'],
  ])('refuses an account name with %s (SQLSTATE 23514)', async (_label, login) => {
    await expect(insertAccount(operator, { login })).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses a second account with the same name (SQLSTATE 23505)', async () => {
    const login = freshLogin();
    await insertAccount(operator, { login });
    await expect(insertAccount(operator, { login })).rejects.toMatchObject({ code: '23505' });
  });

  it('refuses negative code failures (SQLSTATE 23514)', async () => {
    const id = await insertAccount(operator);
    await expect(
      operator.query(`update operator_accounts set totp_failures = -1 where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '23514' });
  });

  // Ohne eigene Policy für UPDATE träfe ein Ändern unter erzwungenem RLS keine Zeile.
  it.each([
    ['locked_at', 'now()'],
    ['totp_failures', '3'],
    ['totp_last_step', '57000000'],
    ['credentials_changed_at', 'now()'],
    ['disabled_at', 'now()'],
    ['password_hash', `'scrypt$probe2'`],
    ['totp_secret_enc', `'v1$probe2'`],
  ])('changes %s of one account', async (column, value) => {
    const id = await insertAccount(operator);
    // Spalte und Wert kommen aus der festen Liste oben, nicht aus einer Eingabe.
    const result = await operator.query(
      `update operator_accounts set ${column} = ${value} where id = $1`,
      [id],
    );
    expect(result.rowCount).toBe(1);
  });

  it.each([
    ['login_name', `'anderes.konto'`],
    ['id', 'gen_random_uuid()'],
    ['created_at', 'now()'],
  ])('cannot change %s (SQLSTATE 42501)', async (column, value) => {
    const id = await insertAccount(operator);
    await expect(
      operator.query(`update operator_accounts set ${column} = ${value} where id = $1`, [id]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  it.each([
    ['delete', `delete from operator_accounts`],
    ['empty', `truncate operator_accounts`],
  ])('cannot %s operator accounts (SQLSTATE 42501)', async (_verb, statement) => {
    await expect(operator.query(statement)).rejects.toMatchObject({ code: '42501' });
  });
});

describe('operator_audit_log with account and way', () => {
  let operator: DbClient;
  let migrator: DbClient;
  let accountId: string;

  beforeAll(async () => {
    operator = await connectOperator();
    migrator = await connectMigrator();
    accountId = await insertAccount(operator);
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  const append = (action: string, account: string | null, via: string) =>
    operator.query(`insert into operator_audit_log (action, account_id, via) values ($1, $2, $3)`, [
      action,
      account,
      via,
    ]);

  const customerActions = new Set<string>(OPERATOR_CUSTOMER_AUDIT_ACTIONS);
  it.each(
    OPERATOR_AUDIT_ACTIONS.filter(
      (a) => a !== 'operator.sign_in_unknown_login' && !customerActions.has(a),
    ),
  )('accepts %s with an account', async (action) => {
    await append(action, accountId, 'web');
  });

  it('accepts an unknown login without an account', async () => {
    await append('operator.sign_in_unknown_login', null, 'web');
  });

  it.each([
    ['a name outside the list', 'probe.0f3a9c'],
    ['a handling of a later slice', 'operator.price_list_changed'],
  ])('refuses %s (SQLSTATE 23514)', async (_label, action) => {
    await expect(append(action, accountId, 'web')).rejects.toMatchObject({ code: '23514' });
  });

  it('refuses an unknown login that names an account (SQLSTATE 23514)', async () => {
    await expect(append('operator.sign_in_unknown_login', accountId, 'web')).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('refuses another handling without an account (SQLSTATE 23514)', async () => {
    await expect(append('operator.signed_in', null, 'web')).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('refuses an unknown way (SQLSTATE 23514)', async () => {
    await expect(append('operator.signed_in', accountId, 'api')).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('refuses an account that does not exist (SQLSTATE 23503)', async () => {
    await expect(append('operator.signed_in', randomUUID(), 'web')).rejects.toMatchObject({
      code: '23503',
    });
  });

  it('refuses an entry without a way (SQLSTATE 23502)', async () => {
    await expect(
      operator.query(`insert into operator_audit_log (action, account_id) values ($1, $2)`, [
        'operator.signed_in',
        accountId,
      ]),
    ).rejects.toMatchObject({ code: '23502' });
  });

  it('stays append-only: no change, no delete', async () => {
    await append('operator.signed_out', accountId, 'web');
    await expect(
      operator.query(`update operator_audit_log set via = 'web' where account_id = $1`, [
        accountId,
      ]),
    ).rejects.toMatchObject({ code: '42501' });
    await expect(
      operator.query(`delete from operator_audit_log where account_id = $1`, [accountId]),
    ).rejects.toMatchObject({ code: '42501' });
  });

  // Eine Definition der Liste: Der CHECK der Datenbank nennt genau die Handlungen des Schemas.
  it('checks exactly the list of the schema', async () => {
    const result = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
        where c.conrelid = 'public.operator_audit_log'::regclass and c.contype = 'c'
          and pg_get_constraintdef(c.oid) like '%operator.signed_in%'`,
    );
    expect(result.rows).toHaveLength(1);
    const listed = [...(result.rows[0]?.def ?? '').matchAll(/'([^']+)'/g)].map((m) => m[1]);
    expect([...new Set(listed)].sort()).toEqual([...OPERATOR_AUDIT_ACTIONS].sort());
  });

  it('lets fluvo_operator insert only action, account, way, customer, changed fields and end reason', async () => {
    const result = await migrator.query<{ column_name: string }>(
      `select a.attname as column_name
         from pg_attribute a
        where a.attrelid = 'public.operator_audit_log'::regclass and a.attnum > 0 and not a.attisdropped
          and has_column_privilege($1, a.attrelid, a.attnum, 'INSERT')
        order by 1`,
      [OPERATOR],
    );
    expect(result.rows.map((row) => row.column_name)).toEqual([
      'account_id',
      'action',
      'changed_fields',
      'customer_tenant_id',
      'end_reason',
      'via',
    ]);
  });
});

// Vertrag und Rechnungsdaten nennen den Kunden, die Kennung seines Restaurants (ADR 0069, Nachtrag 2026-12-10); alle
// übrigen Handlungen nie. Kein Fremdschlüssel: Das Protokoll bleibt, auch wenn das Restaurant verschwindet.
describe('operator_audit_log with a customer', () => {
  let operator: DbClient;
  let migrator: DbClient;
  let accountId: string;
  const customer = randomUUID();

  beforeAll(async () => {
    operator = await connectOperator();
    migrator = await connectMigrator();
    accountId = await insertAccount(operator);
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  // Die Änderung der Rechnungsdaten nennt zusätzlich die geänderten Felder (ADR 0071, Nachtrag 2026-12-16); wie die
  // Regel dafür greift, prüft operator-changed-fields.db.test.ts.
  const append = (action: string, customerTenantId: string | null) =>
    action === 'operator.billing_details_changed'
      ? operator.query(
          `insert into operator_audit_log (action, account_id, via, customer_tenant_id, changed_fields)
           values ($1, $2, 'web', $3, array['city'])`,
          [action, accountId, customerTenantId],
        )
      : operator.query(
          `insert into operator_audit_log (action, account_id, via, customer_tenant_id)
           values ($1, $2, 'web', $3)`,
          [action, accountId, customerTenantId],
        );

  it.each(OPERATOR_CUSTOMER_AUDIT_ACTIONS)(
    'accepts %s with a customer and reads it back',
    async (action) => {
      await append(action, customer);
      const read = await operator.query<{ customer_tenant_id: string }>(
        `select customer_tenant_id from operator_audit_log
          where account_id = $1 and action = $2`,
        [accountId, action],
      );
      expect(read.rows).toEqual([{ customer_tenant_id: customer }]);
    },
  );

  it('accepts the price list change without a customer', async () => {
    await append('operator.price_list_versioned', null);
  });

  it.each(OPERATOR_CUSTOMER_AUDIT_ACTIONS)(
    'refuses %s without a customer (SQLSTATE 23514)',
    async (action) => {
      await expect(append(action, null)).rejects.toMatchObject({ code: '23514' });
    },
  );

  it.each(['operator.price_list_versioned', 'operator.signed_in'])(
    'refuses %s with a customer (SQLSTATE 23514)',
    async (action) => {
      await expect(append(action, customer)).rejects.toMatchObject({ code: '23514' });
    },
  );

  it('refuses a handling outside the list (SQLSTATE 23514)', async () => {
    await expect(append('operator.contract_changed', customer)).rejects.toMatchObject({
      code: '23514',
    });
  });

  it('has no foreign key on the customer', async () => {
    const result = await migrator.query<{ def: string }>(
      `select pg_get_constraintdef(c.oid) as def
         from pg_constraint c
        where c.conrelid = 'public.operator_audit_log'::regclass and c.contype = 'f'`,
    );
    expect(result.rows.map((row) => row.def).join('\n')).not.toContain('customer_tenant_id');
  });
});

describe('fluvo_app and the operator sign-in', () => {
  let app: DbClient;

  beforeAll(async () => {
    app = await connectApp();
  });

  afterAll(async () => {
    await closeQuietly(app);
  });

  it('cannot change an operator account (SQLSTATE 42501)', async () => {
    await expect(app.query(`update operator_accounts set locked_at = null`)).rejects.toMatchObject({
      code: '42501',
    });
  });

  it('cannot read the sign-in columns (SQLSTATE 42501)', async () => {
    await expect(
      app.query(`select password_hash, totp_secret_enc from operator_accounts limit 1`),
    ).rejects.toMatchObject({ code: '42501' });
  });
});
