import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { DUMP_FILE } from '../lib.mjs';

// Die echten Restaurantdaten liegen in einer eigenen Pilot-Kopie (Ordner und Docker-Projekt
// `fluvo-pilot`, Datenbank `fluvo_pilot`) mit Sicherungen in einem eigenen Ordner (`fluvo-sicherung`,
// Dateien `*.dump`). Agenten dürfen dort weder lesen noch schreiben noch Speicher löschen
// (docs/entwicklung.md §9). Die Wächter laufen wie unter Claude Code als eigener Node-Prozess:
// JSON über stdin, Exit 2 = blockiert.
const HOOKS = dirname(dirname(fileURLToPath(import.meta.url)));

const created = [];
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true });
});

function tempProject(subdir) {
  const dir = mkdtempSync(join(tmpdir(), 'fluvo-hooks-'));
  created.push(dir);
  if (!subdir) return dir;
  const nested = join(dir, subdir);
  mkdirSync(nested, { recursive: true });
  return nested;
}

function runHook(hook, input, project = tempProject()) {
  return spawnSync(process.execPath, [join(HOOKS, hook)], {
    input: JSON.stringify({ hook_event_name: 'PreToolUse', ...input }),
    env: { ...process.env, CLAUDE_PROJECT_DIR: project },
    encoding: 'utf8',
  });
}

const shell = (tool, command, project) =>
  runHook('pre-bash-guard.mjs', { tool_name: tool, tool_input: { command } }, project);
const readTool = (tool, toolInput, project) =>
  runHook('pre-read-guard.mjs', { tool_name: tool, tool_input: toolInput }, project);
const writeTool = (tool, toolInput, project) =>
  runHook('pre-write-guard.mjs', { tool_name: tool, tool_input: toolInput }, project);

function expectBlocked(result) {
  expect(result.status).toBe(2);
  expect(result.stderr).toContain('nur durch Sirat');
}

function expectAllowed(result) {
  expect(result.stderr).toBe('');
  expect(result.status).toBe(0);
}

describe.each(['Bash', 'PowerShell'])('pre-bash-guard (%s): Docker-Speicher löschen', (tool) => {
  it.each([
    'docker volume rm fluvo_fluvo-pgdata',
    'docker volume remove fluvo_fluvo-pgdata',
    'docker volume rm -f fluvo_fluvo-pgdata',
    'docker volume prune -f',
    'docker volume prune --all --force',
    'docker system prune --volumes -f',
    'docker system prune -a --volumes',
    'docker compose down -v',
    'docker compose down --volumes',
    'docker compose down --volumes=true',
    'docker compose down --rmi all -v',
    'docker compose -f docker-compose.yml down -v --remove-orphans',
    'docker-compose down -v',
    'cd /c/Users/beispiel/Projekte/fluvo && docker compose down -v',
    'git status; docker compose down -v',
    'docker compose ps\ndocker compose down -v',
  ])('blockiert „%s"', (command) => {
    expectBlocked(shell(tool, command));
  });
});

describe.each(['Bash', 'PowerShell'])(
  'pre-bash-guard (%s): Pilot-Kopie und Sicherungen',
  (tool) => {
    it.each([
      'docker compose -p fluvo-pilot ps',
      'docker compose --project-name fluvo-pilot ps',
      'docker compose --project-name=fluvo-pilot logs db',
      'docker compose -p fluvo-pilot-probe up -d',
      'docker exec fluvo-pilot-db-1 psql -d fluvo_pilot -c "select 1"',
      'docker compose exec db psql -U postgres -d FLUVO_PILOT -c "select 1"',
      'PGDATABASE=fluvo_pilot pnpm db:migrate',
      'ls C:/Users/beispiel/Projekte/fluvo-pilot',
      'Get-ChildItem C:\\Users\\beispiel\\Projekte\\fluvo-pilot',
      'cat ../fluvo-pilot/package.json',
      'cd ..\\Fluvo-Pilot; git status',
      'ls "$USERPROFILE/fluvo-sicherung"',
      'Get-ChildItem $env:USERPROFILE\\fluvo-sicherung',
      'pg_restore -l fluvo_pilot-20261111T143005Z.dump',
      'pg_restore -l backup-20261111.dump',
      'ls *.dump',
      'Get-ChildItem -Filter *.DUMP',
      'Remove-Item backup.dump.partial',
      'ls /backups/fluvo-x-20261116T010000Z.dump.age',
      'Remove-Item fluvo-x-20261116T010000Z.dump.age.partial',
      'age -d -i schluessel.txt fluvo-x-20261116T010000Z.DUMP.AGE',
      'ls *.dump.age',
      'ls "$FLUVO_BACKUP_DIR"',
      'ls ${FLUVO_BACKUP_DIR}/',
      'Get-ChildItem $env:FLUVO_BACKUP_DIR',
      'dir %FLUVO_BACKUP_DIR%',
    ])('blockiert „%s"', (command) => {
      expectBlocked(shell(tool, command));
    });

    it('blockiert jeden Befehl, wenn die Sitzung in der Pilot-Kopie läuft', () => {
      expectBlocked(shell(tool, 'git status', tempProject('fluvo-pilot')));
    });
  },
);

describe.each(['Bash', 'PowerShell'])('pre-bash-guard (%s): Entwicklung bleibt frei', (tool) => {
  it.each([
    'pnpm db:up',
    'pnpm db:down',
    'pnpm db:reset',
    'pnpm db:migrate',
    'docker compose ps',
    'docker compose up -d --wait',
    'docker compose down',
    'docker compose down --remove-orphans',
    'docker compose stop',
    'docker compose logs db',
    'docker compose exec db psql -U fluvo_app -d fluvo -c "select 1"',
    'docker volume ls',
    'docker volume inspect fluvo_fluvo-pgdata',
    'git status',
    'git diff -- tools/pilot-db tools/db-guard',
    'npx vitest run tools/pilot-db tools/db-guard .claude/hooks/test',
    'grep -rn FLUVO_BACKUP_DIR tools/pilot-db docs/entwicklung.md',
    "python -c \"import json; json.dump({}, open('x.json', 'w'))\"",
    'ls C:/Users/sirat/Projekte/fluvo/docs',
    'cat apps/backup/src/age.ts',
    'git diff -- apps/backup/test/x.dump.ts',
  ])('lässt „%s" durch', (command) => {
    expectAllowed(shell(tool, command));
  });
});

describe('pre-read-guard: Pilot-Kopie und Sicherungen', () => {
  it.each([
    ['Read', { file_path: 'C:\\Users\\beispiel\\Projekte\\fluvo-pilot\\docs\\entwicklung.md' }],
    ['Read', { file_path: 'C:/Users/beispiel/Projekte/FLUVO-PILOT/package.json' }],
    ['Read', { file_path: '/c/Users/beispiel/Projekte/fluvo-pilot/package.json' }],
    ['Read', { file_path: '../fluvo-pilot/package.json' }],
    ['Read', { file_path: 'C:\\Users\\beispiel\\fluvo-sicherung\\liste.txt' }],
    ['Read', { file_path: 'C:\\Users\\beispiel\\Fluvo-Sicherung' }],
    ['Read', { file_path: 'C:\\Users\\beispiel\\backups\\fluvo_pilot-20261111T143005Z.dump' }],
    ['Read', { file_path: 'D:\\ablage\\backup-20261111.DUMP' }],
    ['Read', { file_path: 'D:/ablage/backup-20261111.dump.partial' }],
    ['Glob', { pattern: 'C:/Users/beispiel/Projekte/fluvo-pilot/**/*.ts' }],
    ['Glob', { pattern: '*', path: 'C:\\Users\\beispiel\\fluvo-sicherung' }],
    ['Glob', { pattern: '**/*.dump' }],
    ['Glob', { pattern: '**/*.dump.partial', path: 'D:\\ablage' }],
    ['Read', { file_path: 'D:\\ablage\\fluvo-x-20261116T010000Z.dump.age' }],
    ['Read', { file_path: 'D:/ablage/fluvo-x-20261116T010000Z.dump.age.partial' }],
    ['Glob', { pattern: '**/*.dump.age' }],
    ['Grep', { pattern: 'tenant', glob: '*.dump.age.partial' }],
    ['Grep', { pattern: 'tenant', path: 'C:\\Users\\beispiel\\Projekte\\fluvo-pilot' }],
    ['Grep', { pattern: 'tenant', path: 'C:\\Users\\beispiel\\Projekte\\fluvo_pilot\\apps' }],
    ['Grep', { pattern: 'tenant', glob: '*.dump' }],
    ['NotebookRead', { notebook_path: 'C:\\Users\\beispiel\\Projekte\\fluvo-pilot\\notiz.ipynb' }],
    [
      'NotebookEdit',
      { notebook_path: 'C:\\Users\\beispiel\\fluvo-sicherung\\notiz.ipynb', new_source: '' },
    ],
  ])('blockiert %s %j', (tool, toolInput) => {
    expectBlocked(readTool(tool, toolInput));
  });

  it.each([
    ['Read', { file_path: 'docs/notiz.md' }],
    ['Grep', { pattern: 'tenant' }],
    ['Glob', { pattern: '**/*.md' }],
  ])('blockiert %s %j, wenn die Sitzung in der Pilot-Kopie läuft', (tool, toolInput) => {
    expectBlocked(readTool(tool, toolInput, tempProject('fluvo-pilot')));
  });

  it.each([
    ['Read', { file_path: 'docs/entwicklung.md' }],
    ['Read', { file_path: 'C:\\Users\\sirat\\Projekte\\fluvo\\docs\\entwicklung.md' }],
    ['Read', { file_path: 'C:/Users/sirat/Projekte/fluvo/tools/pilot-db/pilot-db.mjs' }],
    ['Read', { file_path: 'C:\\Users\\sirat\\Projekte\\fluvo\\.claude\\hooks\\lib.mjs' }],
    ['Grep', { pattern: 'fluvo_pilot|fluvo-sicherung|\\.dump', path: 'tools' }],
    ['Grep', { pattern: 'FLUVO_BACKUP_DIR' }],
    ['Glob', { pattern: '**/*.test.mjs' }],
    ['Glob', { pattern: 'tools/pilot-db/**' }],
    ['Read', { file_path: 'apps/backup/src/age.ts' }],
    ['Read', { file_path: 'apps/backup/test/x.dump.ts' }],
    ['Glob', { pattern: 'apps/backup/**/*.ts' }],
  ])('lässt %s %j durch', (tool, toolInput) => {
    expectAllowed(readTool(tool, toolInput));
  });
});

describe('pre-write-guard: Pilot-Kopie und Sicherungen', () => {
  it.each([
    [
      'Write',
      { file_path: 'C:\\Users\\beispiel\\Projekte\\fluvo-pilot\\docs\\notiz.md', content: 'x\n' },
    ],
    [
      'Write',
      { file_path: 'c:/users/beispiel/projekte/FLUVO-PILOT/.env.example', content: 'X=\n' },
    ],
    [
      'Edit',
      {
        file_path: 'C:\\Users\\beispiel\\fluvo-sicherung\\liste.txt',
        old_string: 'a',
        new_string: 'b',
      },
    ],
    ['Write', { file_path: 'D:\\ablage\\backup-20261111.dump', content: 'x' }],
    ['Write', { file_path: 'D:\\ablage\\backup-20261111.dump.partial', content: 'x' }],
    ['Write', { file_path: 'D:\\ablage\\fluvo-x-20261116T010000Z.dump.age', content: 'x' }],
    ['Write', { file_path: 'D:\\ablage\\fluvo-x-20261116T010000Z.dump.age.partial', content: 'x' }],
    [
      'MultiEdit',
      {
        file_path: 'C:/Users/beispiel/Projekte/fluvo_pilot/apps/api/src/x.ts',
        edits: [{ old_string: 'a', new_string: 'b' }],
      },
    ],
  ])('blockiert %s %j', (tool, toolInput) => {
    expectBlocked(writeTool(tool, toolInput));
  });

  it('blockiert relative Pfade, wenn die Sitzung in der Pilot-Kopie läuft', () => {
    const project = tempProject('fluvo-pilot');
    expectBlocked(
      writeTool('Write', { file_path: join(project, 'docs', 'notiz.md'), content: 'x\n' }, project),
    );
  });

  it.each([
    [
      'Write',
      {
        file_path: 'docs/notiz.md',
        content: 'Sicherungen liegen in fluvo-sicherung als *.dump.\n',
      },
    ],
    [
      'Edit',
      {
        file_path: 'C:\\Users\\sirat\\Projekte\\fluvo\\tools\\pilot-db\\pilot-db.mjs',
        old_string: 'a',
        new_string: 'b',
      },
    ],
    ['Write', { file_path: 'apps/backup/src/age.ts', content: 'export {};\n' }],
    ['Write', { file_path: 'apps/backup/test/x.dump.ts', content: 'export {};\n' }],
  ])('lässt %s %j durch', (tool, toolInput) => {
    expectAllowed(writeTool(tool, toolInput));
  });
});

// Verschlüsselte Sicherungen heißen `….dump.age`, ihre Zwischendateien `….dump.age.partial`
// (ADR 0062): beides sind echte Daten, auch wenn `.dump` nicht mehr die letzte Endung ist.
describe('DUMP_FILE: Dateinamen von Sicherungen', () => {
  it.each([
    'fluvo-x-20261116T010000Z.dump',
    'fluvo-x-20261116T010000Z.dump.partial',
    'fluvo-x-20261116T010000Z.dump.age',
    'fluvo-x-20261116T010000Z.dump.age.partial',
    '/backups/fluvo-x-20261116T010000Z.dump.age',
    'D:\\ablage\\fluvo-x-20261116T010000Z.DUMP.AGE',
    'ls *.dump.age; echo fertig',
  ])('erkennt „%s"', (name) => {
    expect(DUMP_FILE.test(name)).toBe(true);
  });

  it.each([
    'x.dump.ts',
    'apps/backup/test/x.dump.ts',
    'json.dump(',
    'age.ts',
    'apps/backup/src/age.ts',
    'x.dump.agent',
  ])('lässt „%s" durch', (name) => {
    expect(DUMP_FILE.test(name)).toBe(false);
  });
});
