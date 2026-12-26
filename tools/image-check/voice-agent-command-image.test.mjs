import { readFileSync } from 'node:fs';
import { dirname, posix } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  OPERATOR_COMMAND_FILES,
  VOICE_AGENT_COMMAND_FILES,
  findForbiddenPaths,
} from './image-check.mjs';

// Anlegen, Abgleichen, Veröffentlichen und Wiederherstellen der Telefon-KI rufen Retell. Der Betreiber-Container hat keinen Ausgang
// ins Internet, das Programm schon; deshalb liegen genau diese Befehle auch im Programm-Image und laufen dort
// per `exec`. Jedes andere Betreiber-Skript bleibt dem Umbau-Image vorbehalten.
const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const read = (path) => readFileSync(`${ROOT}${path}`, 'utf8');

const ENTRIES = [
  'apps/api/ops/sync-voice-agent.ts',
  'apps/api/ops/publish-voice-agent.ts',
  'apps/api/ops/restore-voice-agent.ts',
];

/** Alle Dateien unter apps/api/ops, die die Einstiege über relative Importe brauchen, auch mittelbar. */
function neededOpsFiles(entries) {
  const seen = new Set();
  const open = [...entries];
  while (open.length > 0) {
    const file = open.pop();
    if (seen.has(file)) continue;
    seen.add(file);
    for (const [, target] of read(file).matchAll(/(?:from|import)\s*\(?\s*'(\.{1,2}\/[^']+)'/g)) {
      const path = posix.join(dirname(file), target).replace(/\.js$/, '.ts');
      if (path.startsWith('apps/api/ops/')) open.push(path);
    }
  }
  return [...seen].sort();
}

/** Quellen aller COPY-Zeilen einer Bau-Stufe, die unter apps/api/ops liegen. */
function copiedOpsFiles(dockerfile, stage) {
  const lines = dockerfile.replace(/\\\r?\n/g, ' ').split(/\r?\n/);
  const start = lines.findIndex((line) =>
    new RegExp(`^FROM\\s+\\S+\\s+AS\\s+${stage}\\s*$`).test(line),
  );
  const end = lines.findIndex((line, i) => i > start && /^FROM\s/.test(line));
  return lines
    .slice(start + 1, end)
    .filter((line) => /^COPY\s/.test(line))
    .flatMap((line) => line.trim().split(/\s+/).slice(1, -1))
    .filter((source) => source.startsWith('apps/api/ops'))
    .sort();
}

describe('the commands for the phone agent in the program image', () => {
  it('lists exactly the files the commands need', () => {
    expect([...VOICE_AGENT_COMMAND_FILES].sort()).toEqual(neededOpsFiles(ENTRIES));
  });

  it('copies every file the commands need into the program image', () => {
    expect(copiedOpsFiles(read('Dockerfile'), 'app-files')).toEqual(
      expect.arrayContaining(neededOpsFiles(ENTRIES)),
    );
  });

  // Die einzige Stelle für „sonst nichts aus apps/api/ops“: Neben diesen Befehlen liegt nur der Konto-Befehl des
  // Betreiber-Bereichs im Programm-Image (ADR 0071 Punkt 7). Jede Datei genau einmal, keine weitere.
  it('copies nothing else of the operator scripts than these commands and the operator account command', () => {
    const union = [...new Set([...VOICE_AGENT_COMMAND_FILES, ...OPERATOR_COMMAND_FILES])].sort();
    expect(copiedOpsFiles(read('Dockerfile'), 'app-files')).toEqual(union);
  });

  it('allows them in the program image', () => {
    const paths = neededOpsFiles(ENTRIES).map((file) => `/app/${file}`);
    expect(findForbiddenPaths(paths, 'app')).toEqual([]);
  });

  it.each([
    'migrate.ts',
    'create-tenant.ts',
    'onboard.ts',
    'register-printer.ts',
    'sync-voice-agent.csv',
  ])('still rejects %s in the program image', (name) => {
    const path = `/app/apps/api/ops/${name}`;
    expect(findForbiddenPaths([path], 'app')).toEqual([path]);
  });

  it('has the image check start each command, only for the program image', () => {
    const cli = read('tools/image-check/cli.mjs');
    for (const entry of ENTRIES) expect(cli).toContain(`['${entry}', `);
    const appBranch = /if \(target === 'app'\) \{([^}]*)\} else \{/.exec(
      cli.slice(cli.indexOf('async function main(')),
    );
    expect(appBranch?.[1]).toContain('await checkVoiceAgentCommands(report, image);');
  });
});
