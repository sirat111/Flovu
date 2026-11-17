import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

// Die Konfiguration von drizzle-kit (Entwicklung: `pnpm db:migrate`) folgt derselben TLS-Einstellung
// wie alle anderen Wege zur Datenbank (Q32): `off` ausdrücklich ohne TLS, `verify-full` mit Prüfung
// gegen die genannte Stelle. Sie liest die Umgebung beim Laden; der Test lädt sie deshalb je Fall neu.
// Erfundene Zugangsdaten und Zertifikatsinhalt.

const ENV = {
  PGHOST: 'localhost',
  PGPORT: '5433',
  PGDATABASE: 'fluvo_beispiel',
  FLOVU_MIGRATOR_USER: 'fluvo_migrator',
  FLOVU_MIGRATOR_PASSWORD: 'nur-ein-beispiel',
};
const CA_CONTENT = 'erfundene-zertifizierungsstelle\n';

let dir: string;
let caFile: string;

beforeAll(() => {
  dir = mkdtempSync(join(tmpdir(), 'fluvo-drizzle-tls-'));
  caFile = join(dir, 'ca-erfunden.pem');
  writeFileSync(caFile, CA_CONTENT);
});

afterAll(() => {
  rmSync(dir, { recursive: true, force: true });
});

afterEach(() => {
  vi.unstubAllEnvs();
});

async function loadWith(env: Readonly<Record<string, string>>): Promise<unknown> {
  vi.resetModules();
  for (const [name, value] of Object.entries(env)) vi.stubEnv(name, value);
  const loaded: { default: unknown } = await import('../drizzle.config.js');
  return loaded.default;
}

describe('drizzle.config: TLS', () => {
  it('connects without TLS by default, explicitly', async () => {
    await expect(loadWith(ENV)).resolves.toMatchObject({ dbCredentials: { ssl: false } });
  });

  it('verifies certificate and host name against the named authority with verify-full', async () => {
    const config = await loadWith({
      ...ENV,
      FLOVU_PG_TLS: 'verify-full',
      FLOVU_PG_TLS_CA_FILE: caFile,
    });
    expect(config).toMatchObject({
      dbCredentials: { ssl: { ca: CA_CONTENT, rejectUnauthorized: true } },
    });
  });

  it('refuses to load with an unreadable certificate file, without naming its path', async () => {
    const missing = join(dir, 'fehlt.pem');
    let message = '';
    try {
      await loadWith({ ...ENV, FLOVU_PG_TLS: 'verify-full', FLOVU_PG_TLS_CA_FILE: missing });
    } catch (error) {
      message = error instanceof Error ? error.message : String(error);
    }
    expect(message).toContain('FLOVU_PG_TLS_CA_FILE');
    expect(message).not.toContain(missing);
  });
});
