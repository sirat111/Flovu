import { existsSync, readdirSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import type { AuftritteFolderDeps } from './src/lib/auftritte-folder.js';

// Ein Ordner von Auftritten auf der Platte, für die Prüfung beim Bau (`astro.config.ts`). Dieselbe Lesart nehmen die
// Tests für die öffentlichen Beispiele und für Gegenproben in einem anderen Ordner, damit geprüft wird, was der Bau
// liest (ADR 0078 Punkt 3). Läuft nur beim Bau und liegt deshalb neben der Konfiguration, nicht unter `src/`: Dort
// sind Bordmittel von Node nicht erlaubt.

export function folderNames(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort();
}

export function diskFolder(dir: string): AuftritteFolderDeps {
  return {
    listFolders: () => folderNames(dir),
    listFiles: (key) => readdirSync(join(dir, key)),
    hasFile: (key, name) => existsSync(join(dir, key, name)),
    readText: (key, name) => readFile(join(dir, key, name), 'utf8'),
    loadManifest: async (key) => {
      const module: unknown = await import(pathToFileURL(join(dir, key, 'auftritt.ts')).href);
      return typeof module === 'object' && module !== null && 'auftritt' in module
        ? module.auftritt
        : undefined;
    },
  };
}
