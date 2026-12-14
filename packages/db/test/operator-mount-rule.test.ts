import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { violationsFor } from './helpers/depcruise.js';

// Einhängestelle der Betreiber-Wege (ADR 0071): `app.ts` hängt `/api/operator` ein, also erreicht jeder, der die App
// baut (Server, Tests, Vorführung), den Betreiber-Zugang über sie. Dieser eine Weg ist erlaubt. Unmittelbar
// importieren darf Betreiber-Code nur, wer ihn erreichen darf, und die Einhängestelle nur den Betreiber-Ordner der API.

const DIRECT_RULE = 'operator-code-imported-only-by-operator-places';
const MOUNT_RULE = 'operator-mount-only-through-api-folder';
const UNREACHABLE_RULE = 'operator-db-unreachable-outside-operator-code';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

describe('operator-code-imported-only-by-operator-places rule', () => {
  it('flags a test helper that imports the operator sign-in directly', async () => {
    expect(
      await violationsFor(at('../../../apps/api/__fixtures__/operator-direct-import')),
    ).toContainEqual({
      rule: DIRECT_RULE,
      from: 'apps/api/__fixtures__/operator-direct-import/test/helpers/operator-probe.ts',
    });
  });

  // Sitzungs-Hook und Ordner der Zugriffs-Sitzung bekommen die Kontoprüfung von der Einhängestelle hereingereicht
  // (ADR 0075 Nachtrag 2026-12-14 Punkt 5); unmittelbar importieren sie keinen Betreiber-Code.
  it.each([
    ['the staff access folder importing the operator folder', 'src/staff-access/redeem-route.ts'],
    ['the session hook importing the operator sign-in', 'src/plugins/auth.ts'],
  ])('flags %s', async (_label, file) => {
    const fixture = 'apps/api/__fixtures__/operator-staff-access';
    expect(await violationsFor(at(`../../../${fixture}`))).toContainEqual({
      rule: DIRECT_RULE,
      from: `${fixture}/${file}`,
    });
  });

  it('finds nothing in the real API, its tests and the demo', async () => {
    for (const dir of [
      '../../../apps/api/src',
      '../../../apps/api/test',
      '../../../apps/api/demo',
    ]) {
      const found = (await violationsFor(at(dir))).filter((v) =>
        [DIRECT_RULE, MOUNT_RULE, UNREACHABLE_RULE].includes(v.rule),
      );
      expect(found, dir).toEqual([]);
    }
  }, 120_000);
});

describe('operator mount in .dependency-cruiser.cjs', () => {
  const config: unknown = createRequire(import.meta.url)(at('../../../.dependency-cruiser.cjs'));
  const mount = () =>
    z
      .object({
        operatorMount: z.object({
          mount: z.array(z.string()).min(1),
          appBuilders: z.array(z.string()).min(1),
        }),
      })
      .parse(config).operatorMount;
  const matches = (patterns: readonly string[], path: string): boolean =>
    patterns.some((pattern) => new RegExp(pattern).test(path));

  it.each(['apps/api/src/app.ts', 'apps/api/src/server.ts'])('treats %s as the mount', (path) => {
    expect(matches(mount().mount, path)).toBe(true);
  });

  it.each([
    'apps/api/src/routes/orders.ts',
    'apps/api/src/app.ts.bak',
    'apps/api/src/plugins/security-headers.ts',
    'apps/api/ops/create-tenant.ts',
    'packages/core/src/index.ts',
  ])('does not treat %s as the mount or as building the app', (path) => {
    expect(matches(mount().mount, path)).toBe(false);
    expect(matches(mount().appBuilders, path)).toBe(false);
  });

  it.each(['apps/api/test/auth-login.db.test.ts', 'apps/api/demo/demo.ts'])(
    'counts %s among those that build the app',
    (path) => {
      expect(matches(mount().appBuilders, path)).toBe(true);
    },
  );
});
