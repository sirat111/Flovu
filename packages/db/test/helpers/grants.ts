import type { Client } from 'pg';

// Rechte-Abfragen fuer die Grant-Tests: Was darf die Laufzeitrolle `fluvo_app` an einer Tabelle
// bzw. Spalte? Die Grants sind die zweite Sperre neben der RLS (Regel 6/7: append-only).

export const APP_ROLE = process.env['FLOVU_APP_USER'] ?? 'fluvo_app';

export async function hasTablePrivilege(
  client: Client,
  table: string,
  privilege: string,
): Promise<boolean> {
  const res = await client.query<{ has: boolean }>(
    `select has_table_privilege($1, $2, $3) as has`,
    [APP_ROLE, `public.${table}`, privilege],
  );
  return res.rows[0]?.has ?? false;
}

export async function hasColumnUpdatePrivilege(
  client: Client,
  table: string,
  column: string,
): Promise<boolean> {
  const res = await client.query<{ has: boolean }>(
    `select has_column_privilege($1, $2, $3, 'UPDATE') as has`,
    [APP_ROLE, `public.${table}`, column],
  );
  return res.rows[0]?.has ?? false;
}
