import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { checkAuftritteFolder, type AuftritteFolderDeps } from '../src/lib/auftritte-folder.js';
import { diskFolder } from './auftritte-disk.js';
import { GOOD_MANIFEST_SOURCE, markeCss, startseite } from './fixtures/auftritt.js';

// Beim Bau wird der Ordner der Auftritte geprüft, bevor etwas gebaut wird: Jeder Auftritt hat genau seine drei
// Dateien, gültige Angaben, Markenwerte ohne Quellen von außen und hält den Vertrag eines Auftritts (ADR 0077 Punkt 3);
// keine Adresse gehört zwei Auftritten. Sonst hält der Bau an. Ohne diese Prüfung fiele ein fehlerhafter Auftritt erst
// auf, wenn der Server ihn lädt, und ein Auftritt in einem anderen Ordner (ADR 0078 Punkt 3) liefe ungeprüft durch.
// Ordner und Dateien sind hier ein erfundenes Abbild im Speicher oder eine Gegenprobe unter __fixtures__.

const GOOD_CSS = markeCss();
const FILE_NAMES = ['auftritt.ts', 'Startseite.astro', 'marke.css'];

function folder(entries: Record<string, Record<string, unknown>>): AuftritteFolderDeps {
  return {
    listFolders: () => Object.keys(entries),
    listFiles: (key) =>
      Object.entries(entries[key] ?? {})
        .filter(([, value]) => value !== undefined)
        .map(([name]) => name),
    hasFile: (key, name) => entries[key]?.[name] !== undefined,
    readText: async (key, name) => {
      const value = entries[key]?.[name];
      // `auftritt.ts` steht hier als Angaben-Objekt; als Text gilt sein Quelltext.
      return name === 'auftritt.ts' ? GOOD_MANIFEST_SOURCE : String(value ?? '');
    },
    loadManifest: async (key) => entries[key]?.['auftritt.ts'],
  };
}

const presence = (
  hosts: string[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  'auftritt.ts': { brandName: 'Probeküche (erfunden)', hosts },
  'Startseite.astro': startseite(),
  'marke.css': GOOD_CSS,
  ...extra,
});

describe('checkAuftritteFolder', () => {
  it('accepts presences with all three files and names their folders', async () => {
    const result = await checkAuftritteFolder(
      folder({
        'beispiel-a': presence(['beispiel-a.localhost']),
        'beispiel-b': presence(['beispiel-b.localhost']),
      }),
    );
    expect(result).toEqual({ ok: true, keys: ['beispiel-a', 'beispiel-b'] });
  });

  it('refuses a folder without any presence', async () => {
    const result = await checkAuftritteFolder(folder({}));
    expect(result.ok).toBe(false);
  });

  it.each(FILE_NAMES)('refuses a presence without %s and names its folder', async (missing) => {
    const files = presence(['beispiel-a.localhost'], { [missing]: undefined });
    const result = await checkAuftritteFolder(folder({ 'beispiel-a': files }));
    expect(result).toEqual({ ok: false, message: expect.stringContaining('beispiel-a') });
  });

  it('refuses a presence with a file beyond the three', async () => {
    const files = presence(['beispiel-a.localhost'], { 'notizen.txt': 'erfunden' });
    const result = await checkAuftritteFolder(folder({ 'beispiel-a': files }));
    expect(result).toEqual({ ok: false, message: expect.stringContaining('beispiel-a') });
  });

  it('refuses an invalid manifest', async () => {
    const result = await checkAuftritteFolder(folder({ 'beispiel-a': presence(['127.0.0.1']) }));
    expect(result.ok).toBe(false);
  });

  it('refuses brand styles that load something from outside', async () => {
    const result = await checkAuftritteFolder(
      folder({
        'beispiel-a': presence(['beispiel-a.localhost'], {
          'marke.css': `@import "https://fonts.example.org/x.css";\n${GOOD_CSS}`,
        }),
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses two presences with the same host', async () => {
    const result = await checkAuftritteFolder(
      folder({
        'beispiel-a': presence(['beispiel.localhost']),
        'beispiel-b': presence(['beispiel.localhost']),
      }),
    );
    expect(result.ok).toBe(false);
  });

  it('refuses a presence that breaks the contract and names only its folder', async () => {
    const page = startseite({
      body: '<Seite title="Probe" marke={true}>\n  <h1>Probe</h1>\n</Seite>',
    });
    const result = await checkAuftritteFolder(
      folder({
        'beispiel-a': presence(['beispiel-a.localhost']),
        'beispiel-b': presence(['beispiel-b.localhost'], { 'Startseite.astro': page }),
      }),
    );
    expect(result).toEqual({ ok: false, message: expect.stringContaining('beispiel-b') });
    if (result.ok) return;
    expect(result.message).not.toContain('beispiel-a');
    expect(result.message).not.toContain('.localhost');
  });

  it('refuses brand colours with too little contrast', async () => {
    const weak = markeCss({
      '--marke-grund': '#ffffff',
      '--marke-flaeche': '#ffffff',
      '--marke-text': '#777777',
      '--marke-gedaempft': '#777777',
      '--marke-akzent': '#777777',
      '--marke-akzent-text': '#ffffff',
      '--marke-linie': '#777777',
      '--marke-fokus': '#777777',
    });
    const result = await checkAuftritteFolder(
      folder({ 'beispiel-a': presence(['beispiel-a.localhost'], { 'marke.css': weak }) }),
    );
    expect(result).toEqual({ ok: false, message: expect.stringContaining('beispiel-a') });
  });
});

describe('checkAuftritteFolder on a folder on disk', () => {
  // Gegenprobe in einem anderen Ordner als den Beispielen, so wie es später der Ordner der echten Auftritte ist.
  const dir = fileURLToPath(new URL('../__fixtures__/auftritte-gegenprobe/', import.meta.url));

  it('stops at the presence whose start page does not show the menu', async () => {
    const result = await checkAuftritteFolder(diskFolder(dir));
    expect(result).toEqual({ ok: false, message: expect.stringContaining('beispiel-ohne-karte') });
    if (result.ok) return;
    expect(result.message).not.toContain('beispiel-gut');
    expect(result.message).not.toContain('.localhost');
  });
});
