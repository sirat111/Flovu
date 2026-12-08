import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { findMissingManifestCopies, workspacePatterns } from './dockerfile-manifests.mjs';
import { isSentToBuild, parseDockerignore } from './dockerignore.mjs';

const root = fileURLToPath(new URL('../..', import.meta.url));

const WORKSPACE = `packages:
  - 'apps/*'
  - "packages/modules/*"
  # Kommentar
  - tools/osm-streets
overrides:
  esbuild: '>=0.25.0'
`;

describe('workspacePatterns', () => {
  it('reads the package patterns and nothing after the list', () => {
    expect(workspacePatterns(WORKSPACE)).toEqual([
      'apps/*',
      'packages/modules/*',
      'tools/osm-streets',
    ]);
  });
});

describe('findMissingManifestCopies', () => {
  const dockerfile = [
    'FROM node AS manifests',
    'COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./',
    'COPY apps/api/package.json apps/api/',
    'COPY packages/db/package.json packages/db/',
  ].join('\n');

  it('accepts a Dockerfile that copies every manifest', () => {
    expect(findMissingManifestCopies(dockerfile, ['apps/api', 'packages/db'])).toEqual([]);
  });

  // Ohne die Kopie bleibt der Bau grün, das Paket zeigt im Image aber ins Leere.
  it('names every package whose manifest is not copied', () => {
    expect(
      findMissingManifestCopies(dockerfile, [
        'apps/api',
        'packages/core',
        'packages/db',
        'tools/x',
      ]),
    ).toEqual(['packages/core', 'tools/x']);
  });

  it('does not count a manifest that is only mentioned in a comment', () => {
    const commented = `${dockerfile}\n# COPY packages/core/package.json packages/core/`;
    expect(findMissingManifestCopies(commented, ['packages/core'])).toEqual(['packages/core']);
  });
});

// Echte Dateien: Jedes Workspace-Paket aus pnpm-workspace.yaml hat seine COPY-Zeile im Dockerfile.
function expand(pattern) {
  if (!pattern.endsWith('/*')) return [pattern];
  const parent = pattern.slice(0, -2);
  return readdirSync(join(root, parent), { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => `${parent}/${entry.name}`);
}

describe('Dockerfile of this repository', () => {
  it('copies the manifest of every workspace package', () => {
    const patterns = workspacePatterns(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
    const packageDirs = patterns
      .flatMap(expand)
      .filter((dir) => existsSync(join(root, dir, 'package.json')));
    expect(packageDirs.length).toBeGreaterThan(0);
    expect(
      findMissingManifestCopies(readFileSync(join(root, 'Dockerfile'), 'utf8'), packageDirs),
    ).toEqual([]);
  });

  // Eine COPY-Zeile allein genügt nicht: Lässt die .dockerignore das Manifest nicht durch, bricht der Bau ab.
  it('sends the manifest of every workspace package to the build', () => {
    const patterns = workspacePatterns(readFileSync(join(root, 'pnpm-workspace.yaml'), 'utf8'));
    const rules = parseDockerignore(readFileSync(join(root, '.dockerignore'), 'utf8'));
    const manifests = patterns
      .flatMap(expand)
      .filter((dir) => existsSync(join(root, dir, 'package.json')))
      .map((dir) => `${dir}/package.json`);
    expect(manifests.filter((file) => !isSentToBuild(rules, file))).toEqual([]);
  });
});
