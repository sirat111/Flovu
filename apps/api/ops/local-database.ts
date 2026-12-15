// Gemeinsame Schranken der Betreiber-Skripte (ADR 0026 Nachtrag 2026-11-11, ADR 0064).

// Die Skripte arbeiten nur gegen eine Datenbank auf diesem Rechner (lokal oder per SSH-Tunnel), nie
// unmittelbar gegen einen entfernten Server.
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];

// Einzige weitere Ausnahme: der Betreiber-Container der Server-Aufstellung. Dort heißt die Datenbank
// genau `db` (Dienstname im Datenbank-Netz) und ist nur aus diesem Netz erreichbar. Die Kennung setzt die
// Compose-Datei des Servers; ohne sie bleibt `db` ein fremder Rechner. Die Befehle der Telefon-KI laufen im
// Programm-Container (ADR 0064 Nachtrag 2026-12-14), dort gibt sie der Aufrufer je Befehl mit.
const SERVER_CONTAINER_CONTEXT = 'server-container';
const SERVER_CONTAINER_HOST = 'db';

export type DatabaseHostCheck =
  | { readonly ok: true }
  | { readonly ok: false; readonly error: 'remote_host' | 'invalid_ops_context' };

export function checkDatabaseHost(env: {
  readonly PGHOST?: string | undefined;
  readonly FLOVU_OPS_CONTEXT?: string | undefined;
}): DatabaseHostCheck {
  // Wie bei den übrigen Kennungen der Umgebung zählt leer als nicht gesetzt.
  const context = env.FLOVU_OPS_CONTEXT ?? '';
  // Eine unbekannte Kennung wird abgelehnt statt still übergangen: Ein Tippfehler soll nie die Schranke
  // verschieben.
  if (context !== '' && context !== SERVER_CONTAINER_CONTEXT) {
    return { ok: false, error: 'invalid_ops_context' };
  }
  const host = env.PGHOST ?? '';
  if (LOCAL_HOSTS.includes(host)) return { ok: true };
  if (context === SERVER_CONTAINER_CONTEXT && host === SERVER_CONTAINER_HOST) return { ok: true };
  return { ok: false, error: 'remote_host' };
}

// Feste Meldungen der Schranke für alle Betreiber-Skripte; sie nennen nie den Wert der Variablen.
export const DATABASE_HOST_MESSAGES: Readonly<
  Record<Extract<DatabaseHostCheck, { ok: false }>['error'], string>
> = {
  remote_host:
    'Abbruch: Das Skript arbeitet nur gegen eine Datenbank auf diesem Rechner (PGHOST lokal) oder im Container des Servers gegen db (FLOVU_OPS_CONTEXT=server-container).',
  invalid_ops_context:
    'Abbruch: FLOVU_OPS_CONTEXT ist unbekannt (erlaubt: leer oder server-container).',
};

// Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und arbeitete womoeglich gegen eine
// andere Datenbank als die gemeinte.
export function isTestEnvironment(env: Readonly<Record<string, string | undefined>>): boolean {
  return (env['VITEST'] ?? '') !== '' || env['NODE_ENV'] === 'test';
}
