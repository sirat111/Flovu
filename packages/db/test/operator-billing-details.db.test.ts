import { randomUUID } from 'node:crypto';
import { clearTenantDirectoryName } from '@fluvo/db/maintenance';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  asCustomer,
  BILLING_FIELDS,
  billingDetails,
  insertBilling,
  newCustomer,
  onlyCompany,
  storedBilling,
} from './helpers/billing-details.js';
import {
  closeQuietly,
  connectApp,
  connectMigrator,
  runAsTenant,
  type DbClient,
} from './helpers/db-clients.js';
import { connectOperator } from './helpers/operator-client.js';
import { seedTenant } from './helpers/seed.js';

// Rechnungsdaten je Kunde (ADR 0069, Nachtrag 2026-12-16): die erste Tabelle mit Restaurant-Kennung, in die
// `fluvo_operator` selbst schreibt. Hier entscheidet allein die Datenbank, ohne die Funktionen darüber: Ein Schreiben
// trifft höchstens den Kunden, den die Transaktion in `app.operator_customer_id` nennt; ohne ihn scheitert es.
// Restaurant-Tabellen bleiben zu. Firmen, Personen und Nummern sind erfunden.

const OPERATOR_ROLE = 'fluvo_operator';
// 42704, solange die Einstellung auf der Verbindung nie gesetzt war; 22P02, wenn sie nach einer Transaktion leer
// zurückbleibt. In beiden Fällen wird nichts geschrieben.
const NEVER_SET = '42704';
const LEFT_EMPTY = '22P02';

describe('operator_billing_details in the catalogue', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('carries exactly the decided columns, only the company name is required', async () => {
    const result = await migrator.query<{
      column_name: string;
      data_type: string;
      is_nullable: string;
    }>(
      `select column_name, data_type, is_nullable from information_schema.columns
        where table_schema = 'public' and table_name = 'operator_billing_details'`,
    );
    const expected = [
      ...BILLING_FIELDS.map((field) => ({
        column_name: field,
        data_type: 'text',
        is_nullable: field === 'company_name' ? 'NO' : 'YES',
      })),
      { column_name: 'tenant_id', data_type: 'uuid', is_nullable: 'NO' },
      { column_name: 'version', data_type: 'integer', is_nullable: 'NO' },
      { column_name: 'created_at', data_type: 'timestamp with time zone', is_nullable: 'NO' },
    ];
    const byName = (a: { column_name: string }, b: { column_name: string }) =>
      a.column_name < b.column_name ? -1 : 1;
    expect([...result.rows].sort(byName)).toEqual([...expected].sort(byName));
  });

  // Höchstens eine Zeile je Kunde. Der Verweis geht auf das Verzeichnis, nicht auf `tenants`: Die Zeile überlebt das
  // Löschen des Restaurants. Ohne Zusatz für Löschen oder Ändern.
  it('has the customer as primary key and refers to the directory only', async () => {
    const result = await migrator.query<{ contype: string; def: string }>(
      `select c.contype, pg_get_constraintdef(c.oid) as def from pg_constraint c
        where c.conrelid = to_regclass('public.operator_billing_details') and c.contype in ('p', 'f', 'u')
        order by c.contype`,
    );
    expect(result.rows).toEqual([
      { contype: 'f', def: 'FOREIGN KEY (tenant_id) REFERENCES tenant_directory(tenant_id)' },
      { contype: 'p', def: 'PRIMARY KEY (tenant_id)' },
    ]);
  });

  it('lets the operator read, insert and change exactly the decided columns', async () => {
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
         from pg_class c where c.oid = to_regclass('public.operator_billing_details')`,
      [OPERATOR_ROLE],
    );
    expect(result.rows).toEqual([
      {
        inserts: [...BILLING_FIELDS, 'tenant_id'].sort(),
        updates: [...BILLING_FIELDS, 'version'].sort(),
        table: ['SELECT'],
      },
    ]);
  });
});

describe('operator_billing_details as fluvo_operator', () => {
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

  async function customerWithData(company: string): Promise<string> {
    const customer = await newCustomer(migrator);
    await asCustomer(operator, customer, () =>
      insertBilling(operator, customer, billingDetails({ company_name: company })),
    );
    return customer;
  }

  async function twoCustomers(): Promise<{ a: string; b: string }> {
    return {
      a: await customerWithData('Muster Gastro A (erfunden)'),
      b: await customerWithData('Muster Gastro B (erfunden)'),
    };
  }

  it('inserts for its customer; first version and creation time come from the database', async () => {
    const customer = await newCustomer(migrator);
    const before = await operator.query<{ at: Date }>('select now() as at');
    await asCustomer(operator, customer, () =>
      insertBilling(operator, customer, onlyCompany('Muster Gastro (erfunden)')),
    );
    const [row] = await storedBilling(operator, [customer]);
    expect(row).toMatchObject({ tenant_id: customer, ...onlyCompany('Muster Gastro (erfunden)') });
    expect(row?.version).toBeGreaterThanOrEqual(1);
    expect(row?.created_at.getTime()).toBeGreaterThanOrEqual(before.rows[0]?.at.getTime() ?? NaN);
  });

  it('reads the rows of all customers without naming one', async () => {
    const { a, b } = await twoCustomers();
    expect((await storedBilling(operator, [a, b])).map((row) => row.company_name)).toEqual([
      'Muster Gastro A (erfunden)',
      'Muster Gastro B (erfunden)',
    ]);
  });

  describe('bound to customer A', () => {
    // Das vergessene WHERE: Ohne Bindung überschriebe es alle Kunden.
    it('changes only the row of A with an update that names no customer', async () => {
      const { a, b } = await twoCustomers();
      const [, rowB] = await storedBilling(operator, [a, b]);
      const result = await asCustomer(operator, a, () =>
        operator.query(`update operator_billing_details set city = 'Neustadt (erfunden)'`),
      );
      expect(result.rowCount).toBe(1);
      const after = await storedBilling(operator, [a, b]);
      expect(after[0]?.city).toBe('Neustadt (erfunden)');
      expect(after[1]).toEqual(rowB);
    });

    it('changes nothing with an update that names B', async () => {
      const { a, b } = await twoCustomers();
      const before = await storedBilling(operator, [a, b]);
      const result = await asCustomer(operator, a, () =>
        operator.query(
          `update operator_billing_details set city = 'Fremdstadt (erfunden)' where tenant_id = $1`,
          [b],
        ),
      );
      expect(result.rowCount).toBe(0);
      expect(await storedBilling(operator, [a, b])).toEqual(before);
    });

    it('cannot insert for B (SQLSTATE 42501)', async () => {
      const a = await newCustomer(migrator);
      const b = await newCustomer(migrator);
      await expect(
        asCustomer(operator, a, () => insertBilling(operator, b, billingDetails())),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await storedBilling(operator, [a, b])).toEqual([]);
    });

    it('cannot take over the row of B with an insert that updates on conflict (SQLSTATE 42501)', async () => {
      const { a, b } = await twoCustomers();
      const before = await storedBilling(operator, [a, b]);
      await expect(
        asCustomer(operator, a, () =>
          operator.query(
            `insert into operator_billing_details (tenant_id, company_name) values ($1, 'Fremd (erfunden)')
             on conflict (tenant_id) do update set company_name = excluded.company_name`,
            [b],
          ),
        ),
      ).rejects.toMatchObject({ code: '42501' });
      expect(await storedBilling(operator, [a, b])).toEqual(before);
    });

    it('cannot insert a second row for A (SQLSTATE 23505)', async () => {
      const { a } = await twoCustomers();
      await expect(
        asCustomer(operator, a, () => insertBilling(operator, a, billingDetails())),
      ).rejects.toMatchObject({ code: '23505' });
    });

    it.each([
      ['the customer id', `update operator_billing_details set tenant_id = gen_random_uuid()`],
      ['the creation time', `update operator_billing_details set created_at = now()`],
      [
        'the creation time together with a field',
        `update operator_billing_details set city = 'x', created_at = now()`,
      ],
    ])('cannot change %s (SQLSTATE 42501)', async (_label, statement) => {
      const { a, b } = await twoCustomers();
      const before = await storedBilling(operator, [a, b]);
      await expect(asCustomer(operator, a, () => operator.query(statement))).rejects.toMatchObject({
        code: '42501',
      });
      expect(await storedBilling(operator, [a, b])).toEqual(before);
    });

    it.each([
      ['the version', 'version', '7'],
      ['the creation time', 'created_at', `'2000-01-01T00:00:00Z'`],
    ])('cannot choose %s of a new row (SQLSTATE 42501)', async (_label, column, value) => {
      const customer = await newCustomer(migrator);
      await expect(
        asCustomer(operator, customer, () =>
          // Spalte und Wert kommen aus der festen Liste oben.
          operator.query(
            `insert into operator_billing_details (tenant_id, company_name, ${column})
             values ($1, 'Muster Gastro (erfunden)', ${value})`,
            [customer],
          ),
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });

    it.each([
      ['delete the row', `delete from operator_billing_details`],
      ['empty the table', `truncate operator_billing_details`],
    ])('cannot %s (SQLSTATE 42501)', async (_label, statement) => {
      const { a, b } = await twoCustomers();
      await expect(asCustomer(operator, a, () => operator.query(statement))).rejects.toMatchObject({
        code: '42501',
      });
      expect(await storedBilling(operator, [a, b])).toHaveLength(2);
    });

    // Auch mit gültigem `app.tenant_id`: Ohne ihn scheiterte die Policy vor der Prüfung des Rechts, und der Fehler
    // belegte kein fehlendes Recht.
    it.each([
      ['read tenants', `select 1 from tenants limit 1`],
      ['read orders', `select 1 from orders limit 1`],
      ['change tenants', `update tenants set name = 'Umbenannt (erfunden)'`],
      ['change orders', `update orders set tenant_id = tenant_id`],
      ['insert orders', `insert into orders default values`],
    ])(
      'privilege: cannot %s, also with a valid restaurant context (SQLSTATE 42501)',
      async (_label, statement) => {
        const { a } = await twoCustomers();
        await expect(
          asCustomer(operator, a, async () => {
            await operator.query(`select set_config('app.tenant_id', $1, true)`, [a]);
            return operator.query(statement);
          }),
        ).rejects.toMatchObject({ code: '42501' });
      },
    );
  });

  describe('without a customer', () => {
    const WRITES = [
      [
        'insert',
        `insert into operator_billing_details (tenant_id, company_name) values ($1, 'Muster Gastro (erfunden)')`,
      ],
      ['change', `update operator_billing_details set city = 'x' where tenant_id = $1`],
    ] as const;

    it.each(WRITES)('cannot %s on a fresh connection (SQLSTATE 42704)', async (_label, text) => {
      // Mit vorhandener Zeile: Sonst hätte ein Ändern nichts, woran die Policy greift.
      const customer = await customerWithData('Muster Gastro (erfunden)');
      const before = await storedBilling(operator, [customer]);
      const fresh = await connectOperator();
      try {
        await expect(
          asCustomer(fresh, undefined, () => fresh.query(text, [customer])),
        ).rejects.toMatchObject({ code: NEVER_SET });
      } finally {
        await closeQuietly(fresh);
      }
      expect(await storedBilling(operator, [customer])).toEqual(before);
    });

    // Der Kunde der vorigen Transaktion gilt nicht weiter.
    it.each(WRITES)(
      'cannot %s after a transaction with a customer on the same connection (SQLSTATE 22P02)',
      async (_label, text) => {
        const earlier = await customerWithData('Muster Gastro Zuvor (erfunden)');
        const before = await storedBilling(operator, [earlier]);
        await expect(
          asCustomer(operator, undefined, () => operator.query(text, [earlier])),
        ).rejects.toMatchObject({ code: LEFT_EMPTY });
        expect(await storedBilling(operator, [earlier])).toEqual(before);
      },
    );

    it('cannot keep a customer as a stored setting of its role (SQLSTATE 42501)', async () => {
      await expect(
        operator.query(
          `alter role fluvo_operator set app.operator_customer_id = '7e57e57e-0000-4000-8000-0000000000c1'`,
        ),
      ).rejects.toMatchObject({ code: '42501' });
    });
  });

  describe('the reference to the directory', () => {
    it('refuses a customer nobody knows (SQLSTATE 23503)', async () => {
      const unknown = randomUUID();
      await expect(
        asCustomer(operator, unknown, () => insertBilling(operator, unknown, billingDetails())),
      ).rejects.toMatchObject({ code: '23503' });
    });

    // Das Leeren des Namens ist der einzige spätere Schreibweg im Verzeichnis; der Verweis darf ihn nicht sperren.
    it('still lets the name of the restaurant be cleared, and the billing details stay', async () => {
      const customer = await customerWithData('Muster Gastro (erfunden)');
      const before = await storedBilling(operator, [customer]);
      expect(before).toHaveLength(1);
      expect(await clearTenantDirectoryName(migrator, customer)).toEqual({ ok: true });
      const directory = await operator.query<{ name: string | null }>(
        `select name from tenant_directory where tenant_id = $1`,
        [customer],
      );
      expect(directory.rows).toEqual([{ name: null }]);
      expect(await storedBilling(operator, [customer])).toEqual(before);
    });

    it('accepts a customer whose name is already cleared', async () => {
      const customer = await newCustomer(migrator);
      expect(await clearTenantDirectoryName(migrator, customer)).toEqual({ ok: true });
      await asCustomer(operator, customer, () =>
        insertBilling(operator, customer, billingDetails()),
      );
      expect(await storedBilling(operator, [customer])).toHaveLength(1);
    });

    // Einen Löschweg für Restaurants gibt es noch nicht. Gelöscht wird deshalb als Eigentümerin unter dem Kontext des
    // Restaurants; die Verzeichniszeile schreibt dieselbe Rolle so, wie `createTenant` es tut.
    it('keeps the billing details when the restaurant is deleted', async () => {
      const gone = await seedTenant(migrator, { name: 'Test-Imbiss Geschlossen (erfunden)' });
      await runAsTenant(migrator, gone.id, () =>
        migrator.query(
          `insert into tenant_directory (tenant_id, name, created_at) values ($1, $2, now())`,
          [gone.id, gone.name],
        ),
      );
      await asCustomer(operator, gone.id, () => insertBilling(operator, gone.id, billingDetails()));
      const before = await storedBilling(operator, [gone.id]);
      const deleted = await runAsTenant(migrator, gone.id, () =>
        migrator.query(`delete from tenants where id = $1`, [gone.id]),
      );
      expect(deleted.rowCount).toBe(1);
      expect(before).toHaveLength(1);
      expect(await storedBilling(operator, [gone.id])).toEqual(before);
    });
  });
});

describe('operator_billing_details for the other roles', () => {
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
    ['read', `select * from operator_billing_details`],
    [
      'insert',
      `insert into operator_billing_details (tenant_id, company_name)
       values (current_setting('app.tenant_id')::uuid, 'Eindringling (erfunden)')`,
    ],
    ['change', `update operator_billing_details set city = 'x'`],
    ['delete', `delete from operator_billing_details`],
    ['empty', `truncate operator_billing_details`],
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
      expect(await storedBilling(operator, [customer])).toEqual([]);
    },
  );
});
