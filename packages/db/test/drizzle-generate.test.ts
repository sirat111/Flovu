import { spawnSync } from 'node:child_process';
import { readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';

// Eine Migration entsteht allein aus dem Schema im Code und dem letzten Abzug im Repo: ohne Datenbank, also auch
// ohne Zugangsdaten. Anwenden (`migrate`) verlangt sie weiter. Beide laufen hier als eigener Prozess, so wie die
// Skripte sie aufrufen, mit einer Umgebung ohne jede Datenbank-Einstellung.

const ROOT = fileURLToPath(new URL('../../..', import.meta.url));
const DB_PACKAGE = join(ROOT, 'packages', 'db');
const MIGRATIONS = join(DB_PACKAGE, 'migrations');
const TIMEOUT_MS = 90_000;

const scripts = z
  .object({ scripts: z.object({ 'db:generate': z.string() }) })
  .parse(JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8'))).scripts;

const withoutDatabaseSettings = Object.fromEntries(
  Object.entries(process.env).filter(
    ([name]) => !/^(PG|POSTGRES|FLOVU_|FLUVO_|DATABASE_)/i.test(name),
  ),
);

function snapshot(): Map<string, string> {
  return new Map(
    readdirSync(MIGRATIONS, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) => [path, readFileSync(path, 'utf8')]),
  );
}

// Schema und Migrationen können beim Entwickeln auseinanderlaufen; dann schreibt der Lauf wirklich etwas. Der Test
// meldet das und lässt den Ordner zurück, wie er war.
function restore(before: ReadonlyMap<string, string>): string[] {
  const changed: string[] = [];
  for (const [path, content] of snapshot()) {
    const original = before.get(path);
    if (original === content) continue;
    changed.push(path.slice(MIGRATIONS.length + 1));
    if (original === undefined) rmSync(path);
    else writeFileSync(path, original);
  }
  return changed;
}

describe('pnpm db:generate', () => {
  it(
    'ends with 0 without any database setting and writes nothing for an unchanged schema',
    () => {
      const before = snapshot();
      const result = spawnSync(scripts['db:generate'], {
        cwd: ROOT,
        env: withoutDatabaseSettings,
        shell: true,
        encoding: 'utf8',
        stdio: ['ignore', 'pipe', 'pipe'],
        timeout: TIMEOUT_MS,
      });
      const written = restore(before);
      expect(result.status, `${result.stdout}${result.stderr}`).toBe(0);
      expect(written).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe('drizzle-kit migrate', () => {
  it(
    'refuses to run without the database settings and names them',
    () => {
      const result = spawnSync(
        process.execPath,
        [join(ROOT, 'node_modules', 'drizzle-kit', 'bin.cjs'), 'migrate'],
        {
          cwd: DB_PACKAGE,
          env: withoutDatabaseSettings,
          encoding: 'utf8',
          stdio: ['ignore', 'pipe', 'pipe'],
          timeout: TIMEOUT_MS,
        },
      );
      expect(result.status).toBeGreaterThan(0);
      expect(`${result.stdout}${result.stderr}`).toContain('FLOVU_MIGRATOR_PASSWORD');
    },
    TIMEOUT_MS,
  );
});
