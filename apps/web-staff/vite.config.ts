import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { VitePWA } from 'vite-plugin-pwa';
import { pwaOptions } from './src/pwa/pwa-config';

// Das Design-System liegt bewusst nur einmal unter docs/ (Quelle der Wahrheit, ADR 0032). Die App
// bindet tokens.css/bausteine.css direkt von dort ein — ueber diesen Alias, nicht als Kopie.
const appRoot = fileURLToPath(new URL('.', import.meta.url));
const designSystemDir = fileURLToPath(
  new URL('../../docs/konzept/oberflaechen/design-system', import.meta.url),
);

export default defineConfig({
  plugins: [react(), VitePWA(pwaOptions)],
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
