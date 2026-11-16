import { checkDatabaseHost } from './local-database.js';

// Argumente des Umbau-Läufers (Migrationen auf dem Server, ADR 0064). Rein und ohne Datenbank: Er nimmt
// keine Schalter, was er tut, sagt allein die Umgebung. Jede Angabe wird abgelehnt statt ignoriert — ein
// vermeintliches `--dry-run` soll nie still einen echten Umbau auslösen.

export type ParsedMigrateArgs =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'usage' | 'remote_host' | 'invalid_ops_context' };

export const MIGRATE_USAGE =
  'Aufruf: node --import ./apps/api/demo/enable-ts.mjs apps/api/ops/migrate.ts (ohne Schalter; Zugang aus der Umgebung)';

export function parseMigrateArgs(
  argv: readonly string[],
  env: { readonly PGHOST?: string | undefined; readonly FLUVO_OPS_CONTEXT?: string | undefined },
): ParsedMigrateArgs {
  if (argv.length > 0) return { ok: false, error: 'usage' };
  const host = checkDatabaseHost(env);
  return host.ok ? { ok: true } : { ok: false, error: host.error };
}
