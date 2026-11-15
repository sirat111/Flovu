// Setup-Datei nur für das Vitest-Projekt `db` (`pnpm test:db`).
// Lädt die lokale Umgebungsdatei aus dem Repo-Wurzelordner (Node-Standardpfad relativ zum
// Arbeitsverzeichnis, pnpm startet an der Wurzel), bevor die DB-Tests ihre Umgebung prüfen. Nur mit
// dem Kennzeichen von `pnpm check:throwaway` (eigene Datenbank) gilt stattdessen die Umgebung.
// Fehlt etwas, bricht der Lauf mit den Namen der fehlenden Werte ab, statt still mit Standardwerten
// zu laufen. Welche Quelle gilt, entscheidet `resolveTestEnvSource`.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { checkLoadedTestEnv, resolveTestEnvSource } from './helpers/test-env-source.js';

const envFile = resolve(process.cwd(), '.env');
const source = resolveTestEnvSource(process.env, existsSync(envFile));

if (source.kind === 'missing' || source.kind === 'invalid' || source.kind === 'no-source') {
  throw new Error(source.message);
}
if (source.kind === 'file') {
  process.loadEnvFile(envFile);
  const loaded = checkLoadedTestEnv(process.env);
  if (!loaded.ok) throw new Error(loaded.message);
}
