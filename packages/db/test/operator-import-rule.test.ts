import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { violationNamesFor, violationsFor } from './helpers/depcruise.js';
import * as runtimeEntry from '@fluvo/db';
import * as testingEntry from '@fluvo/db/testing';

// Der Betreiber-Zugang `@fluvo/db/operator` meldet sich als `fluvo_operator` an (ADR 0069 A). Importieren
// dürfen ihn nur sein eigener Ordner, die Tests von packages/db, der Betreiber-Ordner des Abrechnungs-Moduls,
// die Betreiber-Anmeldung im Kern, der Betreiber-Ordner der API und deren Betreiber-Skripte. Umgekehrt
// erreicht Betreiber-Code die Datenbank nur über diesen Zugang, nie über den Restaurant-Weg `@fluvo/db`.
// Gegenprobe: Fixtures außerhalb dieser Orte müssen die jeweilige Regel verletzen.

const RESTAURANT_PATH_RULE = 'operator-code-only-via-operator-db';
const UNREACHABLE_RULE = 'operator-db-unreachable-outside-operator-code';
const ALLOWED_DB_RULE = 'operator-code-reaches-only-allowed-db';
const OPERATOR_CLIENT_RULE = 'operator-client-stays-out-of-test-helpers';

const at = (rel: string): string => fileURLToPath(new URL(rel, import.meta.url));

const OUTSIDE_OPERATOR_CODE: ReadonlyArray<readonly [string, string]> = [
  ['core outside the operator sign-in', at('../../core/__fixtures__/operator-outside-auth')],
  ['api outside the operator folder', at('../../../apps/api/__fixtures__/operator-outside-api')],
  ['a re-export elsewhere in packages/db', at('../__fixtures__/operator-reexport')],
];

// Ein unmittelbarer Import ist der kürzeste Weg, den die Regel über beliebig viele Schritte meldet.
describe('operator-db-unreachable-outside-operator-code rule, direct import', () => {
  it.each(OUTSIDE_OPERATOR_CODE)(
    'flags an import of the operator access from %s',
    async (_label, fixture) => {
      const names = await violationNamesFor(fixture);
      expect(names).toContain(UNREACHABLE_RULE);
    },
  );
});

describe('operator-code-only-via-operator-db rule', () => {
  it('flags operator code that imports the restaurant path @fluvo/db', async () => {
    const names = await violationNamesFor(
      at('../../../apps/api/__fixtures__/operator-restaurant-path'),
    );
    expect(names).toContain(RESTAURANT_PATH_RULE);
  });
});

// Über mehrere Schritte: Ein Ort außerhalb des Betreiber-Bereichs erreicht den Betreiber-Zugang über einen
// Betreiber-Ort, der ihn weiterreicht, oder über eine Testdatei, die die Test-Helfer weiterreichen. Gemeldet
// wird der Anfang der Kette, nicht nur das letzte Glied.
describe('operator-db-unreachable-outside-operator-code rule', () => {
  it.each([
    [
      'a restaurant route through an operator relay',
      at('../../../apps/api/__fixtures__/operator-relay'),
      'apps/api/__fixtures__/operator-relay/src/routes/orders.ts',
    ],
    [
      'the testing entry through a test file',
      at('../__fixtures__/operator-test-helpers'),
      'packages/db/__fixtures__/operator-test-helpers/test/helpers/index.ts',
    ],
  ])('flags %s', async (_label, fixture, start) => {
    const found = await violationsFor(fixture);
    expect(found).toContainEqual({ rule: UNREACHABLE_RULE, from: start });
    // Der Weiterreicher selbst ist ein Betreiber-Ort bzw. eine Testdatei und darf den Zugang benutzen. Gemeldet
    // wird je erreichter Datei des Zugangs, deshalb die Menge der Anfänge.
    const starts = new Set(found.filter((v) => v.rule === UNREACHABLE_RULE).map((v) => v.from));
    expect([...starts]).toEqual([start]);
  });
});

// Betreiber-Code erreicht den Eingang des Restaurant-Wegs auch nicht über einen Zwischenschritt: ein eigenes
// Modul, das ihn importiert, oder `@fluvo/core`, das auf ihm aufbaut. Der Eingang steht nicht auf der Positivliste.
describe('operator-code-reaches-only-allowed-db rule, restaurant entry through an intermediate', () => {
  const fixture = at('../../../apps/api/__fixtures__/operator-via-intermediate');
  const base = 'apps/api/__fixtures__/operator-via-intermediate/src/operator';

  it.each([
    ['an intermediate module', `${base}/via-shared.ts`],
    ['@fluvo/core', `${base}/via-core.ts`],
  ])('flags operator code that reaches @fluvo/db through %s', async (_label, start) => {
    expect(await violationsFor(fixture)).toContainEqual({
      rule: ALLOWED_DB_RULE,
      from: start,
    });
  });

  it('does not flag the intermediate module, which is no operator code', async () => {
    const froms = (await violationsFor(fixture))
      .filter((v) => v.rule === ALLOWED_DB_RULE)
      .map((v) => v.from);
    expect(froms.every((from) => from.startsWith(`${base}/`))).toBe(true);
  });
});

// Positivliste: Betreiber-Code, der Zugang selbst eingeschlossen, erreicht in packages/db über beliebig viele
// Schritte nur den Betreiber-Eingang, das Kern-Modul ohne App-Pool, die TLS-Einstellung und das Schema — nie
// with-tenant, den Laufzeit-Pool, den Restaurant-Eingang, den Wartungs-Eingang oder die Test-Helfer.
describe('operator-code-reaches-only-allowed-db rule', () => {
  const ownImports = at('../__fixtures__/operator-own-imports');
  const ownBase = 'packages/db/__fixtures__/operator-own-imports/src/operator';
  const opsHelpers = at('../../../apps/api/__fixtures__/operator-ops-helpers');
  const opsBase = 'apps/api/__fixtures__/operator-ops-helpers/ops';

  it.each([
    ['the operator access importing with-tenant', ownImports, `${ownBase}/via-with-tenant.ts`],
    [
      'the operator access importing the runtime pool',
      ownImports,
      `${ownBase}/via-runtime-pool.ts`,
    ],
    [
      'operator code reaching with-tenant through a helper with a deep relative path',
      at('../../../apps/api/__fixtures__/operator-deep-relative'),
      'apps/api/__fixtures__/operator-deep-relative/src/operator/via-helper.ts',
    ],
    [
      'an operator script reaching the maintenance entry through a helper',
      opsHelpers,
      `${opsBase}/operator-via-maintenance.ts`,
    ],
    [
      'an operator script reaching the test helpers through a helper',
      opsHelpers,
      `${opsBase}/operator-via-testing.ts`,
    ],
  ])('flags %s', async (_label, fixture, start) => {
    expect(await violationsFor(fixture)).toContainEqual({ rule: ALLOWED_DB_RULE, from: start });
  });

  it('does not flag operator code that stays within the allowed modules', async () => {
    const froms = (await violationsFor(ownImports))
      .filter((v) => v.rule === ALLOWED_DB_RULE)
      .map((v) => v.from);
    expect(froms).not.toContain(`${ownBase}/allowed.ts`);
  });

  it('does not flag the helpers, which are no operator code', async () => {
    const froms = (await violationsFor(opsHelpers))
      .filter((v) => v.rule === ALLOWED_DB_RULE)
      .map((v) => v.from);
    expect(froms.every((from) => from.startsWith(`${opsBase}/operator-`))).toBe(true);
  });

  it('finds nothing in the real operator access', async () => {
    expect(await violationsFor(at('../src/operator'))).toEqual([]);
  });
});

// Die Test-Verbindung als `fluvo_operator` bleibt in den Tests von packages/db: Kein anderer Helfer, auch nicht der
// Index, der als `@fluvo/db/testing` hinausgeht, erreicht sie.
describe('operator-client-stays-out-of-test-helpers rule', () => {
  it('flags the helper index that reaches the operator client through another helper', async () => {
    const found = await violationsFor(at('../__fixtures__/operator-client-reach'));
    expect(found).toContainEqual({
      rule: OPERATOR_CLIENT_RULE,
      from: 'packages/db/__fixtures__/operator-client-reach/test/helpers/index.ts',
    });
  });

  it('finds nothing in the real test helpers', async () => {
    const found = await violationsFor(at('./helpers'));
    expect(found.filter((v) => v.rule === OPERATOR_CLIENT_RULE)).toEqual([]);
  });
});

// Die erlaubten Orte, wie die Konfiguration sie für beide Regeln verwendet, ohne die Gegenprobe-Fixtures.
describe('operator places in .dependency-cruiser.cjs', () => {
  const config: unknown = createRequire(import.meta.url)(at('../../../.dependency-cruiser.cjs'));
  const PlacesSchema = z.object({
    mayReachOperatorDb: z.array(z.string()).min(1),
    operatorCode: z.array(z.string()).min(1),
  });
  // Erst im Test gelesen: Fehlt der Export, scheitert jeder Fall einzeln statt die ganze Datei.
  const places = () => z.object({ operatorPlaces: PlacesSchema }).parse(config).operatorPlaces;
  const operatorPlaces = {
    get mayReachOperatorDb() {
      return places().mayReachOperatorDb;
    },
    get operatorCode() {
      return places().operatorCode;
    },
  };
  const matches = (patterns: readonly string[], path: string): boolean =>
    patterns.some((pattern) => new RegExp(pattern).test(path));

  it.each([
    'apps/api/src/routes/x.ts',
    'apps/api/src/operatorx/y.ts',
    'apps/api/src/server.ts',
    'apps/api/ops/migrate.ts',
    'packages/core/src/orders.ts',
    'packages/core/src/operator-authx/y.ts',
    'packages/modules/billing/src/settlement.ts',
    'packages/modules/printing/src/operator/x.ts',
    'packages/db/src/index.ts',
    'packages/db/src/pool.ts',
    'packages/db/test/helpers/index.ts',
    'packages/db/test/helpers/operator-client.ts',
    'apps/api/__fixtures__/operator-relay/src/operator/relay.ts',
  ])('does not allow %s', (path) => {
    expect(matches(operatorPlaces.mayReachOperatorDb, path)).toBe(false);
    expect(matches(operatorPlaces.operatorCode, path)).toBe(false);
  });

  it.each([
    'packages/db/src/operator/index.ts',
    'packages/modules/billing/src/operator/commission.ts',
    'packages/core/src/operator-auth/session.ts',
    'apps/api/src/operator/routes.ts',
    'apps/api/ops/operator-create-account.ts',
  ])('treats %s as operator code that may use the operator access', (path) => {
    expect(matches(operatorPlaces.mayReachOperatorDb, path)).toBe(true);
    expect(matches(operatorPlaces.operatorCode, path)).toBe(true);
  });

  // Die Tests von packages/db prüfen den Zugang selbst; sie sind kein Betreiber-Code.
  it('lets the tests of packages/db use the operator access without counting them as operator code', () => {
    const path = 'packages/db/test/operator-access.db.test.ts';
    expect(matches(operatorPlaces.mayReachOperatorDb, path)).toBe(true);
    expect(matches(operatorPlaces.operatorCode, path)).toBe(false);
  });

  it('contains no fixture path', () => {
    for (const pattern of [...operatorPlaces.mayReachOperatorDb, ...operatorPlaces.operatorCode]) {
      expect(pattern).not.toContain('__fixtures__');
    }
  });
});

// Die Positivliste in packages/db, wie die Konfiguration sie verwendet: Jeder Eintrag ist ausdrücklich gemeint, der
// Rest von packages/db bleibt verboten.
describe('operator positive list in .dependency-cruiser.cjs', () => {
  const config: unknown = createRequire(import.meta.url)(at('../../../.dependency-cruiser.cjs'));
  const allowed = () =>
    z.object({ operatorDbReachable: z.array(z.string()).min(1) }).parse(config).operatorDbReachable;
  const matches = (path: string): boolean =>
    allowed().some((pattern) => new RegExp(pattern).test(path));

  it.each([
    'packages/db/src/operator/index.ts',
    'packages/db/src/operator/pool.ts',
    'packages/db/src/pool-core.ts',
    'packages/db/src/database-tls.ts',
    'packages/db/src/schema/index.ts',
    'packages/db/src/schema/operator-audit-log.ts',
  ])('allows %s', (path) => {
    expect(matches(path)).toBe(true);
  });

  it.each([
    'packages/db/src/with-tenant.ts',
    'packages/db/src/pool.ts',
    'packages/db/src/index.ts',
    'packages/db/src/pool-core.ts.bak',
    'packages/db/src/maintenance/index.ts',
    'packages/db/src/maintenance/migrate.ts',
    'packages/db/src/append-order-event.ts',
    'packages/db/test/helpers/index.ts',
    'packages/db/test/helpers/operator-client.ts',
    'packages/db/test/operator-access.db.test.ts',
  ])('does not allow %s', (path) => {
    expect(matches(path)).toBe(false);
  });
});

// Der Betreiber-Zugang ist nur unter seinem eigenen Unterpfad zu haben. Auch die Test-Verbindung als
// `fluvo_operator` bleibt in den Tests von packages/db und geht nicht als `@fluvo/db/testing` hinaus.
describe('runtime and testing entries of @fluvo/db', () => {
  it.each([
    ['@fluvo/db', runtimeEntry],
    ['@fluvo/db/testing', testingEntry],
  ])('%s exports no operator access', (_label, entry) => {
    const names = Object.keys(entry);
    for (const name of [
      'withOperator',
      'getOperatorPool',
      'appendOperatorAudit',
      'connectOperator',
      'newOperatorClient',
    ]) {
      expect(names).not.toContain(name);
    }
  });
});
