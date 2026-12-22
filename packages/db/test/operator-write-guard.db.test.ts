import { OPERATOR_TABLE_GRANTS, type OperatorTableGrant } from '@fluvo/db/maintenance';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { closeQuietly, connectMigrator, type DbClient } from './helpers/db-clients.js';
import {
  operatorGrantProblems,
  passableOperatorRights,
  unlistedOperatorPolicies,
} from './helpers/operator-rights.js';
import {
  PER_TENANT_TABLE_RULES,
  perTenantPolicyProblems,
  type PerTenantTableRules,
  type PerTenantWritePolicy,
} from './helpers/per-tenant-policies.js';

// Wo der Betreiber selbst schreibt (ADR 0069, Nachtrag 2026-12-16 Punkt 5): nur auf gelisteten Tabellen, nur einfügen
// und ändern, gebunden an den Kunden seiner Transaktion (`app.operator_customer_id`). Rolle, Befehl und Ausdruck
// zählen nur zusammen als Treffer. Geprüft wird der Wächter selbst an Probe-Tabellen, die es nur in einer
// zurückgerollten Transaktion gibt: Richtig gebaut meldet er nichts, jede einzelne Abweichung genau einmal. Die
// abweichende Policy steht dabei neben den richtigen, denn mehrere Policies gelten mit ODER.

const OPERATOR_ROLE = 'fluvo_operator';
const CUSTOMER = `tenant_id = current_setting('app.operator_customer_id')::uuid`;
const RESTAURANT = `tenant_id = current_setting('app.tenant_id')::uuid`;
// So gibt PostgreSQL beide Ausdrücke wieder.
const CUSTOMER_EXPR = `(tenant_id = (current_setting('app.operator_customer_id'::text))::uuid)`;
const RESTAURANT_EXPR = `(tenant_id = (current_setting('app.tenant_id'::text))::uuid)`;

const PROBE = 'operator_write_guard_probe';
const DIRECTORY_PROBE = 'operator_read_guard_probe';

const operatorWrite = (
  command: 'INSERT' | 'UPDATE',
  using: string | null,
  check: string | null,
): PerTenantWritePolicy => ({ role: OPERATOR_ROLE, command, using, check });

const PROBE_RULES: PerTenantTableRules = {
  writePolicies: [
    operatorWrite('INSERT', null, CUSTOMER_EXPR),
    operatorWrite('UPDATE', CUSTOMER_EXPR, CUSTOMER_EXPR),
  ],
  ownerUpdateColumns: [],
};
const PROBE_GRANT: OperatorTableGrant = {
  kind: 'per_tenant',
  table: ['SELECT'],
  insertColumns: ['tenant_id', 'label'],
  updateColumns: ['label', 'version'],
};

// Wie die Rechnungsdaten: Der Betreiber legt an und ändert, die Eigentümerin hat weder Policy noch Änderungsrecht.
const PROBE_SETUP = [
  `create table public.${PROBE} (
     tenant_id uuid primary key, label text,
     version integer not null default 1, created_at timestamptz not null default now())`,
  `revoke all on public.${PROBE} from public`,
  `revoke update, delete, truncate on public.${PROBE} from current_user`,
  `alter table public.${PROBE} enable row level security`,
  `alter table public.${PROBE} force row level security`,
  `create policy operator_read on public.${PROBE} for select to ${OPERATOR_ROLE} using (true)`,
  `create policy operator_create on public.${PROBE} for insert to ${OPERATOR_ROLE} with check (${CUSTOMER})`,
  `create policy operator_change on public.${PROBE} for update to ${OPERATOR_ROLE}
     using (${CUSTOMER}) with check (${CUSTOMER})`,
  `grant select, insert (tenant_id, label), update (label, version) on public.${PROBE} to ${OPERATOR_ROLE}`,
];

// Wie das Verzeichnis der Restaurants: Der Betreiber liest nur, die Eigentümerin legt an.
const DIRECTORY_RULES: PerTenantTableRules = {
  writePolicies: [{ role: 'owner', command: 'INSERT', using: null, check: RESTAURANT_EXPR }],
  ownerUpdateColumns: [],
};
const DIRECTORY_GRANT: OperatorTableGrant = {
  kind: 'per_tenant',
  table: ['SELECT'],
  insertColumns: [],
  updateColumns: [],
};
const DIRECTORY_SETUP = [
  `create table public.${DIRECTORY_PROBE} (tenant_id uuid primary key, name text)`,
  `revoke all on public.${DIRECTORY_PROBE} from public`,
  `revoke update, delete, truncate on public.${DIRECTORY_PROBE} from current_user`,
  `alter table public.${DIRECTORY_PROBE} enable row level security`,
  `alter table public.${DIRECTORY_PROBE} force row level security`,
  `create policy operator_read on public.${DIRECTORY_PROBE} for select to ${OPERATOR_ROLE} using (true)`,
  `create policy tenant_create on public.${DIRECTORY_PROBE} for insert to current_user with check (${RESTAURANT})`,
  `grant select on public.${DIRECTORY_PROBE} to ${OPERATOR_ROLE}`,
];

describe('guard of the tables the operator writes', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  // Die Anweisungen stehen fest in dieser Datei; nichts davon bleibt bestehen.
  async function inRolledBack<T>(statements: readonly string[], fn: () => Promise<T>): Promise<T> {
    await migrator.query('begin');
    try {
      for (const statement of statements) await migrator.query(statement);
      return await fn();
    } finally {
      await migrator.query('rollback');
    }
  }

  // Beide Teile des Wächters zusammen: Policies und Rechte.
  const problemsOf = async (
    table: string,
    rules: PerTenantTableRules,
    grant: OperatorTableGrant,
  ): Promise<string[]> => [
    ...(await perTenantPolicyProblems(migrator, [table], { [table]: rules })),
    ...(await operatorGrantProblems(migrator, { [`public.${table}`]: grant })),
  ];
  const probeProblems = (...extra: string[]): Promise<string[]> =>
    inRolledBack([...PROBE_SETUP, ...extra], () => problemsOf(PROBE, PROBE_RULES, PROBE_GRANT));
  const directoryProblems = (...extra: string[]): Promise<string[]> =>
    inRolledBack([...DIRECTORY_SETUP, ...extra], () =>
      problemsOf(DIRECTORY_PROBE, DIRECTORY_RULES, DIRECTORY_GRANT),
    );

  it('reports nothing for a table built as decided', async () => {
    expect(await probeProblems()).toEqual([]);
  });

  it('reports nothing for a table the operator only reads', async () => {
    expect(await directoryProblems()).toEqual([]);
  });

  const NOT_EXPECTED = `${PROBE}.extra: write not expected`;
  const NOT_ONE_ROLE = `${PROBE}.extra: write not only for the owner`;
  it.each([
    ['an unbound create policy', `for insert to ${OPERATOR_ROLE} with check (true)`, NOT_EXPECTED],
    [
      'an unbound change policy',
      `for update to ${OPERATOR_ROLE} using (true) with check (true)`,
      NOT_EXPECTED,
    ],
    [
      'a create policy bound to the restaurant setting instead of the own one',
      `for insert to ${OPERATOR_ROLE} with check (${RESTAURANT})`,
      NOT_EXPECTED,
    ],
    [
      'a change policy bound to the restaurant setting instead of the own one',
      `for update to ${OPERATOR_ROLE} using (${RESTAURANT}) with check (${RESTAURANT})`,
      NOT_EXPECTED,
    ],
    [
      'the create expression of the operator for the owner',
      `for insert to current_user with check (${CUSTOMER})`,
      NOT_EXPECTED,
    ],
    [
      'the change expression of the operator for the owner',
      `for update to current_user using (${CUSTOMER}) with check (${CUSTOMER})`,
      NOT_EXPECTED,
    ],
    ['a delete policy', `for delete to ${OPERATOR_ROLE} using (${CUSTOMER})`, NOT_EXPECTED],
    [
      'a policy for all commands',
      `for all to ${OPERATOR_ROLE} using (${CUSTOMER}) with check (${CUSTOMER})`,
      NOT_EXPECTED,
    ],
    [
      'a bound create policy widened with OR',
      `for insert to ${OPERATOR_ROLE} with check (${CUSTOMER} or tenant_id is not null)`,
      NOT_EXPECTED,
    ],
    [
      'a bound change policy widened with OR',
      `for update to ${OPERATOR_ROLE} using (${CUSTOMER} or label is null) with check (${CUSTOMER})`,
      NOT_EXPECTED,
    ],
    [
      'a change policy that binds only the rows it finds, without a check',
      `for update to ${OPERATOR_ROLE} using (${CUSTOMER})`,
      NOT_EXPECTED,
    ],
    [
      'a change policy that binds only the rows it finds',
      `for update to ${OPERATOR_ROLE} using (${CUSTOMER}) with check (true)`,
      NOT_EXPECTED,
    ],
    [
      'a change policy that binds only the result',
      `for update to ${OPERATOR_ROLE} using (true) with check (${CUSTOMER})`,
      NOT_EXPECTED,
    ],
    [
      'a bound policy for the operator together with the owner',
      `for insert to ${OPERATOR_ROLE}, current_user with check (${CUSTOMER})`,
      NOT_ONE_ROLE,
    ],
    [
      'a bound policy for the operator together with fluvo_app',
      `for insert to ${OPERATOR_ROLE}, fluvo_app with check (${CUSTOMER})`,
      NOT_ONE_ROLE,
    ],
  ])('reports %s next to the right policies', async (_label, policy, problem) => {
    expect(await probeProblems(`create policy extra on public.${PROBE} ${policy}`)).toEqual([
      problem,
    ]);
  });

  it.each([
    ['create', 'operator_create', 'INSERT'],
    ['change', 'operator_change', 'UPDATE'],
  ])('reports a missing expected %s policy', async (_label, policy, command) => {
    expect(await probeProblems(`drop policy ${policy} on public.${PROBE}`)).toEqual([
      `${PROBE}: expected ${command} policy missing`,
    ]);
  });

  // Derselbe Befehl und derselbe Ausdruck mit der anderen Rolle sind kein Treffer.
  it('reports the expected policy made for the owner as missing and not expected', async () => {
    expect(
      await probeProblems(
        `drop policy operator_create on public.${PROBE}`,
        `create policy extra on public.${PROBE} for insert to current_user with check (${CUSTOMER})`,
      ),
    ).toEqual([NOT_EXPECTED, `${PROBE}: expected INSERT policy missing`]);
  });

  it.each([
    ['update (tenant_id)', 'UPDATE on column tenant_id beyond the list'],
    ['update (created_at)', 'UPDATE on column created_at beyond the list'],
    ['update', 'UPDATE on the table beyond the list'],
    ['insert (version)', 'INSERT on column version beyond the list'],
    ['insert (created_at)', 'INSERT on column created_at beyond the list'],
    ['insert', 'INSERT on the table beyond the list'],
    ['delete', 'DELETE on the table beyond the list'],
    ['truncate', 'TRUNCATE on the table beyond the list'],
    ['references (tenant_id)', 'REFERENCES on column tenant_id beyond the list'],
  ])('reports the right %s for the operator', async (right, problem) => {
    expect(await probeProblems(`grant ${right} on public.${PROBE} to ${OPERATOR_ROLE}`)).toEqual([
      `public.${PROBE}: ${problem}`,
    ]);
  });

  it.each([
    ['select', 'SELECT on the table listed but missing'],
    ['insert (label)', 'INSERT on column label listed but missing'],
    ['update (version)', 'UPDATE on column version listed but missing'],
  ])('reports the listed right %s when it is missing', async (right, problem) => {
    expect(await probeProblems(`revoke ${right} on public.${PROBE} from ${OPERATOR_ROLE}`)).toEqual(
      [`public.${PROBE}: ${problem}`],
    );
  });

  // Gelistete Rechte, aber weitergebbar: Der Vergleich mit der Liste schweigt dazu.
  it.each(['select', 'update (label)'])(
    'reports the listed right %s when the operator may pass it on',
    async (right) => {
      const grant = `grant ${right} on public.${PROBE} to ${OPERATOR_ROLE} with grant option`;
      expect(
        await inRolledBack([...PROBE_SETUP, grant], () => passableOperatorRights(migrator)),
      ).toEqual([`public.${PROBE}: ${OPERATOR_ROLE} may pass its right on`]);
      expect(await probeProblems(grant)).toEqual([]);
    },
  );

  // Die Liste selbst kann zu weit sein; dann stimmten Datenbank und Liste überein und der Vergleich oben schwiege.
  it.each<[string, Partial<OperatorTableGrant>, string, string]>([
    [
      'INSERT on the whole table',
      { table: ['SELECT', 'INSERT'], insertColumns: [] },
      'insert',
      'list gives INSERT on the whole table',
    ],
    [
      'UPDATE on the whole table',
      { table: ['SELECT', 'UPDATE'], updateColumns: [] },
      'update',
      'list gives UPDATE on the whole table',
    ],
    [
      'the customer id as changeable',
      { updateColumns: ['label', 'version', 'tenant_id'] },
      'update (tenant_id)',
      'list lets tenant_id change',
    ],
    [
      'the creation time as changeable',
      { updateColumns: ['label', 'version', 'created_at'] },
      'update (created_at)',
      'list lets created_at change',
    ],
  ])('reports a list that names %s', async (_label, change, right, problem) => {
    const problems = await inRolledBack(
      [...PROBE_SETUP, `grant ${right} on public.${PROBE} to ${OPERATOR_ROLE}`],
      () => operatorGrantProblems(migrator, { [`public.${PROBE}`]: { ...PROBE_GRANT, ...change } }),
    );
    expect(problems).toEqual([`public.${PROBE}: ${problem}`]);
  });

  it('reports a listed table that does not exist', async () => {
    expect(
      await operatorGrantProblems(migrator, { 'public.gibt_es_nicht_erfunden': PROBE_GRANT }),
    ).toEqual(['public.gibt_es_nicht_erfunden: listed table does not exist']);
  });

  // Für Tabellen wie das Verzeichnis bleibt es dabei: Nur die Eigentümerin schreibt, der Betreiber auch nicht mit ihrem
  // Ausdruck oder gebunden an seinen Kunden.
  const ONLY_OWNER = `${DIRECTORY_PROBE}.extra: write not only for the owner`;
  it.each([
    [
      'with the expression of the owner',
      `for insert to ${OPERATOR_ROLE} with check (${RESTAURANT})`,
      [ONLY_OWNER],
    ],
    [
      'bound to its customer',
      `for insert to ${OPERATOR_ROLE} with check (${CUSTOMER})`,
      [ONLY_OWNER, `${DIRECTORY_PROBE}.extra: write not expected`],
    ],
    [
      'that changes the row of its customer',
      `for update to ${OPERATOR_ROLE} using (${CUSTOMER}) with check (${CUSTOMER})`,
      [ONLY_OWNER, `${DIRECTORY_PROBE}.extra: write not expected`],
    ],
  ])(
    'reports an operator write on a table without listed operator writes, %s',
    async (_label, policy, problems) => {
      expect(
        await directoryProblems(`create policy extra on public.${DIRECTORY_PROBE} ${policy}`),
      ).toEqual(problems);
    },
  );

  describe('policies for fluvo_operator on tables nobody listed', () => {
    const unlisted = (...statements: string[]): Promise<string[]> =>
      inRolledBack(statements, () => unlistedOperatorPolicies(migrator, OPERATOR_TABLE_GRANTS));

    it.each([
      ['a read policy', `for select to ${OPERATOR_ROLE} using (true)`],
      ['a bound write policy', `for insert to ${OPERATOR_ROLE} with check (${CUSTOMER})`],
      ['a policy shared with fluvo_app', `for select to ${OPERATOR_ROLE}, fluvo_app using (true)`],
    ])('reports %s on a restaurant table', async (_label, policy) => {
      expect(await unlisted(`create policy extra on public.orders ${policy}`)).toEqual([
        `public.orders.extra: policy for ${OPERATOR_ROLE} on an unlisted table`,
      ]);
    });

    it('reports it on a new table, also in another schema', async () => {
      expect(
        await unlisted(
          'create schema operator_write_guard',
          'create table operator_write_guard.probe (tenant_id uuid)',
          `create policy extra on operator_write_guard.probe for select to ${OPERATOR_ROLE} using (true)`,
        ),
      ).toEqual([
        `operator_write_guard.probe.extra: policy for ${OPERATOR_ROLE} on an unlisted table`,
      ]);
    });
  });
});

// Der Vertrag (ADR 0069, Nachtrag 2026-12-22) ist die erste Tabelle mit Kunden-Kennung, an die der Betreiber nur anfügt.
// Geprüft an der echten Tabelle in einer zurückgerollten Transaktion: Auch eine richtig gebundene Änderungs-Policy und
// ein Änderungsrecht auf einer einzelnen Spalte sind dort ein Befund.
describe('guard of the contract versions, which the operator only appends to', () => {
  const TABLE = 'operator_contract_versions';
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  const listedGrant = (): OperatorTableGrant => {
    const grant = OPERATOR_TABLE_GRANTS[`public.${TABLE}`];
    if (grant === undefined) throw new Error(`public.${TABLE} is not listed`);
    return grant;
  };

  async function problemsWith(...statements: string[]): Promise<string[]> {
    await migrator.query('begin');
    try {
      for (const statement of statements) await migrator.query(statement);
      return [
        ...(await perTenantPolicyProblems(migrator, [TABLE], PER_TENANT_TABLE_RULES)),
        ...(await operatorGrantProblems(migrator, { [`public.${TABLE}`]: listedGrant() })),
      ];
    } finally {
      await migrator.query('rollback');
    }
  }

  it('reports nothing as built', async () => {
    expect(await problemsWith()).toEqual([]);
  });

  it.each([
    [
      'a change policy bound to the customer of the transaction',
      `for update to ${OPERATOR_ROLE} using (${CUSTOMER}) with check (${CUSTOMER})`,
    ],
    ['an unbound change policy', `for update to ${OPERATOR_ROLE} using (true) with check (true)`],
    ['a bound delete policy', `for delete to ${OPERATOR_ROLE} using (${CUSTOMER})`],
  ])('reports %s', async (_label, policy) => {
    expect(await problemsWith(`create policy extra on public.${TABLE} ${policy}`)).toEqual([
      `${TABLE}.extra: write not expected`,
    ]);
  });

  it.each([
    ['update (status)', 'UPDATE on column status beyond the list'],
    ['update (valid_from)', 'UPDATE on column valid_from beyond the list'],
    ['update', 'UPDATE on the table beyond the list'],
    ['insert (created_at)', 'INSERT on column created_at beyond the list'],
    ['delete', 'DELETE on the table beyond the list'],
  ])('reports the right %s for the operator', async (right, problem) => {
    expect(await problemsWith(`grant ${right} on public.${TABLE} to ${OPERATOR_ROLE}`)).toEqual([
      `public.${TABLE}: ${problem}`,
    ]);
  });
});

describe('rights of fluvo_operator in the database', () => {
  let migrator: DbClient;

  beforeAll(async () => {
    migrator = await connectMigrator();
  });

  afterAll(async () => {
    await closeQuietly(migrator);
  });

  it('are exactly the listed ones on every listed table', async () => {
    expect(await operatorGrantProblems(migrator, OPERATOR_TABLE_GRANTS)).toEqual([]);
  });

  it('come with policies on listed tables only', async () => {
    expect(await unlistedOperatorPolicies(migrator, OPERATOR_TABLE_GRANTS)).toEqual([]);
  });

  // Das Schreibrecht gilt nur für Rechnungsdaten und Vertrag. Jede weitere Tabelle braucht einen eigenen Nachtrag zu ADR
  // 0069.
  it('include writing on two per-tenant tables only, the billing details and the contract versions', () => {
    const written = Object.entries(OPERATOR_TABLE_GRANTS)
      .filter(([, grant]) => grant.kind === 'per_tenant')
      .filter(
        ([, grant]) =>
          grant.table.some((privilege) => privilege !== 'SELECT') ||
          grant.insertColumns.length > 0 ||
          grant.updateColumns.length > 0,
      )
      .map(([name]) => name);
    expect(written.sort()).toEqual([
      'public.operator_billing_details',
      'public.operator_contract_versions',
    ]);
  });

  // Anfügen ohne Anlagezeit, ändern nie.
  it('list the contract versions with exactly the decided columns, appending only', () => {
    const grant = OPERATOR_TABLE_GRANTS['public.operator_contract_versions'];
    expect(grant?.kind).toBe('per_tenant');
    expect(grant?.table).toEqual(['SELECT']);
    expect([...(grant?.insertColumns ?? [])].sort()).toEqual(
      [
        'tenant_id',
        'version_no',
        'valid_from',
        'status',
        'commission_rate_bp',
        'setup_fee_cents',
        'minimum_cents',
        'base_price_cents',
        'kitchen_price_cents',
        'kitchen_station_price_cents',
        'kitchen_station_count',
        'driver_price_cents',
        'website_price_cents',
        'phone_ai_price_cents',
        'whatsapp_price_cents',
      ].sort(),
    );
    expect(grant?.updateColumns).toEqual([]);
  });

  it('list the billing details with exactly the decided columns', () => {
    const fields = [
      'company_name',
      'street',
      'postal_code',
      'city',
      'country',
      'tax_number',
      'vat_id',
      'contact_name',
      'contact_email',
      'contact_phone',
    ];
    const grant = OPERATOR_TABLE_GRANTS['public.operator_billing_details'];
    expect(grant?.kind).toBe('per_tenant');
    expect(grant?.table).toEqual(['SELECT']);
    expect([...(grant?.insertColumns ?? [])].sort()).toEqual([...fields, 'tenant_id'].sort());
    expect([...(grant?.updateColumns ?? [])].sort()).toEqual([...fields, 'version'].sort());
  });

  // Eine dauerhaft hinterlegte Einstellung setzte den Kunden ohne die gebundene Funktion.
  it('come with no setting stored for the role', async () => {
    const stored = await migrator.query(
      `select s.setconfig from pg_db_role_setting s join pg_roles r on r.oid = s.setrole
        where r.rolname = $1`,
      [OPERATOR_ROLE],
    );
    expect(stored.rows).toEqual([]);
    const customer = await migrator.query(
      `select 1 from pg_db_role_setting s cross join unnest(s.setconfig) as entry
        where entry ilike 'app.%'`,
    );
    expect(customer.rows).toEqual([]);
  });
});
