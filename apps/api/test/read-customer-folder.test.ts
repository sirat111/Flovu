import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { MAX_IMPORT_CSV_BYTES } from '@fluvo/schemas';
import { CUSTOMER_FILES, readCustomerFolder } from '../ops/read-customer-folder.js';

// Liest den Kunden-Ordner von `pnpm onboard`: nur die sieben bekannten Dateinamen, ohne einer symbolischen Verknüpfung
// zu folgen, jede Größe vorab geprüft und höchstens ein Byte über der Grenze gelesen, damit eine falsch gewählte
// Riesendatei nie ganz in den Speicher kommt. Echter Ordner im Temp-Verzeichnis, erfundene Inhalte.

const FILES = [
  'restaurant.csv',
  'kategorien.csv',
  'gerichte.csv',
  'extras.csv',
  'pflichtauswahl.csv',
] as const;

// Liefergebiet und Öffnungszeiten: optional, nach den fünf Dateien von Restaurant und Karte.
const ZONE_FILES = ['lieferzonen.csv', 'oeffnungszeiten.csv'] as const;
const ALL_FILES = [...FILES, ...ZONE_FILES] as const;

const decode = (bytes: Uint8Array): string => new TextDecoder().decode(bytes);

describe('readCustomerFolder', () => {
  let dir: string;

  beforeEach(async () => {
    dir = await mkdtemp(join(tmpdir(), 'fluvo-onboard-'));
  });

  afterEach(async () => {
    await rm(dir, { recursive: true, force: true });
  });

  async function put(name: string, content: string | Uint8Array): Promise<void> {
    await writeFile(join(dir, name), content);
  }

  it('knows exactly the seven names, the two for delivery zones and opening hours last', () => {
    expect(CUSTOMER_FILES).toEqual(ALL_FILES);
  });

  it('delivers the bytes of all seven files', async () => {
    for (const name of ALL_FILES) await put(name, `erfundener Inhalt von ${name}\n`);

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(Object.keys(result.files).sort()).toEqual([...ALL_FILES].sort());
    for (const name of ALL_FILES) {
      const file = result.files[name];
      if (file.kind !== 'ok') throw new Error(`${name}: expected ok, got ${file.kind}`);
      expect(decode(file.bytes)).toBe(`erfundener Inhalt von ${name}\n`);
    }
  });

  it('keeps the bytes as they are, including a BOM', async () => {
    const withBom = new Uint8Array([0xef, 0xbb, 0xbf, 0x41, 0x3b, 0x42, 0x0d, 0x0a]);
    await put('kategorien.csv', withBom);

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    const file = result.files['kategorien.csv'];
    if (file.kind !== 'ok') throw new Error(`expected ok, got ${file.kind}`);
    expect([...file.bytes]).toEqual([...withBom]);
  });

  it('marks files that are not there as missing', async () => {
    await put('kategorien.csv', 'erfunden\n');
    await put('gerichte.csv', 'erfunden\n');

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['restaurant.csv']).toEqual({ kind: 'missing' });
    expect(result.files['extras.csv']).toEqual({ kind: 'missing' });
    expect(result.files['pflichtauswahl.csv']).toEqual({ kind: 'missing' });
    expect(result.files['gerichte.csv'].kind).toBe('ok');
  });

  it('marks delivery zones and opening hours as missing when only the five other files are there', async () => {
    for (const name of FILES) await put(name, 'erfunden\n');

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['lieferzonen.csv']).toEqual({ kind: 'missing' });
    expect(result.files['oeffnungszeiten.csv']).toEqual({ kind: 'missing' });
    expect(FILES.map((name) => result.files[name].kind)).toEqual(FILES.map(() => 'ok'));
  });

  it('reports a folder that does not exist', async () => {
    expect(await readCustomerFolder(join(dir, 'gibt-es-nicht'))).toEqual({ kind: 'dir_missing' });
  });

  it('reports a path that is a file instead of a folder as missing folder', async () => {
    await put('keinordner.csv', 'erfunden\n');
    expect(await readCustomerFolder(join(dir, 'keinordner.csv'))).toEqual({ kind: 'dir_missing' });
  });

  it('reports a known name that is a folder as unreadable', async () => {
    await mkdir(join(dir, 'gerichte.csv'));
    await put('kategorien.csv', 'erfunden\n');

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['gerichte.csv']).toEqual({ kind: 'unreadable' });
    expect(result.files['kategorien.csv'].kind).toBe('ok');
  });

  it('refuses a file above the import limit without delivering its bytes', async () => {
    await put('gerichte.csv', new Uint8Array(MAX_IMPORT_CSV_BYTES + 1));
    await put('kategorien.csv', new Uint8Array(MAX_IMPORT_CSV_BYTES));

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['gerichte.csv']).toEqual({ kind: 'too_large' });
    // Genau an der Grenze ist noch erlaubt; die Prüfung des Inhalts übernimmt der Leser.
    const atLimit = result.files['kategorien.csv'];
    if (atLimit.kind !== 'ok') throw new Error(`expected ok, got ${atLimit.kind}`);
    expect(atLimit.bytes.byteLength).toBe(MAX_IMPORT_CSV_BYTES);
  });

  it('refuses delivery zones above the import limit and takes opening hours exactly at it', async () => {
    await put('lieferzonen.csv', new Uint8Array(MAX_IMPORT_CSV_BYTES + 1));
    await put('oeffnungszeiten.csv', new Uint8Array(MAX_IMPORT_CSV_BYTES));

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['lieferzonen.csv']).toEqual({ kind: 'too_large' });
    const atLimit = result.files['oeffnungszeiten.csv'];
    if (atLimit.kind !== 'ok') throw new Error(`expected ok, got ${atLimit.kind}`);
    expect(atLimit.bytes.byteLength).toBe(MAX_IMPORT_CSV_BYTES);
  });

  it('reports delivery zones that are a folder as unreadable and still reads opening hours', async () => {
    await mkdir(join(dir, 'lieferzonen.csv'));
    await put('oeffnungszeiten.csv', 'Tag;Von;Bis\r\nMontag;11:00;22:00\r\n');

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['lieferzonen.csv']).toEqual({ kind: 'unreadable' });
    const hours = result.files['oeffnungszeiten.csv'];
    if (hours.kind !== 'ok') throw new Error(`expected ok, got ${hours.kind}`);
    expect(decode(hours.bytes)).toBe('Tag;Von;Bis\r\nMontag;11:00;22:00\r\n');
  });

  it('reads the template folder of the repository completely', async () => {
    const template = fileURLToPath(
      new URL('../../../docs/vorlagen/speisekarte-import/', import.meta.url),
    );
    const result = await readCustomerFolder(template);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(FILES.map((name) => result.files[name].kind)).toEqual(FILES.map(() => 'ok'));
  });

  it('does not follow a link in place of the folder', async () => {
    await put('kategorien.csv', 'erfunden\n');
    const link = `${dir}-link`;
    // Unter Windows eine Junction (ohne besondere Rechte), sonst eine symbolische Verknüpfung.
    await symlink(dir, link, 'junction');
    try {
      expect(await readCustomerFolder(link)).toEqual({ kind: 'dir_missing' });
    } finally {
      await rm(link, { recursive: true, force: true });
    }
  });

  it('does not follow a link in place of a file', async (context) => {
    await put('woanders.csv', 'erfundener Inhalt außerhalb der fünf Namen\n');
    try {
      await symlink(join(dir, 'woanders.csv'), join(dir, 'gerichte.csv'), 'file');
    } catch (error) {
      // Windows erlaubt Datei-Verknüpfungen nur mit besonderem Recht; der Fall läuft dann auf Linux.
      if (error instanceof Error && 'code' in error && error.code === 'EPERM') {
        context.skip();
        return;
      }
      throw error;
    }
    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['gerichte.csv']).toEqual({ kind: 'unreadable' });
  });

  it('does not follow a link in place of opening hours', async (context) => {
    await put('woanders.csv', 'Tag;Von;Bis\r\nMontag;11:00;22:00\r\n');
    try {
      await symlink(join(dir, 'woanders.csv'), join(dir, 'oeffnungszeiten.csv'), 'file');
    } catch (error) {
      // Windows erlaubt Datei-Verknüpfungen nur mit besonderem Recht; der Fall läuft dann auf Linux.
      if (error instanceof Error && 'code' in error && error.code === 'EPERM') {
        context.skip();
        return;
      }
      throw error;
    }
    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(result.files['oeffnungszeiten.csv']).toEqual({ kind: 'unreadable' });
  });

  it('delivers nothing but the seven known names', async () => {
    await put('kategorien.csv', 'erfunden\n');
    await put('lieferzonen.csv', 'erfunden\n');
    await put('notizen.txt', 'erfunden\n');
    await put('gerichte-alt.csv', 'erfunden\n');
    await put('lieferzonen-alt.csv', 'erfunden\n');
    await put('feiertage.csv', 'erfunden\n');
    await mkdir(join(dir, 'unterordner'));
    await writeFile(join(dir, 'unterordner', 'gerichte.csv'), 'erfunden\n');
    await writeFile(join(dir, 'unterordner', 'oeffnungszeiten.csv'), 'erfunden\n');

    const result = await readCustomerFolder(dir);
    if (result.kind !== 'ok') throw new Error(`expected ok, got ${result.kind}`);
    expect(Object.keys(result.files).sort()).toEqual([...ALL_FILES].sort());
    expect(result.files['gerichte.csv']).toEqual({ kind: 'missing' });
    expect(result.files['oeffnungszeiten.csv']).toEqual({ kind: 'missing' });
    expect(result.files['lieferzonen.csv'].kind).toBe('ok');
  });
});
