import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import type { IConfiguration } from 'dependency-cruiser';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { violationsFor } from './helpers/depcruise.js';

// Server und Befehl melden sich beide als `fluvo_operator` an; die Datenbank kann sie nicht unterscheiden. Dass Konten
// nur per Befehl angelegt, entsperrt, abgeschaltet und mit neuem Passwort oder Code versehen werden, ist deshalb eine
// Regel im Code (ADR 0070 Punkt 6): Die Konto-Schreibfunktionen `@fluvo/core/operator-account-admin` erreicht der
// Web-Teil `apps/api/src/**` über keinen Weg, nur die Befehle `apps/api/ops/operator-*`. Gegenprobe: Fixtures unter
// `apps/api/__fixtures__/operator-account-admin-route/`.

const RULE = 'operator-account-admin-only-from-commands';

const require = createRequire(import.meta.url);
const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));
const configPath = at('../../../.dependency-cruiser.cjs');

function loadConfig(): IConfiguration {
  // Konfigurationsform von dependency-cruiser (dokumentiert).
  return require(configPath) as IConfiguration;
}

const fixture = at('../../../apps/api/__fixtures__/operator-account-admin-route');
const base = 'apps/api/__fixtures__/operator-account-admin-route';

describe('operator-account-admin-only-from-commands rule', () => {
  it('exists with severity error', () => {
    const rule = loadConfig().forbidden?.find((r) => r.name === RULE);
    expect(rule, `rule ${RULE} missing in .dependency-cruiser.cjs`).toBeDefined();
    expect(rule?.severity).toBe('error');
  });

  it('flags an operator route of the web part that imports the account writes', async () => {
    expect(await violationsFor(fixture)).toContainEqual({
      rule: RULE,
      from: `${base}/src/operator/sign-in-route.ts`,
    });
  });

  it('flags a web file that reaches the account writes through another file', async () => {
    expect(await violationsFor(fixture)).toContainEqual({
      rule: RULE,
      from: `${base}/src/routes/relayed.ts`,
    });
  });

  it('does not flag a command on the server', async () => {
    const froms = (await violationsFor(fixture)).filter((v) => v.rule === RULE).map((v) => v.from);
    expect(froms).not.toContain(`${base}/ops/operator-unlock.ts`);
  });

  it('finds nothing in the real web part', async () => {
    const found = await violationsFor(at('../../../apps/api/src'));
    expect(found.filter((v) => v.rule === RULE)).toEqual([]);
  });
});

// Die Tests des Betreiber-Codes in Kern und API dürfen den Betreiber-Zugang erreichen, sind aber selbst kein
// Betreiber-Code — wie die Tests von packages/db.
describe('test places for operator code in .dependency-cruiser.cjs', () => {
  const config: unknown = createRequire(import.meta.url)(configPath);
  const places = () =>
    z
      .object({
        operatorPlaces: z.object({
          mayReachOperatorDb: z.array(z.string()).min(1),
          operatorCode: z.array(z.string()).min(1),
        }),
      })
      .parse(config).operatorPlaces;
  const matches = (patterns: readonly string[], path: string): boolean =>
    patterns.some((pattern) => new RegExp(pattern).test(path));

  it.each([
    'packages/core/test/operator-auth/sign-in.db.test.ts',
    'apps/api/test/operator/operator-routes.db.test.ts',
  ])('lets %s reach the operator access without counting it as operator code', (path) => {
    expect(matches(places().mayReachOperatorDb, path)).toBe(true);
    expect(matches(places().operatorCode, path)).toBe(false);
  });

  it.each([
    'packages/core/test/sign-in.db.test.ts',
    'apps/api/test/auth-login.db.test.ts',
    'apps/api/test/helpers/auth-fixture.ts',
  ])('keeps %s away from the operator access', (path) => {
    expect(matches(places().mayReachOperatorDb, path)).toBe(false);
  });
});
