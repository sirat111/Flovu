import { execFileSync } from 'node:child_process';
import { readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import { defineConfig, type Plugin } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { resolveAppVersion } from './src/pwa/app-version-source';
import { pwaOptions } from './src/pwa/pwa-config';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Das Design-System liegt bewusst nur einmal unter docs/ (Quelle der Wahrheit, ADR 0032). Die App
// bindet tokens.css/bausteine.css direkt von dort ein — ueber diesen Alias, nicht als Kopie.
const appRoot = fileURLToPath(new URL('.', import.meta.url));
const designSystemDir = fileURLToPath(
  new URL('../../docs/konzept/oberflaechen/design-system', import.meta.url),
);

// Kurzer Git-Stand als Fassung; ohne Git (gepackte Quellen) steht die App als `dev` da, der Bau läuft weiter.
function readGitSha(): string | null {
  try {
    return execFileSync('git', ['rev-parse', '--short', 'HEAD'], {
      cwd: appRoot,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    });
  } catch {
    return null;
  }
}

// Legt neben jede JS-, CSS- und HTML-Datei eine `.br`- und eine `.gz`-Fassung in höchster Stufe; der Server liefert sie
// aus, ohne im Lauf zu verdichten (ADR 0035, Nachtrag). Schriften und Bilder sind schon verdichtet. Zuletzt nach allen
// anderen Plugins: `sw.js` entsteht erst, wenn der Bau sonst fertig ist.
function precompress(): Plugin {
  let outDir = '';
  return {
    name: 'flovu-precompress',
    apply: 'build',
    enforce: 'post',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle: {
      order: 'post',
      sequential: true,
      handler(error) {
        if (error !== undefined) return;
        for (const entry of readdirSync(outDir, { recursive: true, encoding: 'utf8' })) {
          if (!/\.(?:js|css|html)$/.test(entry)) continue;
          const file = join(outDir, entry);
          const content = readFileSync(file);
          writeFileSync(`${file}.br`, brotliCompressSync(content));
          writeFileSync(`${file}.gz`, gzipSync(content, { level: 9 }));
        }
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), VitePWA(pwaOptions), precompress()],
  // Eine Stil-Datei für alles: Scheitert die eines nachgeladenen Teils, fragt der Lader von Vite sie nie wieder an, und
  // die Seite bliebe ohne Gestaltung.
  build: { cssCodeSplit: false },
  define: {
    __FLOVU_APP_VERSION__: JSON.stringify(
      resolveAppVersion(process.env.FLOVU_APP_VERSION, readGitSha),
    ),
  },
  resolve: {
    alias: {
      '@fluvo-ds': designSystemDir,
    },
  },
  server: {
    fs: {
      // Zusaetzlich zur App-Wurzel darf der Dev-Server nur den Design-System-Ordner lesen.
      allow: [appRoot, designSystemDir],
    },
  },
});
