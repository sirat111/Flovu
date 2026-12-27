import { existsSync, readdirSync, statSync } from 'node:fs';
import { readFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import node from '@astrojs/node';
import { defineConfig } from 'astro/config';
import { checkAuftritteFolder } from './src/lib/auftritte-folder.js';
import { parseBuildSettings } from './src/lib/settings.js';

// Die Website rendert jede Seite auf dem Server (ADR 0078): Die Karte kommt bei jedem Aufruf frisch aus flovu, es gibt
// keine Inseln und kein Skript im Browser. Die Auftritte werden aus dem eingestellten Ordner mitgebaut
// (`FLOVU_SITE_AUFTRITTE_DIR`, ohne Angabe die öffentlichen Beispiele).

// Zweite Sicherung für direkte Aufrufe ohne den Starter (`scripts/astro.mjs`): Astro meldet die Sitzung erst nach dem
// Laden dieser Datei und liest die Abschaltung erst dann. Den Hinweis und die Kennung legt es schon davor an; das
// verhindert nur der Starter.
process.env['ASTRO_TELEMETRY_DISABLED'] = '1';

const appRoot = fileURLToPath(new URL('.', import.meta.url));
const runtimeModule = fileURLToPath(new URL('./src/server/runtime.ts', import.meta.url));
// Der Einstieg des Node-Adapters im Bau, gleich ob über den pnpm-Speicher oder direkt aufgelöst.
const NODE_ADAPTER_ENTRY = /[\\/]@astrojs[\\/]node[\\/]dist[\\/]server\.js$/;

function isDirectory(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    // Gibt es den Pfad nicht, ist er kein Ordner; die Einstellung wird dann abgewiesen.
    return false;
  }
}

const build = parseBuildSettings(process.env, { appRoot, isDirectory, resolvePath: resolve });
if (!build.ok) {
  throw new Error(`Website: Einstellungen ungültig: ${build.fields.join(', ')}`);
}
const auftritteDir = build.auftritteDir;

// Ein fehlerhafter Auftritt hält den Bau an, nicht erst den Server beim ersten Aufruf.
const auftritteCheck = await checkAuftritteFolder({
  listFolders: () =>
    readdirSync(auftritteDir, { withFileTypes: true })
      .filter((entry) => entry.isDirectory())
      .map((entry) => entry.name),
  hasFile: (key, name) => existsSync(join(auftritteDir, key, name)),
  readText: (key, name) => readFile(join(auftritteDir, key, name), 'utf8'),
  loadManifest: async (key) => {
    const module: unknown = await import(
      pathToFileURL(join(auftritteDir, key, 'auftritt.ts')).href
    );
    return typeof module === 'object' && module !== null && 'auftritt' in module
      ? module.auftritt
      : undefined;
  },
});
if (!auftritteCheck.ok) throw new Error(`Website: ${auftritteCheck.message}`);

export default defineConfig({
  output: 'server',
  adapter: node({ mode: 'standalone' }),
  // Keine Sitzungen: Die Website setzt nie ein Cookie.
  session: false,
  // Kein Stil im Dokument selbst: Die CSP erlaubt nur Stil-Dateien der Website.
  build: { inlineStylesheets: 'never' },
  devToolbar: { enabled: false },
  vite: {
    resolve: {
      alias: {
        '@auftritte': auftritteDir,
        '@bausteine': fileURLToPath(new URL('./src/bausteine', import.meta.url)),
      },
    },
    plugins: [
      {
        // Astro lädt Seiten und Middleware erst beim ersten Aufruf. Damit ungültige Einstellungen schon den Start
        // abbrechen, lädt der Einstieg des Servers die Laufzeit-Einstellungen vor allem anderen.
        name: 'flovu-site-settings-at-start',
        transform(code: string, id: string) {
          if (!NODE_ADAPTER_ENTRY.test(id)) return null;
          return { code: `import ${JSON.stringify(runtimeModule)};\n${code}`, map: null };
        },
      },
    ],
  },
});
