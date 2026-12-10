import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';
import { assertNoLegacyEnv } from '@fluvo/schemas/legacy-env';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// Die Betreiber-App ist bewusst keine PWA: kein Service Worker, kein Manifest, kein Cache. Sie braucht Internet,
// und eine zwischengespeicherte Hülle könnte eine beendete Sitzung überleben (ADR 0071).
//
// Das Design-System liegt nur einmal unter docs/ (ADR 0032); die App bindet es über diesen Alias ein.
const appRoot = fileURLToPath(new URL('.', import.meta.url));
const designSystemDir = fileURLToPath(
  new URL('../../docs/konzept/oberflaechen/design-system', import.meta.url),
);

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@fluvo-ds': designSystemDir,
    },
  },
  server: {
    fs: {
      allow: [appRoot, designSystemDir],
    },
  },
});
