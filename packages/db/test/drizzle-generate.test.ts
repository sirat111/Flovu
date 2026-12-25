import { spawn, type SpawnOptions } from 'node:child_process';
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

interface Run {
  readonly status: number | null;
  readonly output: string;
}

// Ohne eigene Frist: `signal` kommt vom Test, der Prozess endet also mit dessen Zeitgrenze und nie davor.
function run(command: string, args: readonly string[], options: SpawnOptions): Promise<Run> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      env: withoutDatabaseSettings,
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    const collect = (chunk: Buffer): void => {
      output += chunk.toString('utf8');
    };
    child.stdout?.on('data', collect);
    child.stderr?.on('data', collect);
    child.on('error', reject);
    child.on('close', (status) => resolve({ status, output }));
  });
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
    async ({ signal }) => {
      const before = snapshot();
      let result: Run;
      let written: string[] = [];
      try {
        result = await run(scripts['db:generate'], [], { cwd: ROOT, shell: true, signal });
      } finally {
        written = restore(before);
      }
      expect(result.status, result.output).toBe(0);
      expect(written).toEqual([]);
    },
    TIMEOUT_MS,
  );
});

describe('drizzle-kit migrate', () => {
  it(
    'refuses to run without the database settings and names them',
    async ({ signal }) => {
      const result = await run(
        process.execPath,
        [join(ROOT, 'node_modules', 'drizzle-kit', 'bin.cjs'), 'migrate'],
        { cwd: DB_PACKAGE, signal },
      );
      expect(result.status).toBeGreaterThan(0);
      expect(result.output).toContain('FLOVU_MIGRATOR_PASSWORD');
    },
    TIMEOUT_MS,
  );
});
