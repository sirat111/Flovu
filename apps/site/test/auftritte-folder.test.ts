import { describe, expect, it } from 'vitest';
import { checkAuftritteFolder, type AuftritteFolderDeps } from '../src/lib/auftritte-folder.js';

// Beim Bau wird der Ordner der Auftritte geprüft, bevor etwas gebaut wird: Jeder Auftritt hat seine drei Dateien,
// gültige Angaben und Markenwerte ohne Quellen von außen, und keine Adresse gehört zwei Auftritten. Sonst hält der Bau
// an. Ohne diese Prüfung fiele ein fehlerhafter Auftritt erst auf, wenn der Server ihn lädt. Ordner und Dateien sind
// hier ein erfundenes Abbild im Speicher.

const GOOD_CSS = ':root { --marke-grund: #fffaf0; }';

function folder(entries: Record<string, Record<string, unknown>>): AuftritteFolderDeps {
  return {
    listFolders: () => Object.keys(entries),
    hasFile: (key, name) => entries[key]?.[name] !== undefined,
    readText: async (key, name) => String(entries[key]?.[name] ?? ''),
    loadManifest: async (key) => entries[key]?.['auftritt.ts'],
  };
}

const presence = (
  hosts: string[],
  extra: Record<string, unknown> = {},
): Record<string, unknown> => ({
  'auftritt.ts': { brandName: 'Probeküche (erfunden)', hosts },
  'Startseite.astro': '---\n---',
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

  it.each(['auftritt.ts', 'Startseite.astro', 'marke.css'])(
    'refuses a presence without %s and names its folder',
    async (missing) => {
      const files = presence(['beispiel-a.localhost'], { [missing]: undefined });
      const result = await checkAuftritteFolder(folder({ 'beispiel-a': files }));
      expect(result).toEqual({ ok: false, message: expect.stringContaining('beispiel-a') });
    },
  );

  it('refuses an invalid manifest', async () => {
    const result = await checkAuftritteFolder(folder({ 'beispiel-a': presence(['127.0.0.1']) }));
    expect(result.ok).toBe(false);
  });

  it('refuses brand styles that load something from outside', async () => {
    const result = await checkAuftritteFolder(
      folder({
        'beispiel-a': presence(['beispiel-a.localhost'], {
          'marke.css': '@import "https://fonts.example.org/x.css";',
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
});
