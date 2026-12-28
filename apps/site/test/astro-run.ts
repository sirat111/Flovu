import { spawn } from 'node:child_process';
import { readdirSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

// Gemeinsame Hilfen für Tests, die Astros Befehlszeile wirklich starten.

export const appRoot = fileURLToPath(new URL('..', import.meta.url));
// Der eigene Starter, über den die Skripte der Website Astro aufrufen.
export const astroStarter = join(appRoot, 'scripts', 'astro.mjs');
// Astros Befehlszeile ohne den Starter, wie bei einem direkten `pnpm exec astro`.
export const astroBin = join(
  createRequire(join(appRoot, 'package.json')).resolve('astro/package.json'),
  '..',
  'bin',
  'astro.mjs',
);
// Die Konfiguration der Website mit eigenem Cache-Ordner je Prozess; jeder Astro-Aufruf eines Tests nimmt sie, mit
// einem frischen Ordner in `OWN_CACHE_ENV`.
// Relativ zum Ordner der Website: Astro hängt `--config` stets an diesen an, auch einen absoluten Pfad.
export const ownCacheConfig = 'test/own-cache.astro.config.ts';
export const OWN_CACHE_ENV = 'FLOVU_SITE_TEST_CACHE_DIR';

/**
 * Umgebung, in der sich zeigt, ob Astro Nutzungsdaten erheben würde. Astro legt seine Einstellungen samt anonymer
 * Kennung erst an, wenn es die Nutzungsdaten für eingeschaltet hält; abgeschaltet liest und schreibt es dort nichts.
 * Der Ordner dafür zeigt hier in einen eigenen Wegwerf-Ordner (Windows: APPDATA, Linux: XDG_CONFIG_HOME, macOS: HOME),
 * damit der Test das Profil des Rechners nicht berührt. `DEBUG` hält Astro vom Senden ab, falls die Nutzungsdaten
 * doch an sind: Dann schreibt es die Meldung nur ins Protokoll. Eine von außen gesetzte Abschaltung wird entfernt,
 * sonst bewiese der Test nichts.
 */
export function telemetryProbeEnv(
  base: NodeJS.ProcessEnv,
  settingsRoot: string,
): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {
    ...base,
    APPDATA: settingsRoot,
    XDG_CONFIG_HOME: settingsRoot,
    HOME: settingsRoot,
    DEBUG: 'astro:telemetry',
  };
  delete env['ASTRO_TELEMETRY_DISABLED'];
  delete env['TELEMETRY_DISABLED'];
  return env;
}

/** Was Astro im Wegwerf-Ordner für seine Einstellungen angelegt hat. */
export function astroSettingsWritten(settingsRoot: string): string[] {
  return readdirSync(settingsRoot, { recursive: true, encoding: 'utf8' });
}

export interface NodeRun {
  readonly status: number | null;
  readonly stdout: string;
  readonly stderr: string;
}

/**
 * Startet Node mit `args` und wartet auf das Ende. Eine eigene Frist gibt es nicht: `signal` kommt vom Test, der Prozess
 * endet also mit dessen Zeitgrenze und nie davor.
 */
export function runNode(
  args: readonly string[],
  options: { readonly cwd: string; readonly env: NodeJS.ProcessEnv; readonly signal: AbortSignal },
): Promise<NodeRun> {
  return new Promise((resolve, reject) => {
    const child = spawn(process.execPath, args, {
      cwd: options.cwd,
      env: options.env,
      stdio: ['ignore', 'pipe', 'pipe'],
      signal: options.signal,
    });
    let stdout = '';
    let stderr = '';
    child.stdout.setEncoding('utf8').on('data', (chunk: string) => {
      stdout += chunk;
    });
    child.stderr.setEncoding('utf8').on('data', (chunk: string) => {
      stderr += chunk;
    });
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, stdout, stderr }));
  });
}
