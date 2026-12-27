import { createAuftrittRegistry } from './auftritt.js';
import { AUFTRITT_FILES, checkAuftrittSource } from './auftritt-contract.js';

// Prüft beim Bau den Ordner der Auftritte, bevor etwas gebaut wird (ADR 0078 Punkt 3): Jeder Unterordner ist ein
// Auftritt mit genau diesen drei Dateien, gültigen Angaben und Markenwerten ohne Quellen von außen, der den Vertrag
// eines Auftritts hält (ADR 0077 Punkt 3); keine Adresse gehört zwei Auftritten. Der Server liest die Auftritte erst
// beim ersten Aufruf ein; ohne diese Prüfung fiele ein Fehler erst dort auf. Die Meldung nennt nur den Ordner, nie
// Adressen.

export interface AuftritteFolderDeps {
  readonly listFolders: () => readonly string[];
  // Alles, was im Ordner eines Auftritts liegt, auch Unterordner.
  readonly listFiles: (key: string) => readonly string[];
  readonly hasFile: (key: string, name: string) => boolean;
  readonly readText: (key: string, name: string) => Promise<string>;
  // Der Export `auftritt` aus `auftritt.ts`.
  readonly loadManifest: (key: string) => Promise<unknown>;
}

export type AuftritteFolderResult =
  | { readonly ok: true; readonly keys: readonly string[] }
  | { readonly ok: false; readonly message: string };

export async function checkAuftritteFolder(
  deps: AuftritteFolderDeps,
): Promise<AuftritteFolderResult> {
  const keys = [...deps.listFolders()].sort();
  if (keys.length === 0) return { ok: false, message: 'Auftritte: kein Auftritt im Ordner' };
  for (const key of keys) {
    // Vor dem Lesen: Eine fehlende Datei ließe sich nicht lesen.
    const missing = AUFTRITT_FILES.filter((name) => !deps.hasFile(key, name));
    if (missing.length > 0) {
      return { ok: false, message: `Auftritt ${key}: es fehlt ${missing.join(', ')}` };
    }
  }
  const sources = await Promise.all(
    keys.map(async (key) => ({
      key,
      files: deps.listFiles(key),
      manifest: await deps.loadManifest(key),
      manifestSource: await deps.readText(key, 'auftritt.ts'),
      startseite: await deps.readText(key, 'Startseite.astro'),
      markeCss: await deps.readText(key, 'marke.css'),
    })),
  );
  try {
    createAuftrittRegistry(sources.map((source) => ({ ...source, startseite: null })));
  } catch (error) {
    // Die Meldungen der Auftritte nennen nur den Ordner; anderes Unerwartete wird nicht verschluckt.
    if (error instanceof Error && error.message.startsWith('Auftritt')) {
      return { ok: false, message: error.message };
    }
    throw error;
  }
  for (const source of sources) {
    const violations = checkAuftrittSource(source);
    if (violations.length > 0) {
      return { ok: false, message: violations.map((violation) => violation.message).join('; ') };
    }
  }
  return { ok: true, keys };
}
