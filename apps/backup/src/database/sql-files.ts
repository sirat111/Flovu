// Feste SQL-Texte aus diesem Ordner. Parameter gehen nur als $1 an den Treiber; zusammengesetzt wird
// nichts. Die Prüfungen nach dem Zurückspielen teilt sich der Container mit tools/pilot-db.
import { readFileSync } from 'node:fs';

const sql = (name: string): string =>
  readFileSync(new URL(`./sql/${name}`, import.meta.url), 'utf8');

export const ROLE_SELF_CHECK_SQL = sql('role-self-check.sql');
export const SECURITY_CATALOGUE_SQL = sql('security-catalogue.sql');
export const TENANT_CONTEXT_PROBE_SQL = sql('tenant-context-probe.sql');
export const OWNERSHIP_SQL = sql('ownership.sql');
export const MIGRATION_STATE_SQL = sql('migration-state.sql');
export const REGISTER_AFTER_SQL = sql('register-after.sql');
export const REGISTER_ENTRY_AT_SQL = sql('register-entry-at.sql');
export const REGISTER_SNAPSHOT_SQL = sql('register-snapshot.sql');
