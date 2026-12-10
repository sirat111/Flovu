// Sperre der Hilfsskripte, die Betreiber-Konten mit vorgegebenen Zugangsdaten anlegen oder abschalten (Browser-Tests,
// lokale Vorfuehrung). Solche Konten gehoeren nie in eine echte Datenbank: Abbruch im Produktions-Image und immer
// dann, wenn der Datenbank-Rechner der Betreiber-Verbindung (`PGHOST`) nicht Loopback ist — auch kein Tunnel-Name und
// kein Dienstname wie `db`. Die Meldungen nennen nie den Wert.

const LOOPBACK_DATABASE_HOSTS: ReadonlySet<string> = new Set(['127.0.0.1', '::1', 'localhost']);

export type DemoDatabaseCheck =
  { readonly ok: true } | { readonly ok: false; readonly reason: 'production' | 'remote_database' };

export function checkDemoDatabase(
  env: Readonly<Record<string, string | undefined>>,
): DemoDatabaseCheck {
  if (env['NODE_ENV'] === 'production') return { ok: false, reason: 'production' };
  if (!LOOPBACK_DATABASE_HOSTS.has(env['PGHOST'] ?? '')) {
    return { ok: false, reason: 'remote_database' };
  }
  return { ok: true };
}

export const DEMO_DATABASE_MESSAGES: Readonly<
  Record<Extract<DemoDatabaseCheck, { ok: false }>['reason'], string>
> = {
  production: 'Abbruch: Testkonten nie mit NODE_ENV=production.',
  remote_database:
    'Abbruch: Testkonten nur gegen eine Datenbank auf diesem Rechner (PGHOST 127.0.0.1, ::1 oder localhost).',
};

// Fuer die Skripte: bricht mit fester Meldung ab, bevor eine Verbindung entsteht.
export function assertDemoDatabase(env: Readonly<Record<string, string | undefined>>): void {
  const check = checkDemoDatabase(env);
  if (check.ok) return;
  process.stderr.write(`${DEMO_DATABASE_MESSAGES[check.reason]}\n`);
  process.exit(2);
}
