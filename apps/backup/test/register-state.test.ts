import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fileStateStore, REGISTER_STATE_FILE } from '../src/register/state-file.ts';

// Der Boden des Schiebers (ADR 0066 Abschnitt 7) als kleine Datei im Sicherungsordner, wie der Stand der Sicherungen
// aus den Dateinamen (ADR 0062 D5). Geschrieben wird über eine Zwischendatei und Umbenennen: Bricht der Container
// mittendrin ab, bleibt der alte Stand oder der neue, nie ein halber. Fehlt die Datei oder ist sie kaputt, beginnt
// der Schieber von vorn — das kostet nur Anfragen.

const NAME = '0000000000000000042-0123456789abcdef.age';
let dir: string;

beforeEach(async () => {
  dir = await mkdtemp(join(tmpdir(), 'fluvo-register-state-'));
});

afterEach(async () => {
  await rm(dir, { recursive: true, force: true });
});

describe('register state file', () => {
  it('says missing before the first write and returns what was written', async () => {
    const store = fileStateStore(dir);
    expect(await store.read()).toBe('missing');
    await store.write({ seq: '42', name: NAME });
    expect(await store.read()).toEqual({ seq: '42', name: NAME });
    expect(await readdir(dir)).toEqual([REGISTER_STATE_FILE]);
  });

  it('replaces the old floor without leaving a temporary file', async () => {
    const store = fileStateStore(dir);
    await store.write({ seq: '42', name: NAME });
    await store.write({ seq: '43', name: NAME.replace('42', '43') });
    expect(await store.read()).toEqual({ seq: '43', name: NAME.replace('42', '43') });
    expect(await readdir(dir)).toEqual([REGISTER_STATE_FILE]);
  });

  it('calls a broken or foreign file invalid', async () => {
    const store = fileStateStore(dir);
    for (const content of [
      'kaputt',
      '{}',
      JSON.stringify({ seq: '0', name: NAME }),
      JSON.stringify({ seq: '42', name: '../x' }),
      JSON.stringify({ seq: '42', name: NAME, extra: 1 }),
    ]) {
      await writeFile(join(dir, REGISTER_STATE_FILE), content);
      expect(await store.read()).toBe('invalid');
    }
  });

  it('writes a file only the owner can read', async () => {
    const store = fileStateStore(dir);
    await store.write({ seq: '42', name: NAME });
    expect(JSON.parse(await readFile(join(dir, REGISTER_STATE_FILE), 'utf8'))).toEqual({
      seq: '42',
      name: NAME,
    });
  });
});
