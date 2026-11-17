import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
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

export default defineConfig({
  plugins: [react(), VitePWA(pwaOptions)],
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
