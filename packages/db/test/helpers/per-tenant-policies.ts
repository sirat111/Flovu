import type { Client } from 'pg';
import { APP_ROLE } from './grants.js';

// Waechter fuer Betreiber-Tabellen der Sorte `per_tenant` (ADR 0069, Nachtraege 2026-12-10 und 2026-12-16): Sie tragen
// `tenant_id`, und nur `fluvo_operator` liest sie ueber alle Restaurants. Fuer jede solche Tabelle gilt:
//  - ein Recht, auch nur auf einer Spalte, haben nur die Eigentuemerin und `fluvo_operator`; jede andere Rolle und
//    PUBLIC ist ein Befund, `fluvo_app` auch ueber eine Mitgliedschaft. `fluvo_backup` liest ueber `pg_read_all_data`
//    und braucht hier kein eigenes Recht;
//  - die Eigentuemerin darf nicht loeschen und nicht leeren (DELETE, TRUNCATE) und aendern nur die Spalten aus der
//    Positivliste unten, nie die ganze Tabelle;
//  - keine Policy gilt fuer PUBLIC;
//  - jede lesende Policy (`r` oder `*`), die nicht genau fuer `fluvo_operator` gilt, ist im USING an das Restaurant
//    des Kontexts gebunden;
//  - jede schreibende Policy gilt genau fuer eine Rolle: die Eigentuemerin (wer als Superuser migriert, faellt so auf)
//    oder, nur wo die Positivliste es nennt, `fluvo_operator`. Sie ist nach Rolle, Befehl und Ausdruecken zusammen genau
//    eine der erwarteten, verglichen ueber `pg_get_expr`; eine erwartete, die fehlt, faellt ebenso auf. Eine Tabelle ohne
//    Eintrag in der Positivliste ist ein Befund.
// Welche Rechte `fluvo_operator` selbst hat, vergleicht `operatorGrantProblems` in operator-rights.ts.
// Bewusst nicht in `index.ts`: Der Waechter gehoert zu den Tests von packages/db, nicht an `@fluvo/db/testing`.

const OPERATOR_ROLE = 'fluvo_operator';
// So gibt PostgreSQL `tenant_id = current_setting('app.tenant_id')::uuid` wieder.
const TENANT_BOUND = `(tenant_id = (current_setting('app.tenant_id'::text))::uuid)`;
// Ebenso die Bindung des Betreibers an den Kunden seiner Transaktion.
const CUSTOMER_BOUND = `(tenant_id = (current_setting('app.operator_customer_id'::text))::uuid)`;

const ANY_TABLE_PRIVILEGE =
  'SELECT, INSERT, UPDATE, DELETE, TRUNCATE, REFERENCES, TRIGGER, MAINTAIN';
const ANY_COLUMN_PRIVILEGE = 'SELECT, INSERT, UPDATE, REFERENCES';

// `owner` ist die Eigentuemerin der Tabelle (Wartungsrolle).
export type PerTenantWriteRole = 'owner' | typeof OPERATOR_ROLE;

export interface PerTenantWritePolicy {
  readonly role: PerTenantWriteRole;
  readonly command: 'INSERT' | 'UPDATE';
  // Ausdruecke genau so, wie `pg_get_expr` sie wiedergibt; `null`, wo die Policy keinen traegt.
  readonly using: string | null;
  readonly check: string | null;
}

export interface PerTenantTableRules {
  readonly writePolicies: readonly PerTenantWritePolicy[];
  // Spalten, die die Eigentuemerin aendern darf; jedes weitere Aenderungsrecht ist ein Befund.
  readonly ownerUpdateColumns: readonly string[];
}

// Positivliste der Schreibwege je Tabelle. Verzeichnis der Restaurants (Migration 0060): anlegen fuer das Restaurant
// des Kontexts und dessen Namen leeren, nur ueber die Spalte `name`. Rechnungsdaten: Anlegen und Aendern durch den
// Betreiber, nur fuer den Kunden seiner Transaktion; die Eigentuemerin schreibt dort nie. Vertrag (ADR 0069, Nachtrag
// 2026-12-22): nur Anfuegen durch den Betreiber, gebunden wie die Rechnungsdaten; jede Aenderungs-Policy ist ein Befund.
export const PER_TENANT_TABLE_RULES: Readonly<Record<string, PerTenantTableRules>> = {
  tenant_directory: {
    writePolicies: [
      { role: 'owner', command: 'INSERT', using: null, check: TENANT_BOUND },
      {
        role: 'owner',
        command: 'UPDATE',
        using: TENANT_BOUND,
        check: `((name IS NULL) AND ${TENANT_BOUND})`,
      },
    ],
    ownerUpdateColumns: ['name'],
  },
  operator_billing_details: {
    writePolicies: [
      { role: OPERATOR_ROLE, command: 'INSERT', using: null, check: CUSTOMER_BOUND },
      { role: OPERATOR_ROLE, command: 'UPDATE', using: CUSTOMER_BOUND, check: CUSTOMER_BOUND },
    ],
    ownerUpdateColumns: [],
  },
  operator_contract_versions: {
    writePolicies: [{ role: OPERATOR_ROLE, command: 'INSERT', using: null, check: CUSTOMER_BOUND }],
    ownerUpdateColumns: [],
  },
};

const COMMANDS: Readonly<Record<string, string>> = {
  r: 'SELECT',
  a: 'INSERT',
  w: 'UPDATE',
  d: 'DELETE',
  '*': 'ALL',
};

interface PolicyRow {
  readonly relname: string;
  readonly polname: string;
  readonly polcmd: string;
  readonly for_public: boolean;
  readonly for_operator: boolean;
  readonly for_owner: boolean;
  readonly using_expr: string | null;
  readonly check_expr: string | null;
}

interface OwnerRow {
  readonly relname: string;
  readonly may_delete: boolean;
  readonly may_truncate: boolean;
  readonly may_update_table: boolean;
  readonly update_columns: string[];
}

const roleOf = (row: PolicyRow): PerTenantWriteRole | undefined =>
  row.for_owner ? 'owner' : row.for_operator ? OPERATOR_ROLE : undefined;

const matchesExpressions = (row: PolicyRow, expected: PerTenantWritePolicy): boolean =>
  COMMANDS[row.polcmd] === expected.command &&
  row.using_expr === expected.using &&
  row.check_expr === expected.check;

const matches = (row: PolicyRow, expected: PerTenantWritePolicy): boolean =>
  roleOf(row) === expected.role && matchesExpressions(row, expected);

function policyProblems(row: PolicyRow, rules: PerTenantTableRules | undefined): string[] {
  const name = `${row.relname}.${row.polname}`;
  const problems: string[] = [];
  if (row.for_public) problems.push(`${name}: policy for PUBLIC`);
  const reads = row.polcmd === 'r' || row.polcmd === '*';
  if (reads && !row.for_operator && row.using_expr !== TENANT_BOUND) {
    problems.push(`${name}: read not bound to the restaurant`);
  }
  if (row.polcmd !== 'r') {
    const expected = rules?.writePolicies ?? [];
    const role = roleOf(row);
    const roleAllowed = role === 'owner' || expected.some((policy) => policy.role === role);
    if (!roleAllowed) problems.push(`${name}: write not only for the owner`);
    // Ist schon die Rolle ein Befund, zaehlt hier nur noch, ob es den Ausdruck ueberhaupt gibt.
    const found = roleAllowed ? matches : matchesExpressions;
    if (!expected.some((policy) => found(row, policy))) {
      problems.push(`${name}: write not expected`);
    }
  }
  return problems;
}

function missingPolicyProblems(
  table: string,
  rules: PerTenantTableRules,
  policies: readonly PolicyRow[],
): string[] {
  return rules.writePolicies
    .filter((expected) => !policies.some((row) => row.relname === table && matches(row, expected)))
    .map((expected) => `${table}: expected ${expected.command} policy missing`);
}

function ownerProblems(row: OwnerRow, rules: PerTenantTableRules | undefined): string[] {
  const problems: string[] = [];
  if (row.may_delete) problems.push(`${row.relname}: owner may delete`);
  if (row.may_truncate) problems.push(`${row.relname}: owner may truncate`);
  if (row.may_update_table) {
    problems.push(`${row.relname}: owner may update the whole table`);
    return problems;
  }
  const allowed = rules?.ownerUpdateColumns ?? [];
  for (const column of row.update_columns) {
    if (!allowed.includes(column))
      problems.push(`${row.relname}: owner may update column ${column}`);
  }
  return problems;
}

export async function perTenantPolicyProblems(
  client: Client,
  tables: readonly string[],
  rulesByTable: Readonly<Record<string, PerTenantTableRules>>,
): Promise<string[]> {
  // Unmittelbar vergebene Rechte auf Tabelle und Spalten, ohne PostgreSQLs Grundrechte der Eigentuemerin (die stehen
  // mit `acldefault` darin, solange nie ein Recht vergeben oder entzogen wurde). Dazu `fluvo_app` auch ueber eine
  // Mitgliedschaft.
  const rights = await client.query<{ relname: string; grantee: string }>(
    `with acl as (
       select c.oid, c.relname, c.relowner, (aclexplode(coalesce(c.relacl, acldefault('r', c.relowner)))).grantee
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
        where c.relname = any($1::text[])
       union all
       select c.oid, c.relname, c.relowner, (aclexplode(a.attacl)).grantee
         from pg_class c
         join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
         join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
        where c.relname = any($1::text[]) and a.attacl is not null
     )
     select distinct acl.relname, case when acl.grantee = 0 then 'PUBLIC' else r.rolname end as grantee
       from acl
       left join pg_roles r on r.oid = acl.grantee
      where acl.grantee <> acl.relowner
        and acl.grantee is distinct from (select oid from pg_roles where rolname = $2)
     union
     select c.relname, $3
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname = any($1::text[])
        and (has_table_privilege($3, c.oid, $4) or has_any_column_privilege($3, c.oid, $5))
     order by 1, 2`,
    [tables, OPERATOR_ROLE, APP_ROLE, ANY_TABLE_PRIVILEGE, ANY_COLUMN_PRIVILEGE],
  );
  const owners = await client.query<OwnerRow>(
    `select c.relname,
            has_table_privilege(c.relowner, c.oid, 'DELETE') as may_delete,
            has_table_privilege(c.relowner, c.oid, 'TRUNCATE') as may_truncate,
            has_table_privilege(c.relowner, c.oid, 'UPDATE') as may_update_table,
            coalesce(array(select a.attname::text from pg_attribute a
                            where a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
                              and has_column_privilege(c.relowner, c.oid, a.attnum, 'UPDATE')
                            order by a.attnum), '{}') as update_columns
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname = any($1::text[])
      order by c.relname`,
    [tables],
  );
  const policies = await client.query<PolicyRow>(
    `select c.relname, p.polname, p.polcmd::text as polcmd,
            0 = any(p.polroles) as for_public,
            p.polroles = array[(select oid from pg_roles where rolname = $2)]::oid[] as for_operator,
            p.polroles = array[c.relowner]::oid[] as for_owner,
            pg_get_expr(p.polqual, p.polrelid) as using_expr,
            pg_get_expr(p.polwithcheck, p.polrelid) as check_expr
       from pg_policy p
       join pg_class c on c.oid = p.polrelid
       join pg_namespace n on n.oid = c.relnamespace and n.nspname = 'public'
      where c.relname = any($1::text[])
      order by c.relname, p.polname`,
    [tables, OPERATOR_ROLE],
  );
  return [
    ...tables
      .filter((table) => rulesByTable[table] === undefined)
      .map((table) => `${table}: no expected writes listed`),
    ...rights.rows.map((row) => `${row.relname}: right for ${row.grantee}`),
    ...owners.rows.flatMap((row) => ownerProblems(row, rulesByTable[row.relname])),
    ...policies.rows.flatMap((row) => policyProblems(row, rulesByTable[row.relname])),
    ...tables.flatMap((table) => {
      const rules = rulesByTable[table];
      return rules === undefined ? [] : missingPolicyProblems(table, rules, policies.rows);
    }),
  ];
}
