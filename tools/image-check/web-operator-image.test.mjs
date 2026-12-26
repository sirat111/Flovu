import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { isSentToBuild, parseDockerignore } from './dockerignore.mjs';
import {
  OPERATOR_COMMAND_FILES,
  findForbiddenPaths,
  findMissingRequiredFiles,
} from './image-check.mjs';

// Das Programm-Image liefert unter dem Betreiber-Namen die Betreiber-App aus (ADR 0071 Punkt 1). Es muss sie
// deshalb bauen und enthalten — nur ihren gebauten Ordner, ohne Quellen, ohne Service Worker. Die Dateiliste prüft
// findForbiddenPaths am gebauten Image; hier stehen die Bauteile davor.
const read = (path) =>
  readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');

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

/** Die Kette der Bau-Stufen von `stage` bis zu einem Image außerhalb der Datei. */
function stageChain(dockerfile, stage) {
  const parents = new Map(
    [...dockerfile.matchAll(/^FROM\s+(\S+)\s+AS\s+(\S+)\s*$/gim)].map((m) => [m[2], m[1]]),
  );
  const chain = [];
  for (let current = stage; parents.has(current); current = parents.get(current)) {
    chain.push(current);
    if (chain.length > parents.size) throw new Error('Bau-Stufen im Kreis');
  }
  return chain;
}

/** Die Stufe, deren RUN-Zeile die Betreiber-App baut. */
function operatorBuildStage(dockerfile) {
  const stages = [...dockerfile.matchAll(/^FROM\s+\S+\s+AS\s+(\S+)\s*$/gim)].map((m) => m[1]);
  return stages.find((stage) =>
    stageLines(dockerfile, stage).some((line) =>
      /^RUN\b.*pnpm\s+--filter\s+@fluvo\/web-operator\s+build\b/.test(line),
    ),
  );
}

describe('the operator app in the program image', () => {
  const dockerfile = read('Dockerfile');

  it('copies the manifest of the operator app with the other manifests', () => {
    expect(stageLines(dockerfile, 'manifests')).toContain(
      'COPY apps/web-operator/package.json apps/web-operator/',
    );
  });

  it('builds the operator app without network on the full install', () => {
    const stage = operatorBuildStage(dockerfile);
    expect(stage, 'keine Stufe baut @fluvo/web-operator').toBeDefined();
    expect(stageChain(dockerfile, stage)).toContain('deps');
    const run = stageLines(dockerfile, stage).find((line) => /@fluvo\/web-operator/.test(line));
    expect(run).toMatch(/^RUN\s+--network=none\b/);
  });

  it('copies the sources the build of the operator app needs into its build stage', () => {
    const stage = operatorBuildStage(dockerfile);
    expect(stage, 'keine Stufe baut @fluvo/web-operator').toBeDefined();
    const copies = stageLines(dockerfile, stage)
      .filter((line) => /^COPY\b/.test(line))
      .join('\n');
    for (const part of [
      'apps/web-operator/index.html',
      'apps/web-operator/vite.config.ts',
      'apps/web-operator/tsconfig.json',
      'apps/web-operator/src',
      'tsconfig.base.json',
      'docs/konzept/oberflaechen/design-system/tokens.css',
      'docs/konzept/oberflaechen/design-system/bausteine.css',
    ]) {
      expect(copies, part).toContain(part);
    }
  });

  it('puts only the built operator app into the program image', () => {
    const stage = operatorBuildStage(dockerfile);
    expect(stage, 'keine Stufe baut @fluvo/web-operator').toBeDefined();
    expect(stageLines(dockerfile, 'app-files')).toContain(
      `COPY --from=${stage} /app/apps/web-operator/dist apps/web-operator/dist`,
    );
    expect(stageLines(dockerfile, 'app-files').join('\n')).not.toMatch(/apps\/web-operator\/src/);
  });

  it('keeps the operator app out of the backup image', () => {
    const run = stageLines(dockerfile, 'backup-files').find((line) =>
      /^RUN\b.*\brm -rf\b/.test(line),
    );
    expect(run).toMatch(/\bapps\/web-operator\b/);
  });
});

describe('.dockerignore for the operator app', () => {
  const rules = parseDockerignore(read('.dockerignore'));

  it.each([
    'apps/web-operator/package.json',
    'apps/web-operator/index.html',
    'apps/web-operator/vite.config.ts',
    'apps/web-operator/tsconfig.json',
    'apps/web-operator/src/main.tsx',
    'apps/web-operator/src/OperatorApp.tsx',
    'apps/web-operator/src/session/api.ts',
    'apps/web-operator/src/styles.css',
  ])('sends %s to the build', (file) => {
    expect(isSentToBuild(rules, file)).toBe(true);
  });

  it.each([
    'apps/web-operator/src/OperatorApp.start.test.tsx',
    'apps/web-operator/test/setup.ts',
    'apps/web-operator/__fixtures__/forbidden-core/index.ts',
    'apps/web-operator/dist/index.html',
  ])('keeps %s out of the build', (file) => {
    expect(isSentToBuild(rules, file)).toBe(false);
  });
});

describe('positive list of the program image for the operator app', () => {
  it('allows the built page and its bundles at their build place', () => {
    const built = [
      '/app/apps/web-operator/package.json',
      '/app/apps/web-operator/dist/index.html',
      '/app/apps/web-operator/dist/assets/index-C_V5v_hd.js',
      '/app/apps/web-operator/dist/assets/index-BxPtb-ht.css',
      '/app/apps/web-operator/dist/assets/nunito-latin-700-normal-Dort48En.woff2',
    ];
    expect(findForbiddenPaths(built, 'app')).toEqual([]);
  });

  it.each([
    '/app/apps/web-operator/dist/sw.js',
    '/app/apps/web-operator/dist/workbox-2fbc6a65.js',
    '/app/apps/web-operator/dist/manifest.webmanifest',
    '/app/apps/web-operator/src/OperatorApp.tsx',
    '/app/apps/web-operator/dist/kunden.csv',
    '/app/apps/web-operator/dist/assets/kunden.png',
  ])('rejects %s', (path) => {
    expect(findForbiddenPaths([path], 'app')).toEqual([path]);
  });
});

// Ohne die Seite bekäme der Betreiber-Name nur 404, und der Server startete mit eingeschaltetem Bereich gar nicht:
// `index.html` der Betreiber-App ist im Programm-Image Pflicht, nicht nur erlaubt.
describe('required files of the program image for the operator app', () => {
  const OPERATOR_INDEX = '/app/apps/web-operator/dist/index.html';
  // Die Konto-Befehle sind ebenfalls Pflicht (operator-command-image.test.mjs); hier geht es nur um die Seite.
  const others = [
    '/app/apps/api/src/server.ts',
    '/app/apps/web-staff/dist/index.html',
    '/app/apps/web-operator/dist/assets/index-C_V5v_hd.js',
    ...OPERATOR_COMMAND_FILES.map((file) => `/app/${file}`),
  ];

  it('finds nothing missing when the page of the operator app is in the image', () => {
    expect(findMissingRequiredFiles([...others, OPERATOR_INDEX], 'app')).toEqual([]);
  });

  it('names the page of the operator app when it is missing', () => {
    expect(findMissingRequiredFiles(others, 'app')).toEqual([OPERATOR_INDEX]);
  });

  it('requires it only in the program image', () => {
    expect(findMissingRequiredFiles([], 'ops')).toEqual([]);
    expect(findMissingRequiredFiles([], 'backup')).toEqual([]);
  });

  it('refuses an unknown target', () => {
    expect(() => findMissingRequiredFiles([], 'gibtsnicht')).toThrow(/Unbekanntes Ziel/);
  });
});
