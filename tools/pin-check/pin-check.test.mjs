import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import {
  composeImage,
  databaseImageFindings,
  dockerfileImage,
  readImageFiles,
  readPins,
} from './pin-check.mjs';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (path) => readFileSync(join(ROOT, path), 'utf8');
const tracked = execFileSync('git', ['ls-files', '-z'], { cwd: ROOT, encoding: 'utf8' })
  .split('\0')
  .filter((path) => path !== '');

// Erkennbar unechte Fassungen und Digests.
const digest = (char) => `sha256:${char.repeat(64)}`;
const NODE = `node:99.1.2-beispiel@${digest('a')}`;
const POSTGIS = `postgis/postgis:99-9.8@${digest('b')}`;
const POSTGIS_NEXT = `postgis/postgis:99-9.9@${digest('c')}`;

describe('dockerfileImage', () => {
  const text = [
    `FROM ${NODE} AS node-base`,
    `FROM ${POSTGIS} AS postgis-base`,
    'FROM node-base AS manifests',
    'FROM manifests AS deps',
    'FROM postgis-base AS backup',
    'FROM node-base AS app',
  ].join('\n');

  it('follows the build stages to the image outside the file', () => {
    expect(dockerfileImage(text, 'node-base')).toBe(NODE);
    expect(dockerfileImage(text, 'deps')).toBe(NODE);
    expect(dockerfileImage(text, 'app')).toBe(NODE);
    expect(dockerfileImage(text, 'backup')).toBe(POSTGIS);
  });

  it.each([
    ['without digest', 'FROM node:99.1.2 AS app'],
    ['without tag', `FROM node@${digest('a')} AS app`],
    ['behind a variable', `ARG NODE_IMAGE=${NODE}\nFROM \${NODE_IMAGE} AS app`],
    ['in a comment', `# FROM ${NODE} AS app`],
    ['of another stage', `FROM ${NODE} AS ops`],
    ['in a circle', 'FROM ops AS app\nFROM app AS ops'],
  ])('returns nothing for an image %s', (_, dockerfile) => {
    expect(dockerfileImage(dockerfile, 'app')).toBeUndefined();
  });
});

describe('composeImage', () => {
  const text = [
    'services:',
    '  proxy:',
    '    # image: kommentar:1',
    `    image: ${NODE}`,
    '    environment:',
    '      image: nicht-das-image',
    '  db:',
    '    restart: always',
    `    image: ${POSTGIS} # Kommentar`,
    '  app:',
    '    image: ${FLOVU_APP_IMAGE:?FLOVU_APP_IMAGE fehlt}',
    '  probe:',
    '    image: postgis/postgis:99-9.8',
    'volumes:',
    '  ops:',
    `    image: ${NODE}`,
  ].join('\n');

  it('reads the image of the named service', () => {
    expect(composeImage(text, 'proxy')).toBe(NODE);
    expect(composeImage(text, 'db')).toBe(POSTGIS);
  });

  it('reads files with Windows line ends', () => {
    expect(composeImage(text.replaceAll('\n', '\r\n'), 'db')).toBe(POSTGIS);
  });

  it.each([
    ['behind a variable', 'app'],
    ['without digest', 'probe'],
    ['outside of services', 'ops'],
    ['of an unknown service', 'fehlt'],
  ])('returns nothing for an image %s', (_, service) => {
    expect(composeImage(text, service)).toBeUndefined();
  });
});

describe('databaseImageFindings', () => {
  const files = (image) => ({
    'docker-compose.yml': `services:\n  db:\n    image: ${POSTGIS_NEXT}\n`,
    'deploy/server/compose.yml': `services:\n  db:\n    image: ${POSTGIS_NEXT}\n`,
    Dockerfile: `# postgis/postgis:99-9.8\nFROM ${image} AS postgis-base\n`,
    '.github/workflows/ci.yml': `jobs:\n  check:\n    services:\n      postgres:\n        image: ${image}\n`,
  });

  it('accepts one image everywhere', () => {
    expect(databaseImageFindings(files(POSTGIS_NEXT))).toEqual([]);
  });

  it('names every place that still has another image, with line and guide', () => {
    const findings = databaseImageFindings(files(POSTGIS));
    expect(findings).toEqual([
      expect.stringContaining('Dockerfile:2'),
      expect.stringContaining('.github/workflows/ci.yml:5'),
    ]);
    for (const finding of findings) {
      expect(finding).toContain('postgis/postgis:99-9.8');
      expect(finding).toContain('postgis/postgis:99-9.9');
      expect(finding).toContain('Fremde Images erneuern');
    }
  });

  it('names a place with the same tag but another digest', () => {
    const other = `postgis/postgis:99-9.9@${digest('d')}`;
    expect(databaseImageFindings(files(other))).toHaveLength(2);
  });

  it.each(['postgis/postgis:99-9.9', 'postgis/postgis'])('names a place with %s only', (image) => {
    expect(databaseImageFindings(files(image))).toHaveLength(2);
  });

  it('reports a local database without a pinned image', () => {
    const findings = databaseImageFindings({
      ...files(POSTGIS_NEXT),
      'docker-compose.yml': 'services:\n  db:\n    image: postgis/postgis:99-9.9\n',
    });
    expect(findings).toEqual([expect.stringContaining('docker-compose.yml')]);
  });
});

describe('the outside images of this repository', () => {
  const files = readImageFiles(ROOT);
  const isImageFile = (path) =>
    /(^|\/)[^/]*(dockerfile|containerfile)[^/]*$/i.test(path) ||
    /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i.test(path) ||
    /^\.github\/workflows\/[^/]+\.ya?ml$/.test(path);

  it('are looked up in every Dockerfile, Compose file and workflow', () => {
    const expected = tracked.filter((path) => isImageFile(path) && !/\.(mjs|ts)$/.test(path));
    expect(Object.keys(files).sort()).toEqual(expected.sort());
  });

  // Dependabot überspringt `FROM ${…}`: Hinter einer Variablen veraltet das Image, ohne dass es jemand merkt.
  it('stand in the Dockerfile without a variable, with tag and digest', () => {
    const lines = files.Dockerfile.split(/\r?\n/).filter((line) => /^\s*FROM\s/i.test(line));
    const stages = new Set(lines.map((line) => /\sAS\s+(\S+)\s*$/i.exec(line)?.[1]));
    const outside = lines
      .map((line) => line.trim().split(/\s+/)[1])
      .filter((name) => !stages.has(name));
    expect(outside).toHaveLength(2);
    for (const image of outside) expect(image).toMatch(/^[a-z/]+:[\w.-]+@sha256:[0-9a-f]{64}$/);
  });

  it('are what the checks use: Node of the program, database and proxy of the server', () => {
    const pins = readPins(ROOT);
    expect(files.Dockerfile).toContain(`FROM ${pins.node} AS`);
    expect(files['deploy/server/compose.yml']).toContain(`image: ${pins.postgis}`);
    expect(files['deploy/server/compose.yml']).toContain(`image: ${pins.traefik}`);
  });

  // Mit gleitendem Tag nennt ein Vorschlag nur einen neuen Digest, und niemand sieht, welche Fassung er bringt.
  it('name Node and the proxy by their full version', () => {
    const pins = readPins(ROOT);
    expect(pins.node).toMatch(/^node:\d+\.\d+\.\d+-bookworm-slim@/);
    expect(pins.traefik).toMatch(/^traefik:v\d+\.\d+\.\d+@/);
  });

  it('use the Node line of .nvmrc', () => {
    const major = read('.nvmrc').trim().replace(/^v/, '').split('.')[0];
    expect(readPins(ROOT).node).toMatch(new RegExp(`^node:${major}\\.`));
  });

  // Ein Vorschlag ändert nur die Stelle, die Dependabot liest. Eine zweite Stelle bliebe stehen.
  it.each([
    ['Node', 'node:[0-9][a-z0-9.-]*@sha256:', 'Dockerfile'],
    ['the proxy', 'traefik:v[0-9.]+@sha256:', 'deploy/server/compose.yml'],
  ])('name %s in one place only', (_, pattern, place) => {
    const outsideOfTestsAndDocs = [':!*.test.*', ':!docs', ':!*.md'];
    const places = execFileSync(
      'git',
      ['grep', '--untracked', '-IE', '--name-only', pattern, '--', ...outsideOfTestsAndDocs],
      { cwd: ROOT, encoding: 'utf8' },
    );
    expect(places.trim().split('\n')).toEqual([place]);
    expect(read(place).match(new RegExp(pattern, 'g'))).toHaveLength(1);
  });

  it('name the same database image everywhere', () => {
    expect(databaseImageFindings(files)).toEqual([]);
  });

  it('turn red with every missing place when only the Compose files get a new database image', () => {
    const current = composeImage(files['docker-compose.yml'], 'db');
    const proposed = {
      ...files,
      'docker-compose.yml': files['docker-compose.yml'].replaceAll(current, POSTGIS_NEXT),
      'deploy/server/compose.yml': files['deploy/server/compose.yml'].replaceAll(
        current,
        POSTGIS_NEXT,
      ),
    };
    expect(databaseImageFindings(proposed)).toEqual([
      expect.stringContaining('Dockerfile:'),
      expect.stringContaining('.github/workflows/ci.yml:'),
      expect.stringContaining('.github/workflows/image-build.yml:'),
    ]);
  });
});

describe('.github/dependabot.yml', () => {
  // Die Einträge unter `updates`, je Paketwelt als Text ohne Kommentare. Kein YAML-Leser im Repo als Abhängigkeit.
  const config = read('.github/dependabot.yml').replace(/^\s*#.*$/gm, '');
  const entries = config
    .split(/^ {2}- package-ecosystem:/m)
    .slice(1)
    .map((block) => ({ ecosystem: block.split('\n')[0].trim(), block }));
  const entryOf = (ecosystem) =>
    entries.find((entry) => entry.ecosystem === ecosystem)?.block ?? '';
  const folders = (ecosystem) => {
    const block = entryOf(ecosystem);
    const single = /^ {4}directory: (\S+)$/m.exec(block)?.[1];
    const several = /^ {4}directories: \[([^\]]*)\]$/m.exec(block)?.[1];
    return single === undefined
      ? (several ?? '').split(',').map((folder) => folder.trim().replace(/^'|'$/g, ''))
      : [single];
  };
  const folderOf = (path) => `/${dirname(path) === '.' ? '' : dirname(path)}`;
  // `ignore` je Name: der ganze Eintrag bis zum nächsten.
  const ignored = (ecosystem, name) =>
    entryOf(ecosystem)
      .split(/^ {6}- dependency-name: /m)
      .slice(1)
      .find((rule) => rule.split('\n')[0].trim().replace(/^'|'$/g, '') === name);

  it('has one entry per ecosystem', () => {
    expect(entries.map((entry) => entry.ecosystem).sort()).toEqual([
      'docker',
      'docker-compose',
      'github-actions',
      'npm',
    ]);
  });

  it.each([
    ['docker', /(dockerfile|containerfile)[^/]*$/i],
    ['docker-compose', /(^|\/)(docker-)?compose[^/]*\.ya?ml$/i],
  ])('covers every folder with a file for %s', (ecosystem, pattern) => {
    const expected = Object.keys(readImageFiles(ROOT))
      .filter((path) => pattern.test(path))
      .map(folderOf);
    expect(expected.length).toBeGreaterThan(0);
    expect(folders(ecosystem).sort()).toEqual([...new Set(expected)].sort());
  });

  it.each(entries.map((entry) => [entry.ecosystem, entry.block]))(
    'keeps the waiting time, the weekly rhythm and an upper limit for %s',
    (_, block) => {
      expect(block).toMatch(/^ {4}schedule:\n {6}interval: weekly\n {6}day: monday\n/m);
      expect(block).toMatch(/^ {4}cooldown:\n {6}default-days: 7$/m);
      expect(Number(/^ {4}open-pull-requests-limit: (\d+)$/m.exec(block)?.[1])).toBeLessThanOrEqual(
        5,
      );
    },
  );

  it.each([
    ['docker', 'node'],
    ['docker-compose', 'postgis/postgis'],
  ])('leaves out big jumps in %s for %s', (ecosystem, name) => {
    expect(ignored(ecosystem, name)).toMatch(/update-types: \[version-update:semver-major\]/);
  });

  // Der Vorschlag für die Datenbank kommt über die Compose-Dateien; das Dockerfile zieht man dort mit nach.
  it('proposes the database image once, not a second time for the Dockerfile', () => {
    const rule = ignored('docker', 'postgis/postgis');
    expect(rule).toBeDefined();
    expect(rule).not.toMatch(/update-types|versions/);
  });

  it('puts the database images of both Compose files into one proposal', () => {
    expect(entryOf('docker-compose')).toMatch(
      /^ {4}groups:\n {6}database:\n {8}patterns: \['postgis\/postgis'\]$/m,
    );
  });
});
