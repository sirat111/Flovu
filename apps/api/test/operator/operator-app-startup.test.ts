import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { isAbsolute, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { parseServerEnv } from '../../src/server-env.js';
import { assertBuiltApps } from '../../src/static-dir.js';

// Startprüfung der gebauten Apps (ADR 0035 D2, ADR 0071 Punkt 1): Ohne gebaute Betreiber-App bekäme der Betreiber-Name
// nur 404, und es wäre unklar, warum. Ist der Betreiber-Bereich an, scheitert der Start deshalb laut, mit Hinweis auf
// den Build. Ist er aus, braucht der Server dieses Verzeichnis nicht. Die Meldung nennt nie einen Pfad.

const restaurantDir = fileURLToPath(new URL('../__fixtures__/web-dist', import.meta.url));
const operatorDir = fileURLToPath(new URL('../__fixtures__/operator-dist', import.meta.url));
const missingDir = fileURLToPath(new URL('../__fixtures__/gibt-es-nicht', import.meta.url));

function messageOf(run: () => void): string {
  try {
    run();
  } catch (error) {
    return error instanceof Error ? error.message : String(error);
  }
  throw new Error('assertBuiltApps sollte werfen, hat aber nicht geworfen');
}

describe('assertBuiltApps', () => {
  it('starts without an operator app when the operator area is off', () => {
    expect(() => assertBuiltApps({ staff: restaurantDir })).not.toThrow();
  });

  it('starts when the operator area is on and both apps are built', () => {
    expect(() => assertBuiltApps({ staff: restaurantDir, operator: operatorDir })).not.toThrow();
  });

  it('stops the start with a clear message when the operator area is on and its app is missing', () => {
    const message = messageOf(() =>
      assertBuiltApps({ staff: restaurantDir, operator: missingDir }),
    );
    expect(message).toMatch(/Betreiber-App/);
    expect(message).toMatch(/web-operator/);
    expect(message).not.toContain(missingDir);
    expect(message).not.toContain('gibt-es-nicht');
  });

  it('still stops the start when the restaurant app is missing', () => {
    const message = messageOf(() => assertBuiltApps({ staff: missingDir, operator: operatorDir }));
    expect(message).toMatch(/Staff-App/);
    expect(message).not.toContain(missingDir);
  });
});

// Ein Build, der nur `index.html` hinterlaesst (abgebrochener Bau, falsch kopierter Ordner), lieferte eine leere Seite
// aus: Die Huelle laedt ihre Buendel aus `assets/`. Der Start scheitert deshalb auch, wenn dieser Ordner fehlt oder
// leer ist, und die Meldung nennt die App, nie den Pfad. Die Ordner entstehen je Test im temporaeren Verzeichnis.
describe('assets of the built apps', () => {
  const made: string[] = [];

  afterEach(() => {
    for (const dir of made.splice(0)) rmSync(dir, { recursive: true, force: true });
  });

  function builtDir(assets: 'missing' | 'empty' | 'filled'): string {
    const dir = mkdtempSync(join(tmpdir(), 'flovu-built-app-'));
    made.push(dir);
    writeFileSync(join(dir, 'index.html'), '<!doctype html><title>erfunden</title>');
    if (assets !== 'missing') mkdirSync(join(dir, 'assets'));
    if (assets === 'filled') writeFileSync(join(dir, 'assets', 'app.js'), 'void 0;');
    return dir;
  }

  it.each(['missing', 'empty'] as const)(
    'stops the start when the assets of the operator app are %s',
    (assets) => {
      const dir = builtDir(assets);
      const message = messageOf(() => assertBuiltApps({ staff: restaurantDir, operator: dir }));
      expect(message).toMatch(/Betreiber-App/);
      expect(message).toMatch(/assets/);
      expect(message).toMatch(/web-operator/);
      expect(message).not.toContain(dir);
    },
  );

  it.each(['missing', 'empty'] as const)(
    'stops the start when the assets of the restaurant app are %s',
    (assets) => {
      const dir = builtDir(assets);
      const message = messageOf(() => assertBuiltApps({ staff: dir }));
      expect(message).toMatch(/Staff-App/);
      expect(message).toMatch(/assets/);
      expect(message).toMatch(/web-staff/);
      expect(message).not.toContain(dir);
    },
  );

  it('starts when both apps have index.html and assets', () => {
    expect(() =>
      assertBuiltApps({ staff: builtDir('filled'), operator: builtDir('filled') }),
    ).not.toThrow();
  });
});

describe('directory of the built operator app', () => {
  it('defaults to an absolute path on apps/web-operator/dist', () => {
    const config = parseServerEnv({});
    expect(isAbsolute(config.operatorStaticDir)).toBe(true);
    expect(config.operatorStaticDir.replaceAll('\\', '/')).toMatch(/apps\/web-operator\/dist$/);
  });

  it('takes FLOVU_OPERATOR_STATIC_DIR when it is set', () => {
    const config = parseServerEnv({ FLOVU_OPERATOR_STATIC_DIR: '/srv/flovu/betrieb (erfunden)' });
    expect(config.operatorStaticDir).toBe('/srv/flovu/betrieb (erfunden)');
  });
});
