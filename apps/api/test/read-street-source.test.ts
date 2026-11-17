import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MAX_STREET_CSV_BYTES } from '@fluvo/schemas';
import { readStreetSource } from '../ops/read-street-source.js';

// Liest die Strassen-CSV fuer `pnpm streets:import`: aus einer Datei oder, bei `-`, von stdin (Server: die Datei
// kommt per Pipe in den Betreiber-Container und bleibt dort nicht liegen). Gelesen wird hoechstens ein Byte ueber der
// Grenze, damit eine falsch gewaehlte oder endlose Quelle nie ganz in den Speicher kommt. Der Inhalt muss UTF-8 sein:
// Eine Datei in einer anderen Kodierung ergaebe sonst verstuemmelte Strassennamen, die jede Pruefung bestehen. Ein
// Byte-Order-Mark am Anfang (Tabellenprogramme schreiben es) wird entfernt. Echter Ordner im Temp-Verzeichnis,
// erfundene Inhalte.

// `stat` bleibt echt; zwei Tests ersetzen es einmal, um eine Datei zu zeigen, die nach dem Pruefen der Groesse waechst.
vi.mock('node:fs/promises', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:fs/promises')>();
  return { ...actual, stat: vi.fn(actual.stat) };
});
const fs = await import('node:fs/promises');

const encode = (text: string): Uint8Array => new TextEncoder().encode(text);
const CSV = 'street,city,district,postal_code\nTeststraße (erfunden),Testort (erfunden),,10115\n';

async function* chunks(...parts: readonly Uint8Array[]): AsyncGenerator<Uint8Array> {
  for (const part of parts) yield part;
}

const NO_STDIN = chunks();

describe('readStreetSource from a file', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fluvo-streets-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function put(name: string, content: string | Uint8Array): Promise<string> {
    const path = join(dir, name);
    await writeFile(path, content);
    return path;
  }

  it('delivers the text of the file', async () => {
    const path = await put('strassen.csv', CSV);
    expect(
      await readStreetSource(path, { maxBytes: MAX_STREET_CSV_BYTES, stdin: NO_STDIN }),
    ).toEqual({ kind: 'ok', text: CSV });
  });

  it('accepts a file of exactly the limit and refuses one byte more', async () => {
    const limit = encode(CSV).byteLength;
    const exact = await put('genau.csv', CSV);
    const over = await put('zu-gross.csv', `${CSV}x`);
    expect(await readStreetSource(exact, { maxBytes: limit, stdin: NO_STDIN })).toEqual({
      kind: 'ok',
      text: CSV,
    });
    expect(await readStreetSource(over, { maxBytes: limit, stdin: NO_STDIN })).toEqual({
      kind: 'too_large',
    });
  });

  it('reads a small file under a very high limit, because it reserves memory only for the file', async () => {
    const path = await put('klein.csv', CSV);
    expect(
      await readStreetSource(path, { maxBytes: Number.MAX_SAFE_INTEGER - 1, stdin: NO_STDIN }),
    ).toEqual({ kind: 'ok', text: CSV });
  });

  // Beim Pruefen der Groesse war die Datei kleiner als beim Lesen.
  async function shrunkAtCheck(path: string, size: number): Promise<void> {
    const real = await fs.lstat(path);
    vi.mocked(fs.stat).mockResolvedValueOnce(Object.assign(real, { size }));
  }

  it('refuses a file that grew after its size was checked instead of reading only part of it', async () => {
    const path = await put('waechst.csv', CSV);
    await shrunkAtCheck(path, 5);
    expect(await readStreetSource(path, { maxBytes: 1024, stdin: NO_STDIN })).toEqual({
      kind: 'changed',
    });
  });

  it('still calls a file too large that grew past the limit after its size was checked', async () => {
    const path = await put('waechst-zu-gross.csv', CSV);
    await shrunkAtCheck(path, 10);
    expect(await readStreetSource(path, { maxBytes: 10, stdin: NO_STDIN })).toEqual({
      kind: 'too_large',
    });
  });

  it('removes a byte order mark at the start', async () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, ...encode(CSV)]);
    const path = await put('mit-bom.csv', withBom);
    expect(await readStreetSource(path, { maxBytes: 1024, stdin: NO_STDIN })).toEqual({
      kind: 'ok',
      text: CSV,
    });
  });

  it('refuses a file that is not UTF-8', async () => {
    // „Teststraße" in Latin-1: das ß ist ein einzelnes Byte 0xDF, in UTF-8 ungueltig.
    const latin1 = new Uint8Array([
      ...encode('street,city,district,postal_code\nTeststra'),
      0xdf,
      ...encode('e,,,10115\n'),
    ]);
    const path = await put('latin1.csv', latin1);
    expect(await readStreetSource(path, { maxBytes: 1024, stdin: NO_STDIN })).toEqual({
      kind: 'not_utf8',
    });
  });

  it('reports a missing file and a folder in place of a file', async () => {
    expect(
      await readStreetSource(join(dir, 'fehlt.csv'), { maxBytes: 1024, stdin: NO_STDIN }),
    ).toEqual({ kind: 'missing' });
    const folder = join(dir, 'ordner.csv');
    await mkdir(folder);
    expect(await readStreetSource(folder, { maxBytes: 1024, stdin: NO_STDIN })).toEqual({
      kind: 'unreadable',
    });
  });
});

describe('readStreetSource from stdin', () => {
  it('reads all chunks for -', async () => {
    const bytes = encode(CSV);
    const stdin = chunks(bytes.subarray(0, 10), bytes.subarray(10));
    expect(await readStreetSource('-', { maxBytes: 1024, stdin })).toEqual({
      kind: 'ok',
      text: CSV,
    });
  });

  it('stops reading an endless input right after the limit', async () => {
    let pulled = 0;
    async function* endless(): AsyncGenerator<Uint8Array> {
      for (;;) {
        pulled += 1;
        yield encode('abcd');
      }
    }
    expect(await readStreetSource('-', { maxBytes: 10, stdin: endless() })).toEqual({
      kind: 'too_large',
    });
    // 10 Bytes Grenze, 4 Bytes je Stueck: Nach dem dritten Stueck ist die Grenze ueberschritten.
    expect(pulled).toBeLessThanOrEqual(4);
  });

  it('refuses input that is not UTF-8', async () => {
    const stdin = chunks(new Uint8Array([0x41, 0xdf, 0x42]));
    expect(await readStreetSource('-', { maxBytes: 1024, stdin })).toEqual({ kind: 'not_utf8' });
  });
});
