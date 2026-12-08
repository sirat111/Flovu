import { mkdir, mkdtemp, readdir, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { writeNewFile } from '../src/new-file.js';

let dir = '';

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'onboard-sheet-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

const text = (s: string): Uint8Array => new TextEncoder().encode(s);

describe('writeNewFile', () => {
  it('writes a new file and never overwrites an existing one', async () => {
    const path = join(dir, 'erfassung.xlsx');
    expect(await writeNewFile(path, text('eins'), { replace: false })).toBe('ok');
    expect(await writeNewFile(path, text('zwei'), { replace: false })).toBe('exists');
    expect(await readFile(path, 'utf8')).toBe('eins');
    expect(await readdir(dir)).toEqual(['erfassung.xlsx']);
  });

  it('replaces only when asked, and then completely', async () => {
    const path = join(dir, 'vorlage.xlsx');
    await writeNewFile(path, text('alt'), { replace: false });
    expect(await writeNewFile(path, text('neu'), { replace: true })).toBe('ok');
    expect(await readFile(path, 'utf8')).toBe('neu');
    expect(await readdir(dir)).toEqual(['vorlage.xlsx']);
  });

  it('fails without leaving anything when the folder is missing or the name is a folder', async () => {
    expect(await writeNewFile(join(dir, 'fehlt', 'x.xlsx'), text('x'), { replace: false })).toBe(
      'failed',
    );
    await mkdir(join(dir, 'ordner.xlsx'));
    expect(await writeNewFile(join(dir, 'ordner.xlsx'), text('x'), { replace: false })).toBe(
      'exists',
    );
    expect(await readdir(dir)).toEqual(['ordner.xlsx']);
  });
});
