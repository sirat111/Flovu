import { readdirSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve, sep } from 'node:path';

// Importe in `.astro`-Dateien. dependency-cruiser liest diese Dateien nicht, `pnpm depcruise` sähe einen verbotenen
// Import dort also nie. Diese Prüfung hält für sie dieselbe Grenze wie `app-allowed-deps`: eigene Dateien der Website,
// die gemeinsamen Bausteine, @fluvo/schemas, Astro selbst und npm-Pakete — nie ein anderes Paket des Arbeitsbereichs
// und nie Code außerhalb von apps/site.

const IMPORT_SOURCE =
  /\bimport\s+(?:type\s+)?(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]|\bexport\s+[^'"]*?\s+from\s+['"]([^'"]+)['"]|\bimport\s*\(\s*['"]([^'"]+)['"]\s*\)/g;

// Der Kopfteil zwischen den beiden `---`-Zeilen; dort stehen die Importe einer Astro-Datei.
function frontmatterOf(text: string): string {
  const match = /^\s*---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  return match?.[1] ?? '';
}

export function importsOf(text: string): string[] {
  return [...frontmatterOf(text).matchAll(IMPORT_SOURCE)].map((m) => m[1] ?? m[2] ?? m[3] ?? '');
}

function isAllowed(specifier: string, file: string, appRoot: string): boolean {
  if (specifier.startsWith('.')) {
    const target = resolve(dirname(file), specifier);
    const inside = relative(appRoot, target);
    return inside !== '' && !inside.startsWith('..') && !inside.startsWith(sep);
  }
  if (specifier.startsWith('@bausteine/')) return true;
  if (specifier === '@fluvo/schemas' || specifier.startsWith('@fluvo/schemas/')) return true;
  if (specifier.startsWith('@fluvo/')) return false;
  // Absolute Pfade und Laufwerksbuchstaben führen aus der App hinaus.
  if (specifier.startsWith('/') || /^[a-zA-Z]:/.test(specifier)) return false;
  return true;
}

export interface AstroImportViolation {
  readonly file: string;
  readonly specifier: string;
}

export function astroFilesIn(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'node_modules' || entry.name === 'dist' || entry.name === '.astro'
        ? []
        : astroFilesIn(full);
    }
    return entry.name.endsWith('.astro') ? [full] : [];
  });
}

// `appRoot` ist der Ordner, den die Datei nicht verlassen darf: apps/site, für eine Gegenprobe ihr eigener Ordner.
export function astroImportViolations(
  files: readonly string[],
  appRoot: string,
): AstroImportViolation[] {
  return files.flatMap((file) =>
    importsOf(readFileSync(file, 'utf8'))
      .filter((specifier) => !isAllowed(specifier, file, appRoot))
      .map((specifier) => ({ file, specifier })),
  );
}
