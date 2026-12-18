import type { OperatorTableGrant } from '@fluvo/db/maintenance';
import type { Client } from 'pg';

// Drei Vergleiche zwischen der Datenbank und `OPERATOR_TABLE_GRANTS` (ADR 0069, Nachtrag 2026-12-16 Punkt 5):
//  - die Rechte von `fluvo_operator` auf Tabelle und Spalten, in beide Richtungen: ein Recht über die Liste hinaus ist
//    ein Befund, ein gelistetes, das fehlt, ebenso. Die Liste selbst darf auf einer Tabelle je Restaurant weder
//    Einfügen noch Ändern für die ganze Tabelle nennen und Kennung und Anlagedatum nie unter den änderbaren Spalten;
//  - keines dieser Rechte darf `fluvo_operator` weitergeben (`WITH GRANT OPTION`). Die Abfragen auf das Recht selbst
//    sehen das nicht: Sie antworten mit und ohne Weitergabe gleich;
//  - eine Policy, die (auch) für `fluvo_operator` gilt, gibt es nur auf gelisteten Tabellen, in keinem Schema sonst.
// Bewusst nicht in `index.ts`, wie der Wächter in per-tenant-policies.ts.

const OPERATOR_ROLE = 'fluvo_operator';
const NEVER_CHANGED = ['tenant_id', 'created_at'];
// Alle Rechte-Arten einer Tabelle (PostgreSQL 17); die vier ersten gibt es auch je Spalte.
const COLUMN_PRIVILEGES = ['SELECT', 'INSERT', 'UPDATE', 'REFERENCES'] as const;
const TABLE_PRIVILEGES = [...COLUMN_PRIVILEGES, 'DELETE', 'TRUNCATE', 'TRIGGER', 'MAINTAIN'];

type Grants = Readonly<Record<string, OperatorTableGrant>>;
type ColumnPrivilege = (typeof COLUMN_PRIVILEGES)[number];

interface TableRow {
  readonly name: string;
  readonly privileges: string[];
}

interface ColumnRow {
  readonly name: string;
  readonly privilege: string;
  readonly column_name: string;
}

function listProblems(name: string, grant: OperatorTableGrant): string[] {
  if (grant.kind !== 'per_tenant') return [];
  const listed: readonly string[] = grant.table;
  return [
    ...['INSERT', 'UPDATE']
      .filter((privilege) => listed.includes(privilege))
      .map((privilege) => `${name}: list gives ${privilege} on the whole table`),
    ...NEVER_CHANGED.filter((column) => grant.updateColumns.includes(column)).map(
      (column) => `${name}: list lets ${column} change`,
    ),
  ];
}

function difference(
  name: string,
  what: (entry: string) => string,
  held: readonly string[],
  listed: readonly string[],
): string[] {
  return [
    ...held
      .filter((entry) => !listed.includes(entry))
      .map((entry) => `${name}: ${what(entry)} beyond the list`),
    ...listed
      .filter((entry) => !held.includes(entry))
      .map((entry) => `${name}: ${what(entry)} listed but missing`),
  ];
}

const listedColumns = (grant: OperatorTableGrant, privilege: ColumnPrivilege): readonly string[] =>
  privilege === 'INSERT' ? grant.insertColumns : privilege === 'UPDATE' ? grant.updateColumns : [];

export async function operatorGrantProblems(client: Client, grants: Grants): Promise<string[]> {
  const names = Object.keys(grants);
  const tables = await client.query<TableRow>(
    `select n.nspname || '.' || c.relname as name,
            array(select p from unnest($3::text[]) p where has_table_privilege($2, c.oid, p)) as privileges
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where n.nspname || '.' || c.relname = any($1::text[])`,
    [names, OPERATOR_ROLE, TABLE_PRIVILEGES],
  );
  const columns = await client.query<ColumnRow>(
    `select n.nspname || '.' || c.relname as name, p.privilege, a.attname::text as column_name
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
       join pg_attribute a on a.attrelid = c.oid and a.attnum > 0 and not a.attisdropped
       cross join unnest($3::text[]) as p(privilege)
      where n.nspname || '.' || c.relname = any($1::text[])
        and has_column_privilege($2, c.oid, a.attnum, p.privilege)
      order by 1, 2, 3`,
    [names, OPERATOR_ROLE, COLUMN_PRIVILEGES],
  );
  return Object.entries(grants).flatMap(([name, grant]) => {
    const table = tables.rows.find((row) => row.name === name);
    if (table === undefined) return [`${name}: listed table does not exist`];
    return [
      ...listProblems(name, grant),
      ...difference(name, (p) => `${p} on the table`, table.privileges, grant.table),
      // Ein Recht auf die ganze Tabelle gilt auch für jede Spalte; es ist oben schon verglichen.
      ...COLUMN_PRIVILEGES.filter((privilege) => !table.privileges.includes(privilege)).flatMap(
        (privilege) =>
          difference(
            name,
            (column) => `${privilege} on column ${column}`,
            columns.rows
              .filter((row) => row.name === name && row.privilege === privilege)
              .map((row) => row.column_name),
            listedColumns(grant, privilege),
          ),
      ),
    ];
  });
}

const withGrantOption = (privileges: readonly string[]): string =>
  privileges.map((privilege) => `${privilege} WITH GRANT OPTION`).join(', ');

// Jede Tabelle oder Sicht außerhalb der Kataloge, deren Rechte `fluvo_operator` ganz oder für eine Spalte weitergeben darf.
export async function passableOperatorRights(client: Client): Promise<string[]> {
  const result = await client.query<{ name: string }>(
    `select n.nspname || '.' || c.relname as name
       from pg_class c
       join pg_namespace n on n.oid = c.relnamespace
      where c.relkind in ('r', 'p', 'v', 'm', 'f')
        and n.nspname <> 'information_schema' and n.nspname !~ '^pg_'
        and (has_table_privilege($1, c.oid, $2) or has_any_column_privilege($1, c.oid, $3))
      order by 1`,
    [OPERATOR_ROLE, withGrantOption(TABLE_PRIVILEGES), withGrantOption(COLUMN_PRIVILEGES)],
  );
  return result.rows.map((row) => `${row.name}: ${OPERATOR_ROLE} may pass its right on`);
}

export async function unlistedOperatorPolicies(client: Client, grants: Grants): Promise<string[]> {
  const policies = await client.query<{ policy: string }>(
    `select n.nspname || '.' || c.relname || '.' || p.polname as policy
       from pg_policy p
       join pg_class c on c.oid = p.polrelid
       join pg_namespace n on n.oid = c.relnamespace
      where (select oid from pg_roles where rolname = $1) = any(p.polroles)
        and n.nspname || '.' || c.relname <> all($2::text[])
      order by 1`,
    [OPERATOR_ROLE, Object.keys(grants)],
  );
  return policies.rows.map(
    (row) => `${row.policy}: policy for ${OPERATOR_ROLE} on an unlisted table`,
  );
}
