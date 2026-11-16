import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { pinnedPostgisImage } from '../throwaway-db/throwaway-db.mjs';
import { isSentToBuild, parseDockerignore } from './dockerignore.mjs';

// Das Ziel `backup` im Dockerfile (ADR 0062 D4/D6): Basis ist dasselbe gepinnte Datenbank-Image wie
// in docker-compose.yml, damit pg_dump und pg_restore genau zur Server-Version passen; `age` kommt mit
// festgeschriebener Version; der Container läuft ohne Root und ohne Port. Ohne Docker geprüft.

const read = (relative) => readFileSync(fileURLToPath(new URL(relative, import.meta.url)), 'utf8');
const dockerfile = read('../../Dockerfile');
const composeImage = pinnedPostgisImage(read('../../docker-compose.yml'));

function stages(text) {
  const result = [];
  for (const line of text.split(/\r?\n/)) {
    const from = /^FROM\s+(\S+)(?:\s+AS\s+(\S+))?\s*$/i.exec(line);
    if (from !== null) {
      result.push({ base: from[1], name: from[2] ?? '', lines: [] });
      continue;
    }
    result.at(-1)?.lines.push(line);
  }
  return result;
}

const all = stages(dockerfile);
const backup = all.find((stage) => stage.name === 'backup');
const instructions = (stage, keyword) =>
  stage.lines.filter((line) => new RegExp(`^${keyword}\\b`, 'i').test(line.trim()));

describe('Dockerfile target backup', () => {
  it('pins the database image of docker-compose.yml as POSTGIS_IMAGE', () => {
    expect(composeImage.ok).toBe(true);
    const arg = /^ARG POSTGIS_IMAGE=(\S+)\s*$/m.exec(dockerfile);
    expect(arg?.[1]).toBe(composeImage.image);
  });

  it('builds the backup container on that database image', () => {
    expect(backup?.base).toBe('${POSTGIS_IMAGE}');
  });

  it('installs age only with a fixed package version', () => {
    const install = backup?.lines.join('\n') ?? '';
    expect(install).toMatch(/apt-get install[^\n]*\bage=\d[\w.~+:-]*/);
    expect(install).not.toMatch(/\bage(?!=)(?:\s|$)/);
  });

  it('runs as a non-root user and exposes no port', () => {
    const users = instructions(backup ?? { lines: [] }, 'USER');
    expect(users.length).toBeGreaterThan(0);
    expect(users.at(-1)).not.toMatch(/\b(root|0)\s*$/);
    expect(instructions(backup ?? { lines: [] }, 'EXPOSE')).toEqual([]);
  });

  it('starts the backup program and nothing of the server', () => {
    const start = [
      ...instructions(backup ?? { lines: [] }, 'ENTRYPOINT'),
      ...instructions(backup ?? { lines: [] }, 'CMD'),
    ].join('\n');
    expect(start).toContain('apps/backup/src/main.ts');
    expect(start).not.toContain('apps/api');
    expect(start).not.toContain('postgres"');
  });

  it('keeps app as the default target', () => {
    expect(all.at(-1)?.name).toBe('app');
  });
});

describe('.dockerignore for the backup container', () => {
  const rules = parseDockerignore(read('../../.dockerignore'));
  const files = execFileSync('git', ['ls-files', '-z', '--', 'apps/backup/src'], {
    cwd: fileURLToPath(new URL('../..', import.meta.url)),
    encoding: 'utf8',
  })
    .split('\0')
    .filter((file) => file !== '' && !/\.test\.ts$/.test(file));

  it('sends every source file and SQL query of the backup program to the build', () => {
    expect(files.length).toBeGreaterThan(5);
    expect(files.filter((file) => !isSentToBuild(rules, file))).toEqual([]);
  });

  it('keeps tests, fixtures and backups of the backup program out of the build', () => {
    for (const file of [
      'apps/backup/test/config.test.ts',
      'apps/backup/__fixtures__/imports-core/src/x.ts',
      'apps/backup/src/x.test.ts',
      'apps/backup/src/fluvo-fluvo-20261116T010000Z.dump.age',
      'apps/backup/package.json.bak',
    ]) {
      expect(isSentToBuild(rules, file), file).toBe(false);
    }
  });
});
