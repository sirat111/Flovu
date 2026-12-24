import { link, mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { FAILURE_MARK_FILE, fileFailureMark } from '../src/failure-mark.ts';
import { isBackupFileName } from '../src/names.ts';

// Der Merker überlebt den Prozess: Ein neuer Dienst über demselben Ordner sieht, dass der letzte Lauf gescheitert ist.

let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'flovu-failure-mark-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('fileFailureMark', () => {
  it('is not set in an empty folder and clearing it there is no error', async () => {
    const mark = fileFailureMark(dir);
    await expect(mark.isSet()).resolves.toBe(false);
    await expect(mark.clear()).resolves.toBeUndefined();
  });

  it('is seen by the next process and gone after it was cleared', async () => {
    await fileFailureMark(dir).set();
    await fileFailureMark(dir).set();
    await expect(fileFailureMark(dir).isSet()).resolves.toBe(true);
    await fileFailureMark(dir).clear();
    await expect(fileFailureMark(dir).isSet()).resolves.toBe(false);
    await expect(readdir(dir)).resolves.toEqual([]);
  });

  // Im selben Ordner liegen die Sicherungen: Zeigt der Name auf eine von ihnen, darf der Merker sie nicht leeren.
  it('leaves a file alone that the mark name points to', async () => {
    const other = join(dir, 'other-file');
    await writeFile(other, 'content');
    await link(other, join(dir, FAILURE_MARK_FILE));

    await expect(fileFailureMark(dir).set()).resolves.toBeUndefined();

    await expect(readFile(other, 'utf8')).resolves.toBe('content');
    await expect(fileFailureMark(dir).isSet()).resolves.toBe(true);
  });

  it('never counts as a backup', () => {
    expect(isBackupFileName(FAILURE_MARK_FILE)).toBe(false);
  });

  it('rejects when the mark cannot be written', async () => {
    const mark = fileFailureMark(join(dir, 'missing'));
    await expect(mark.set()).rejects.toThrow();
    await mkdir(join(dir, 'missing'));
    await expect(mark.set()).resolves.toBeUndefined();
  });
});
