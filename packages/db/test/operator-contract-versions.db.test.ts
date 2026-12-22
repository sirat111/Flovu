import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  CONTRACT_INSERT_COLUMNS,
  CONTRACT_TABLE,
  contractTerms,
  insertContractRow,
  storedContractRows,
} from './helpers/contract.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { asCustomer, newCustomer } from './helpers/operator-customers.js';

// Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22): Fassungen, die `fluvo_operator` nur anfügt, gebunden an den Kunden
// seiner Transaktion (`app.operator_customer_id`). Niemand ändert, löscht oder leert sie; `fluvo_app` hat kein Recht.
// Hier entscheidet allein die Datenbank, ohne die Funktionen darüber. Alle Beträge sind erfunden.

const OPERATOR_ROLE = 'fluvo_operator';
// So gibt PostgreSQL die Bindung an den Kunden der Transaktion wieder.
const CUSTOMER_EXPR = `(tenant_id = (current_setting('app.operator_customer_id'::text))::uuid)`;
// 42704, solange die Einstellung auf der Verbindung nie gesetzt war; 22P02, wenn sie nach einer Transaktion leer
// zurückbleibt. In beiden Fällen wird nichts geschrieben.
const NEVER_SET = '42704';
const LEFT_EMPTY = '22P02';

describe('operator_contract_versions in the catalogue', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Je Modul eine Preisspalte, leer heißt nicht gebucht; die Basis ist immer gebucht.
  it('carries exactly the decided columns', async () => {
    const result = await migrator.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `select column_name, data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = $1 order by column_name`,
      [CONTRACT_TABLE],
    );
    const column = (name: string, type: string, nullable: boolean) => ({
      column_name: name,
      data_type: type,
      is_nullable: nullable ? 'YES' : 'NO',
    });
    expect(result.rows).toEqual(
      [
        column('tenant_id', 'uuid', false),
        column('version_no', 'integer', false),
        column('created_at', 'timestamp with time zone', false),
        column('valid_from', 'date', false),
        column('status', 'text', false),
        column('commission_rate_bp', 'integer', false),
        column('setup_fee_cents', 'integer', false),
        column('minimum_cents', 'integer', true),
        column('base_price_cents', 'integer', false),
        column('kitchen_price_cents', 'integer', true),
        column('kitchen_station_price_cents', 'integer', true),
        column('kitchen_station_count', 'integer', true),
        column('driver_price_cents', 'integer', true),
        column('website_price_cents', 'integer', true),
        column('phone_ai_price_cents', 'integer', true),
        column('whatsapp_price_cents', 'integer', true),
      ].sort((a, b) => (a.column_name < b.column_name ? -1 : 1)),
    );
  });

  // Je Kunde eine laufende Nummer. Der Verweis geht auf das Verzeichnis, nicht auf `tenants`: Die Fassungen überleben das
  // Löschen des Restaurants. Ohne Zusatz für Löschen oder Ändern.
  it('has customer and number as key and refers to the directory only', async () => {
    const result = await migrator.query<{ contype: string; def: string }>(
      `select c.contype, pg_get_constraintdef(c.oid) as def from pg_constraint c
        where c.conrelid = to_regclass($1) and c.contype in ('p', 'f', 'u')
        order by c.contype`,
      [`public.${CONTRACT_TABLE}`],
    );
    expect(result.rows).toEqual([
      { contype: 'f', def: 'FOREIGN KEY (tenant_id) REFERENCES tenant_directory(tenant_id)' },
      { contype: 'p', def: 'PRIMARY KEY (tenant_id, version_no)' },
    ]);
  });

  it('has row level security enabled and forced', async () => {
    const result = await migrator.query<{ enabled: boolean; forced: boolean }>(
      `select relrowsecurity as enabled, relforcerowsecurity as forced from pg_class
        where oid = to_regclass($1)`,
      [`public.${CONTRACT_TABLE}`],
    );
    expect(result.rows).toEqual([{ enabled: true, forced: true }]);
  });

  // Lesen über alle Kunden, Anfügen nur für den Kunden der Transaktion; keine weitere Policy, für keine Rolle.
  it('has exactly two policies, both for fluvo_operator only', async () => {
    const result = await migrator.query(
      `select p.polname, p.polcmd::text as command, p.polpermissive as permissive,
              array(select r.rolname::text from pg_roles r where r.oid = any(p.polroles) order by 1) as roles,
              0 = any(p.polroles) as for_public,
              pg_get_expr(p.polqual, p.polrelid) as using_expr,
              pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
         from pg_policy p
        where p.polrelid = to_regclass($1)
        order by p.polname`,
      [`public.${CONTRACT_TABLE}`],
    );
    expect(result.rows).toEqual([
      {
        polname: 'operator_append',
        command: 'a',
        permissive: true,
        roles: [OPERATOR_ROLE],
        for_public: false,
        using_expr: null,
        check_expr: CUSTOMER_EXPR,
      },
      {
        polname: 'operator_read',
        command: 'r',
        permissive: true,
        roles: [OPERATOR_ROLE],
        for_public: false,
        using_expr: 'true',
        check_expr: null,
      },
    ]);
  });

  // Anfügen nur spaltenweise und ohne Anlagezeit; ändern gar nicht.
  it('lets the operator read and append exactly the decided columns, and change none', async () => {
    const result = await migrator.query<{ inserts: string[]; updates: string[]; table: string[] }>(
      `select array(select a.attname::text from pg_attribute a
                     where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                       and has_column_privilege($1, c.oid, a.attnum, 'INSERT') order by 1) as inserts,
              array(select a.attname::text from pg_attribute a
                     where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                       and has_column_privilege($1, c.oid, a.attnum, 'UPDATE') order by 1) as updates,
              array(select p from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE',
                                               'REFERENCES', 'TRIGGER', 'MAINTAIN']) p
                     where has_table_privilege($1, c.oid, p)) as "table"
         from pg_class c where c.oid = to_regclass($2)`,
      [OPERATOR_ROLE, `public.${CONTRACT_TABLE}`],
    );
    expect(result.rows).toEqual([
      { inserts: [...CONTRACT_INSERT_COLUMNS].sort(), updates: [], table: ['SELECT'] },
    ]);
  });
});

describe('operator_contract_versions as fluvo_operator', () => {
  let migrator: DbClient;
  let operator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
  });

  afterAll(async () => {
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  async function customerWithVersion(setupFee: number): Promise<string> {
    const customer = await newCustomer(migrator);
    await asCustomer(operator, customer, () =>
      insertContractRow(operator, customer, 1, contractTerms({ setup_fee_cents: setupFee })),
    );
    return customer;
  }

  async function twoCustomers(): Promise<{ a: string; b: string }> {
    return { a: await customerWithVersion(1212), b: await customerWithVersion(3434) };
  }

  it('appends for its customer; the creation time comes from the database', async () => {
    const customer = await newCustomer(migrator);
    const before = await operator.query<{ at: Date }>('select now() as at');
    await asCustomer(operator, customer, () => insertContractRow(operator, customer, 1));
    await asCustomer(operator, customer, () =>
      insertContractRow(operator, customer, 2, contractTerms({ status: 'paused' })),
    );
    const rows = await storedContractRows(operator, [customer]);
    expect(rows.map((row) => [row.version_no, row['status']])).toEqual([
      [1, 'active'],
      [2, 'paused'],
    ]);
    const created = rows[0]?.['created_at'];
    expect(created).toBeInstanceOf(Date);
    expect(created instanceof Date && created.getTime()).toBeGreaterThanOrEqual(
      before.rows[0]?.at.getTime() ?? NaN,
    );
  });

  it('reads the versions of all customers without naming one', async () => {
    const { a, b } = await twoCustomers();
    expect(
      (await storedContractRows(operator, [a, b])).map((row) => row['setup_fee_cents']),
    ).toEqual([1212, 3434]);
  });

  describe('bound to customer A', () => {
    it('cannot append for B (SQLSTATE 42501)', async () => {
      const { a, b } = await twoCustomers();
      const before = await storedContractRows(operator, [a, b]);
      await expect(
        asCustomer(operator, a, () => insertContractRow(operator, b, 2)),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await storedContractRows(operator, [a, b])).toEqual(before);
    });

    it('cannot append a number twice (SQLSTATE 23505)', async () => {
      const { a } = await twoCustomers();
      await expect(
        asCustomer(operator, a, () => insertContractRow(operator, a, 1)),
      ).rejects.toMatchObject({ code: '23505' });
    });

    it.each([
      ['change a version', `update ${CONTRACT_TABLE} set status = 'cancelled'`],
      ['change the number', `update ${CONTRACT_TABLE} set version_no = version_no + 1`],
      [
        'move a version to another customer',
        `update ${CONTRACT_TABLE} set tenant_id = gen_random_uuid()`,
      ],
      ['delete a version', `delete from ${CONTRACT_TABLE}`],
      ['empty the table', `truncate ${CONTRACT_TABLE}`],
    ])('cannot %s (SQLSTATE 42501)', async (_label, statement) => {
      const { a, b } = await twoCustomers();
      const before = await storedContractRows(operator, [a, b]);
      await expect(asCustomer(operator, a, () => operator.query(statement))).rejects.toMatchObject({
        code: '42501',
      });
      expect(await storedContractRows(operator, [a, b])).toEqual(before);
    });

    it('cannot choose the creation time of a new version (SQLSTATE 42501)', async () => {
      const customer = await newCustomer(migrator);
      await expect(
        asCustomer(operator, customer, () =>
          operator.query(
            `insert into ${CONTRACT_TABLE}
               (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, base_price_cents,
                created_at)
             values ($1, 1, '2026-12-01', 'active', 123, 7777, 1111, '2000-01-01T00:00:00Z')`,
            [customer],
          ),
        ),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await storedContractRows(operator, [customer])).toEqual([]);
    });
  });

  describe('without a customer', () => {
    it('cannot append on a fresh connection (SQLSTATE 42704)', async () => {
      const customer = await newCustomer(migrator);
      const fresh = await connectOperator();
      try {
        await expect(
          asCustomer(fresh, undefined, () => insertContractRow(fresh, customer, 1)),
        ).rejects.toMatchObject({ code: NEVER_SET });
      } finally {
        await closeQuietly(fresh);
      }
      expect(await storedContractRows(operator, [customer])).toEqual([]);
    });

    // Der Kunde der vorigen Transaktion gilt nicht weiter.
    it('cannot append after a transaction with a customer on the same connection (SQLSTATE 22P02)', async () => {
      const earlier = await customerWithVersion(1212);
      const before = await storedContractRows(operator, [earlier]);
      await expect(
        asCustomer(operator, undefined, () => insertContractRow(operator, earlier, 2)),
      ).rejects.toMatchObject({ code: LEFT_EMPTY });
      expect(await storedContractRows(operator, [earlier])).toEqual(before);
    });
  });

  it('cannot append for a customer nobody knows (SQLSTATE 23503)', async () => {
    const unknown = randomUUID();
    await expect(
      asCustomer(operator, unknown, () => insertContractRow(operator, unknown, 1)),
    ).rejects.toMatchObject({ code: '23503' });
  });
});

describe('operator_contract_versions for the other roles', () => {
  let migrator: DbClient;
  let operator: DbClient;
  let app: DbClient;
  let customer: string;

  beforeAll(async () => {
    migrator = await connectMigrator();
    operator = await connectOperator();
    app = await connectApp();
    customer = await newCustomer(migrator);
  });

  afterAll(async () => {
    await closeQuietly(app);
    await closeQuietly(operator);
    await closeQuietly(migrator);
  });

  const STATEMENTS = [
    ['read', `select * from ${CONTRACT_TABLE}`],
    [
      'append',
      `insert into ${CONTRACT_TABLE}
         (tenant_id, version_no, valid_from, status, commission_rate_bp, setup_fee_cents, base_price_cents)
       values (current_setting('app.tenant_id')::uuid, 1, '2026-12-01', 'active', 123, 7777, 1111)`,
    ],
    ['change', `update ${CONTRACT_TABLE} set status = 'cancelled'`],
    ['delete', `delete from ${CONTRACT_TABLE}`],
    ['empty', `truncate ${CONTRACT_TABLE}`],
  ] as const;

  // Beide Einstellungen gesetzt, so weit ein Programmfehler käme: Es fehlt das Recht, nicht der Kontext.
  it.each(STATEMENTS)(
    'fluvo_app cannot %s them, with its own restaurant and the customer set (SQLSTATE 42501)',
    async (_label, statement) => {
      await expect(
        runAsTenant(app, customer, async () => {
          await app.query(`select set_config('app.operator_customer_id', $1, true)`, [customer]);
          return app.query(statement);
        }),
      ).rejects.toMatchObject({ code: '42501' });
    },
  );

  it.each(STATEMENTS.filter(([verb]) => verb !== 'read'))(
    'the maintenance role cannot %s them, with restaurant and customer set (SQLSTATE 42501)',
    async (_label, statement) => {
      await expect(
        runAsTenant(migrator, customer, async () => {
          await migrator.query(`select set_config('app.operator_customer_id', $1, true)`, [
            customer,
          ]);
          return migrator.query(statement);
        }),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await storedContractRows(operator, [customer])).toEqual([]);
    },
  );
});
