import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OPERATOR_COMMAND_FILES,
  findForbiddenPaths,
  findMissingRequiredFiles,
} from './image-check.mjs';

// Der Befehl `operator-account` läuft im laufenden Programm-Container (ADR 0071 Punkt 7), nicht im Wartungs-
// Container. Das Programm-Image enthält deshalb genau ihn und die Dateien, die er aus seinem Ordner lädt — keine
// weiteren Betreiber-Skripte. Die Pakete (`@fluvo/core`, `@fluvo/db`, `@fluvo/schemas`) liegen ohnehin im Image.
const read = (path) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

const ENTRY = 'apps/api/ops/operator-account.ts';

/** Alle Dateien unter apps/api/ops, die der Befehl über relative Importe lädt, samt ihm selbst. */
function localImportClosure(entry) {
  const seen = new Set();
  const queue = [entry];
  while (queue.length > 0) {
    const file = queue.shift();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, target] of read(file).matchAll(/\bfrom\s+'\.\/([^']+)\.js'/g)) {
      queue.push(`apps/api/ops/${target}.ts`);
    }
  }
  return [...seen].sort();
}

/** Zeilen einer Bau-Stufe, Fortsetzungen mit `\` zu einer Zeile zusammengezogen. */
function stageLines(dockerfile, stage) {
  const joined = dockerfile.replace(/\\\r?\n/g, ' ');
  const lines = joined.split(/\r?\n/);
  const start = lines.findIndex((line) =>
    new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${stage}\\s*$`, 'i').test(line),
  );
  if (start === -1) return [];
  const end = lines.findIndex((line, i) => i > start && /^FROM\s/i.test(line));
  return lines.slice(start + 1, end === -1 ? undefined : end).filter((l) => !/^\s*#/.test(l));
}

describe('the operator account command in the program image', () => {
  it('names the command and every file it loads from its own folder', () => {
    expect([...OPERATOR_COMMAND_FILES].sort()).toEqual(localImportClosure(ENTRY));
  });

  // Dass sonst nichts aus apps/api/ops im Programm-Image liegt, prüft voice-agent-command-image.test.mjs gegen die
  // Vereinigung beider Listen.
  it('copies every file of the command into the files of the program image', () => {
    const copies = stageLines(read('Dockerfile'), 'app-files').filter((line) =>
      /^COPY\b.*apps\/api\/ops\b/.test(line),
    );
    expect(copies.length).toBeGreaterThan(0);
    const sources = [];
    for (const line of copies) {
      const parts = line.trim().split(/\s+/).slice(1);
      expect(parts.at(-1)).toBe('apps/api/ops/');
      sources.push(...parts.slice(0, -1));
    }
    expect(sources).toEqual(expect.arrayContaining([...OPERATOR_COMMAND_FILES]));
  });

  it('allows these files in the program image, but no other operator script', () => {
    const command = OPERATOR_COMMAND_FILES.map((file) => `/app/${file}`);
    const others = [
      '/app/apps/api/ops/migrate.ts',
      '/app/apps/api/ops/onboard.ts',
      '/app/apps/api/ops/create-tenant.ts',
      '/app/apps/api/ops/operator-account-extra.ts',
    ];
    expect(findForbiddenPaths([...command, ...others], 'app')).toEqual(others);
  });

  it('requires every file of the command in the program image', () => {
    const command = OPERATOR_COMMAND_FILES.map((file) => `/app/${file}`);
    const page = '/app/apps/web-operator/dist/index.html';
    expect(findMissingRequiredFiles([page, ...command], 'app')).toEqual([]);
    expect(findMissingRequiredFiles([page, ...command.slice(1)], 'app')).toEqual([command[0]]);
    expect(findMissingRequiredFiles([], 'ops')).toEqual([]);
  });

  it('is started in the built program image by the image check', () => {
    expect(read('tools/image-check/failed-start-cases.mjs')).toMatch(
      /apps\/api\/ops\/operator-account\.ts/,
    );
  });
});
