import * as fs from 'node:fs/promises';
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeFolder, type FolderFs } from '../src/write-folder.js';

// Gegen einen echten Wegwerf-Ordner. Eine von Excel gesperrte Datei wird nachgestellt, indem das Umbenennen oder
// Schreiben genau einer Datei scheitert.

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'onboard-sheet-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const text = (s: string): Uint8Array => new TextEncoder().encode(s);
const file = (name: string, content: string) => ({ file: name, bytes: text(content) });

async function contents(): Promise<Record<string, string>> {
  const names = (await readdir(dir)).sort();
  return Object.fromEntries(
    await Promise.all(names.map(async (n) => [n, await readFile(join(dir, n), 'utf8')] as const)),
  );
}

function failing(when: (op: 'rename' | 'writeFile' | 'unlink', path: string) => boolean): FolderFs {
  const fail = (): never => {
    throw Object.assign(new Error('gesperrt'), { code: 'EBUSY' });
  };
  return {
    lstat: fs.lstat,
    writeFile: (path, data, options) =>
      when('writeFile', String(path)) ? Promise.reject(fail()) : fs.writeFile(path, data, options),
    rename: (from, to) =>
      when('rename', String(from)) || when('rename', String(to))
        ? Promise.reject(fail())
        : fs.rename(from, to),
    unlink: (path) => (when('unlink', String(path)) ? Promise.reject(fail()) : fs.unlink(path)),
  };
}

describe('writeFolder', () => {
  it('writes new files, replaces old ones and removes what is listed', async () => {
    await writeFile(join(dir, 'a.csv'), 'alt a');
    await writeFile(join(dir, 'c.csv'), 'alt c');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a'), file('b.csv', 'neu b')],
      ['c.csv', 'd.csv'],
    );
    expect(outcome).toEqual({ kind: 'ok', removed: ['c.csv'], leftovers: 0 });
    expect(await contents()).toEqual({ 'a.csv': 'neu a', 'b.csv': 'neu b' });
  });

  it('changes nothing when a file cannot be replaced, as when Excel holds it open', async () => {
    await writeFile(join(dir, 'a.csv'), 'alt a');
    await writeFile(join(dir, 'b.csv'), 'alt b');
    const locked = join(dir, 'b.csv');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a'), file('b.csv', 'neu b')],
      [],
      failing((op, path) => op === 'rename' && path === locked),
    );
    expect(outcome).toEqual({ kind: 'failed', file: 'b.csv' });
    expect(await contents()).toEqual({ 'a.csv': 'alt a', 'b.csv': 'alt b' });
  });

  it('changes nothing when an old file to remove is locked', async () => {
    await writeFile(join(dir, 'a.csv'), 'alt a');
    await writeFile(join(dir, 'c.csv'), 'alt c');
    const locked = join(dir, 'c.csv');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a')],
      ['c.csv'],
      failing((op, path) => op === 'rename' && path === locked),
    );
    expect(outcome).toEqual({ kind: 'failed', file: 'c.csv' });
    expect(await contents()).toEqual({ 'a.csv': 'alt a', 'c.csv': 'alt c' });
  });

  it('changes nothing and leaves no temporary file when writing fails', async () => {
    await writeFile(join(dir, 'a.csv'), 'alt a');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a'), file('b.csv', 'neu b')],
      [],
      failing((op, path) => op === 'writeFile' && path.includes('b.csv')),
    );
    expect(outcome).toEqual({ kind: 'failed', file: 'b.csv' });
    expect(await contents()).toEqual({ 'a.csv': 'alt a' });
  });

  it('puts everything back when a new file cannot take its place after others already did', async () => {
    await writeFile(join(dir, 'a.csv'), 'alt a');
    await writeFile(join(dir, 'b.csv'), 'alt b');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a'), file('b.csv', 'neu b')],
      [],
      failing((op, path) => op === 'rename' && /b\.csv\.[0-9a-f]+\.tmp$/.test(path)),
    );
    expect(outcome).toEqual({ kind: 'failed', file: 'b.csv' });
    expect(await contents()).toEqual({ 'a.csv': 'alt a', 'b.csv': 'alt b' });
  });

  it('says the folder is mixed when even putting things back fails', async () => {
    let broken = false;
    await writeFile(join(dir, 'a.csv'), 'alt a');
    await writeFile(join(dir, 'b.csv'), 'alt b');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a'), file('b.csv', 'neu b')],
      [],
      // Erst scheitert das Einsetzen von b.csv, danach auch das Zurückholen der alten a.csv.
      failing((op, path) => {
        if (op !== 'rename') return false;
        if (/b\.csv\.[0-9a-f]+\.tmp$/.test(path)) return (broken = true);
        return broken && /a\.csv\.old-[0-9a-f]+$/.test(path);
      }),
    );
    expect(outcome).toEqual({ kind: 'inconsistent', file: 'b.csv' });
  });

  it('counts old copies it could not delete at the end, after everything is in place', async () => {
    await writeFile(join(dir, 'a.csv'), 'alt a');
    const outcome = await writeFolder(
      dir,
      [file('a.csv', 'neu a')],
      [],
      failing((op, path) => op === 'unlink' && path.includes('.old-')),
    );
    expect(outcome).toEqual({ kind: 'ok', removed: [], leftovers: 1 });
    const names = Object.keys(await contents());
    expect(names.filter((n) => n.startsWith('a.csv.old-'))).toHaveLength(1);
    expect((await contents())['a.csv']).toBe('neu a');
  });

  it('reports a folder that does not exist or is a file', async () => {
    expect(await writeFolder(join(dir, 'fehlt'), [file('a.csv', 'x')], [])).toEqual({
      kind: 'dir_missing',
    });
    await writeFile(join(dir, 'datei'), 'x');
    expect(await writeFolder(join(dir, 'datei'), [file('a.csv', 'x')], [])).toEqual({
      kind: 'dir_missing',
    });
  });
});
