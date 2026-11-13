// Gemeinsame Vorbedingungen der Betreiber-Skripte (ADR 0026 Teilentscheidung 6-A).

type Env = Readonly<Record<string, string | undefined>>;

// Die Skripte arbeiten nur gegen eine Datenbank auf diesem Rechner (lokal oder per SSH-Tunnel), nie unmittelbar
// gegen einen entfernten Server.
const LOCAL_HOSTS: readonly string[] = ['localhost', '127.0.0.1', '::1'];

export function isLocalHost(host: string | undefined): boolean {
  return LOCAL_HOSTS.includes(host ?? '');
}

// Unter einer Testkennung nimmt der Laufzeit-Pool Test-Defaults und schriebe womoeglich in eine andere Datenbank
// als die, in der der Migrator das Restaurant angelegt hat.
export function isTestEnvironment(env: Env): boolean {
  return (env['VITEST'] ?? '') !== '' || env['NODE_ENV'] === 'test';
}
