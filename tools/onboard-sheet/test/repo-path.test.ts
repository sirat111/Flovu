import { mkdir, mkdtemp, rm, symlink } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { isInsideGitRepo, isInsideRepo, REPO_ROOT } from '../src/repo-path.js';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'onboard-sheet-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('isInsideRepo', () => {
  it('counts the repository and every folder in it, also one whose name starts with two dots', () => {
    expect(isInsideRepo(REPO_ROOT)).toBe(true);
    expect(isInsideRepo(join(REPO_ROOT, 'docs', 'neu.xlsx'))).toBe(true);
    expect(isInsideRepo(join(REPO_ROOT, '..kunde', 'erfassung.xlsx'))).toBe(true);
  });

  it('does not count a folder outside any repository', () => {
    expect(isInsideRepo(join(dir, 'kunde-07', 'erfassung.xlsx'))).toBe(false);
  });

  // Eine Verbindung (Windows-Junction) braucht keine Adminrechte; auf anderen Systemen ist es eine Verknüpfung.
  it('follows a link into the repository, also to a path behind it that does not exist yet', async () => {
    const link = join(dir, 'sieht-aus-wie-draussen');
    await symlink(join(REPO_ROOT, 'docs'), link, 'junction');
    expect(isInsideRepo(join(link, 'neu', 'erfassung.xlsx'))).toBe(true);
  });
});

describe('isInsideGitRepo', () => {
  // Auch ein anderer Arbeitsordner oder der Haupt-Checkout neben einem Worktree ist ein Repo: Kundendaten gehören in
  // keines.
  it('finds a repository above a path that does not exist yet', async () => {
    await mkdir(join(dir, 'anderes-repo', '.git'), { recursive: true });
    expect(isInsideGitRepo(join(dir, 'anderes-repo', 'neu', 'erfassung.xlsx'))).toBe(true);
    expect(isInsideGitRepo(join(dir, 'kunde-07', 'erfassung.xlsx'))).toBe(false);
  });
});
