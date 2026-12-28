import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from '@fluvo/schemas/zod';
import { afterEach, describe, expect, it } from 'vitest';
import {
  appRoot,
  astroBin,
  astroSettingsWritten,
  astroStarter,
  OWN_CACHE_ENV,
  ownCacheConfig,
  runNode,
  telemetryProbeEnv,
} from './astro-run.js';

// Astro erhebt ohne Abschaltung Nutzungsdaten und schickt sie an seinen Hersteller. Die Website schaltet das auf jedem
// Weg ab: Die Skripte starten Astro nur über den eigenen Starter, der die Abschaltung vor Astros erstem Schritt setzt;
// die Konfiguration setzt sie für direkte Aufrufe noch einmal. Dass der Bau über den Starter nichts erhebt, prüft
// `rendered.test.ts` am echten Bau.

const PackageScriptsSchema = z.object({ scripts: z.record(z.string(), z.string()) });
const scripts = PackageScriptsSchema.parse(
  JSON.parse(readFileSync(join(appRoot, 'package.json'), 'utf8')),
).scripts;

// `astro` als eigener Befehl, nicht als Teil eines Pfads oder Namens.
const CALLS_ASTRO = /(?:^|[\s;&|(])(?:npx\s+|pnpm\s+(?:exec\s+)?)?astro(?:\s|$)/;
const VIA_STARTER = /^node \.\/scripts\/astro\.mjs(?:\s|$)/;

describe('scripts of the site', () => {
  it('build through the starter', () => {
    expect(scripts['build']).toBe('node ./scripts/astro.mjs build');
  });

  it.each(Object.entries(scripts))('%s does not call Astro directly', (_name, command) => {
    expect(command).not.toMatch(CALLS_ASTRO);
    if (command.includes('astro')) expect(command).toMatch(VIA_STARTER);
  });
});

describe('telemetry of Astro called directly', () => {
  let settingsRoot = '';
  let cacheRoot = '';

  afterEach(() => {
    if (settingsRoot !== '') rmSync(settingsRoot, { recursive: true, force: true });
    if (cacheRoot !== '') rmSync(cacheRoot, { recursive: true, force: true });
  });

  it('stays off because the configuration switches it off', async ({ signal }) => {
    settingsRoot = mkdtempSync(join(tmpdir(), 'flovu-site-astro-'));
    cacheRoot = mkdtempSync(join(tmpdir(), 'flovu-site-cache-'));
    // `sync` lädt die Konfiguration und meldet danach eine Sitzung, baut aber nichts.
    const run = await runNode([astroBin, 'sync', '--config', ownCacheConfig], {
      cwd: appRoot,
      env: { ...telemetryProbeEnv(process.env, settingsRoot), [OWN_CACHE_ENV]: cacheRoot },
      signal,
    });
    expect(run.status, `${run.stdout}\n${run.stderr}`).toBe(0);
    expect(astroSettingsWritten(settingsRoot)).toEqual([]);
    expect(readdirSync(cacheRoot)).toContain('vite-sync');
  }, 90_000);
});

// Seit der Umbenennung heißen die Einstellungen FLOVU_… (ADR 0063). Ein alter Name würde still übergangen, und der Bau
// nähme die öffentlichen Beispiele statt des gemeinten Ordners. Die Konfiguration bricht deshalb ab, bevor sie etwas
// liest.
describe('old setting names at build time', () => {
  let cacheRoot = '';

  afterEach(() => {
    if (cacheRoot !== '') rmSync(cacheRoot, { recursive: true, force: true });
  });

  it('stop the configuration and name the old and the new name, never the value', async ({
    signal,
  }) => {
    cacheRoot = mkdtempSync(join(tmpdir(), 'flovu-site-cache-'));
    const marker = 'wert-marke-5c1e';
    // `sync` lädt die Konfiguration, baut aber nichts.
    const run = await runNode([astroStarter, 'sync', '--config', ownCacheConfig], {
      cwd: appRoot,
      env: { ...process.env, FLUVO_SITE_AUFTRITTE_DIR: marker, [OWN_CACHE_ENV]: cacheRoot },
      signal,
    });
    expect(run.status).not.toBe(0);
    const output = `${run.stdout}${run.stderr}`;
    expect(output).toContain('FLUVO_SITE_AUFTRITTE_DIR');
    expect(output).toContain('FLOVU_SITE_AUFTRITTE_DIR');
    expect(output).not.toContain(marker);
  }, 90_000);
});
