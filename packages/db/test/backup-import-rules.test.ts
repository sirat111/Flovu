import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { IConfiguration } from 'dependency-cruiser';
import { describe, expect, it } from 'vitest';
import { violationNamesFor } from './helpers/depcruise.js';

// Der Sicherungs-Container (ADR 0062 D4) ist ein Node-Programm, keine Oberfläche: Er darf
// Node-Bausteine nutzen, aber kein Repo-Paket. `pg` gehört nur in seinen Ordner src/database/, die
// S3-Bibliothek nur in den Speicher-Adapter src/storage/s3.ts (Regel 10). Gegenprobe: Fixtures unter
// `apps/backup/__fixtures__/` brechen je eine Regel und müssen genau diese verletzen.

const require = createRequire(import.meta.url);
const configPath = fileURLToPath(new URL('../../../.dependency-cruiser.cjs', import.meta.url));

function fixture(name: string): string {
  return fileURLToPath(new URL(`../../../apps/backup/__fixtures__/${name}`, import.meta.url));
}

function loadConfig(): IConfiguration {
  // Konfigurationsform von dependency-cruiser (dokumentiert).
  return require(configPath) as IConfiguration;
}

describe('backup container import rules', () => {
  it.each(['backup-allowed-deps', 'no-direct-pg', 's3-only-in-storage-adapter'])(
    'has the rule %s with severity error',
    (name) => {
      const rule = loadConfig().forbidden?.find((r) => r.name === name);
      expect(rule, `rule ${name} missing in .dependency-cruiser.cjs`).toBeDefined();
      expect(rule?.severity).toBe('error');
    },
  );

  it('flags a backup file that imports @fluvo/core (backup-allowed-deps)', async () => {
    expect(await violationNamesFor(fixture('imports-core'))).toContain('backup-allowed-deps');
  });

  it('does not treat the backup container as a surface app', async () => {
    expect(await violationNamesFor(fixture('imports-core'))).not.toContain('app-allowed-deps');
  });

  it('flags pg outside the postgres folder of the backup container (no-direct-pg)', async () => {
    expect(await violationNamesFor(fixture('pg-outside-adapter'))).toContain('no-direct-pg');
  });

  it('allows Node builtins and npm packages in the backup container', async () => {
    const names = await violationNamesFor(fixture('pg-outside-adapter'));
    expect(names).not.toContain('app-src-no-node-builtins');
    expect(names).not.toContain('app-allowed-deps');
    expect(names).not.toContain('backup-allowed-deps');
  });

  it('flags the S3 library outside the storage adapter (s3-only-in-storage-adapter)', async () => {
    const names = await violationNamesFor(fixture('s3-outside-adapter'));
    expect(names).toContain('s3-only-in-storage-adapter');
    expect(names).not.toContain('backup-allowed-deps');
    expect(names).not.toContain('app-allowed-deps');
  });
});
