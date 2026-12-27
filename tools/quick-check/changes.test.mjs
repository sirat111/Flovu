import { rmSync } from 'node:fs';
import { join } from 'node:path';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import {
  clonedRepo,
  commit,
  git,
  removeFolders,
  removeTemplate,
  write,
} from '../../.claude/hooks/test/throwaway-repo.mjs';
import {
  baseOf,
  changedContent,
  changedPaths,
  commitAdditions,
  filesMatching,
  uncommittedPaths,
} from './changes.mjs';

afterEach(removeFolders);
afterAll(removeTemplate);

function branchedRepo() {
  const { main, github } = clonedRepo('flovu-quick-check-');
  git(main, 'switch', '-q', '-c', 'feat/x');
  return { root: main, github };
}
const added = (file) => file.lines.filter((_, i) => file.added.has(i + 1));
const byPath = (files) => Object.fromEntries(files.map((file) => [file.path, file]));

describe('was sich gegenüber origin/main geändert hat', () => {
  it('zählt Eingechecktes, Offenes und Neues, nicht aber Ignoriertes und Unverändertes', () => {
    const { root } = branchedRepo();
    commit(root, 'committed.ts', 'one');
    write(root, 'notes.md', 'changed\n');
    write(root, 'new file äöü.ts', 'x\n');
    write(root, 'secret.local', 'ignored\n');
    expect(changedPaths(root, baseOf(root))).toEqual([
      { path: 'committed.ts', exists: true },
      { path: 'new file äöü.ts', exists: true },
      { path: 'notes.md', exists: true },
    ]);
    expect(uncommittedPaths(root).sort()).toEqual(['new file äöü.ts', 'notes.md']);
  });

  it('nennt gelöschte und umbenannte Dateien, auch den alten Namen', () => {
    const { root } = branchedRepo();
    rmSync(join(root, 'notes.md'));
    git(root, 'mv', '.claude/settings.json', 'moved.json');
    expect(changedPaths(root, baseOf(root))).toEqual([
      { path: '.claude/settings.json', exists: false },
      { path: 'moved.json', exists: true },
      { path: 'notes.md', exists: false },
    ]);
  });

  it('rechnet Änderungen von main nicht dem Zweig zu', () => {
    const { root, github } = branchedRepo();
    commit(root, 'own.ts', 'own');
    commit(github, 'foreign.ts', 'foreign');
    git(root, 'fetch', '-q');
    expect(changedPaths(root, baseOf(root)).map(({ path }) => path)).toEqual(['own.ts']);
    git(root, 'merge', '-q', '--no-edit', 'origin/main');
    expect(changedPaths(root, baseOf(root)).map(({ path }) => path)).toEqual(['own.ts']);
  });

  it('findet Dateien zu einem Muster, auch neue, aber keine gelöschten', () => {
    const { root } = branchedRepo();
    commit(root, 'apps/x/old.db.test.ts', 'one');
    commit(root, 'apps/x/gone.db.test.ts', 'one');
    rmSync(join(root, 'apps/x/gone.db.test.ts'));
    write(root, 'packages/y/new.db.test.ts', 'x\n');
    write(root, 'packages/y/new.test.ts', 'x\n');
    expect(filesMatching(root, '*.db.test.ts').sort()).toEqual([
      'apps/x/old.db.test.ts',
      'packages/y/new.db.test.ts',
    ]);
  });

  it('sagt, was zu tun ist, wenn origin/main fehlt', () => {
    const { root } = branchedRepo();
    git(root, 'update-ref', '-d', 'refs/remotes/origin/main');
    expect(() => baseOf(root)).toThrow(/git fetch origin main/);
  });
});

describe('Inhalt der geänderten Dateien', () => {
  it('liefert den ganzen Text und kennzeichnet die neuen Zeilen', () => {
    const { root } = branchedRepo();
    write(root, 'notes.md', 'first notes\n++ looks like a header\n@@ -1 +1 @@\nlast');
    write(root, 'new.ts', 'a\r\nb\r\n');
    const files = byPath(changedContent(root, baseOf(root)));
    expect(files['notes.md'].lines).toEqual([
      'first notes',
      '++ looks like a header',
      '@@ -1 +1 @@',
      'last',
    ]);
    expect(added(files['notes.md'])).toEqual(['++ looks like a header', '@@ -1 +1 @@', 'last']);
    expect(files['notes.md'].isNew).toBe(false);
    expect(added(files['new.ts'])).toEqual(['a', 'b']);
    expect(files['new.ts'].isNew).toBe(true);
  });

  it('liest auf Wunsch den Commit statt des Ordners', () => {
    const { root } = branchedRepo();
    commit(root, 'x.ts', 'x', 'committed\n');
    write(root, 'x.ts', 'only in the folder\n');
    write(root, 'untracked.ts', 'only in the folder\n');
    const files = changedContent(root, baseOf(root), 'HEAD');
    expect(files.map(({ path, lines }) => [path, lines])).toEqual([['x.ts', ['committed']]]);
  });

  it('hält eine umbenannte Datei nicht für neu', () => {
    const { root } = branchedRepo();
    const text = Array.from({ length: 20 }, (_, i) => `line ${i}\n`).join('');
    commit(root, 'old.ts', 'old', text);
    git(root, 'push', '-q', 'origin', 'HEAD:main-next');
    git(root, 'update-ref', 'refs/remotes/origin/main', 'HEAD');
    git(root, 'mv', 'old.ts', 'renamed.ts');
    write(root, 'renamed.ts', `${text}one more\n`);
    const files = byPath(changedContent(root, baseOf(root)));
    expect(Object.keys(files)).toEqual(['renamed.ts']);
    expect(added(files['renamed.ts'])).toEqual(['one more']);
  });

  it('kommt mit Binärdateien und leeren Dateien zurecht', () => {
    const { root } = branchedRepo();
    write(root, 'image.png', Buffer.from([0x89, 0x50, 0, 0, 1, 2, 3]));
    write(root, 'empty.ts', '');
    commit(root, 'committed.png', 'image', Buffer.from([0x89, 0x50, 0, 0, 1, 2, 3]));
    const files = changedContent(root, baseOf(root));
    expect(files.map(({ path }) => path).sort()).toEqual([
      'committed.png',
      'empty.ts',
      'image.png',
    ]);
  });
});

describe('neue Zeilen je Commit', () => {
  it('sieht auch, was ein späterer Commit wieder entfernt', () => {
    const { root } = branchedRepo();
    commit(root, 'a.ts', 'add', 'temporary value\n');
    commit(root, 'a.ts', 'remove', 'clean\n');
    const texts = commitAdditions(root, ['HEAD']);
    expect(texts.map(({ path, text }) => [path, text])).toEqual([
      ['a.ts', 'clean'],
      ['a.ts', 'temporary value'],
    ]);
    expect(texts[0].commit).toMatch(/^[0-9a-f]{7,}$/);
  });

  it('übergeht, was schon hochgeladen ist', () => {
    const { root } = branchedRepo();
    commit(root, 'a.ts', 'add', 'uploaded\n');
    git(root, 'push', '-q', 'origin', 'feat/x');
    commit(root, 'b.ts', 'add', 'fresh\n');
    expect(commitAdditions(root, ['HEAD']).map(({ path }) => path)).toEqual(['b.ts']);
  });

  it('sieht, was erst ein Merge-Commit hinzufügt', () => {
    const { root } = branchedRepo();
    git(root, 'switch', '-q', '-c', 'side');
    commit(root, 'side.ts', 'side');
    git(root, 'switch', '-q', 'feat/x');
    commit(root, 'a.ts', 'own');
    git(root, 'merge', '-q', '--no-commit', '--no-ff', 'side');
    write(root, 'a.ts', 'slipped into the merge\n');
    git(root, 'add', 'a.ts');
    git(root, 'commit', '-q', '-m', 'merge side');
    expect(commitAdditions(root, ['HEAD']).map(({ text }) => text)).toContain(
      'slipped into the merge',
    );
  });
});
