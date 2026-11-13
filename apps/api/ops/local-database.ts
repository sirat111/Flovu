// Gemeinsame Schranken der Betreiber-Skripte (ADR 0026 Nachtrag 2026-11-11).

// Die Skripte arbeiten nur gegen eine Datenbank auf diesem Rechner (lokal oder per SSH-Tunnel), nie
// unmittelbar gegen einen entfernten Server.
export const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];

// Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und arbeitete womoeglich gegen eine
// andere Datenbank als die gemeinte.
export function isTestEnvironment(env: Readonly<Record<string, string | undefined>>): boolean {
  return (env['VITEST'] ?? '') !== '' || env['NODE_ENV'] === 'test';
}
