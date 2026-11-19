import { defineConfig, devices } from '@playwright/test';
import { e2ePortFrom } from './tools/e2e/e2e-port.js';
import { assertNoLegacyEnv } from './tools/legacy-env/legacy-env.mjs';
// Quelle der Wahrheit für das Merkmal; das Werkzeug (throwaway-db.mjs) hält eine abgeglichene Kopie.
import {
  ENV_SOURCE_FLAG,
  ENV_SOURCE_FLAG_VALUE,
} from './packages/db/test/helpers/test-env-source.js';

// Alte Einstellungsnamen (FLUVO_…) brechen den Start ab, statt still übergangen zu werden (ADR 0063).
assertNoLegacyEnv(process.env);

// In einem Arbeitsordner ohne `.env` kommt die ganze Umgebung aus `pnpm check:throwaway`
// (`pnpm test:e2e:throwaway`); dann startet Playwright Testdaten und Server ohne `--env-file`.
// Ohne das Merkmal bleibt alles wie bisher: Start gegen die gemeinsame Datenbank mit `.env`.
const fromEnvironment = process.env[ENV_SOURCE_FLAG] === ENV_SOURCE_FLAG_VALUE;
const serveCommand = fromEnvironment ? 'pnpm serve:e2e:env' : 'pnpm serve:e2e';

// ADR 0035 D8: Playwright gegen den echten Server ohne TLS auf 127.0.0.1 (Chromium
// behandelt Loopback als sicheren Kontext -> Secure-Cookie + Service Worker). Nur Chromium.
// `webServer` setzt die Testdaten neu und startet die Betriebsschale ueber `pnpm serve:e2e`.
// Port wählbar über FLOVU_E2E_PORT, damit der Lauf neben einem Vorführ-Server auf 4178 starten kann.
const PORT = e2ePortFrom(process.env);
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './e2e',
  // Nicht von Vitest, aber auch nicht versehentlich App-Unit-Tests aufsammeln.
  testMatch: /.*\.spec\.ts$/,
  fullyParallel: false,
  // Ein Server, eine geteilte Test-DB: die Spezifikationen setzen die DB im `beforeAll` neu auf
  // (`pnpm seed`). Zwei Dateien parallel wuerden dieselbe DB gleichzeitig zuruecksetzen (Rennen beim
  // Neuaufbau des Schemas). Darum genau ein Worker — die Dateien laufen nacheinander.
  workers: 1,
  forbidOnly: !!process.env.CI,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: {
    command: serveCommand,
    url: BASE_URL,
    // Nie einen laufenden Server mitbenutzen: der koennte mit TLS oder anderen Daten laufen.
    reuseExistingServer: false,
    timeout: 120_000,
    // Gewinnt gegen `.env` (`--env-file` ueberschreibt nichts Gesetztes): Klartext nur auf Loopback.
    env: {
      FLOVU_HOST: '127.0.0.1',
      FLOVU_PORT: String(PORT),
      FLOVU_TLS_CERT_FILE: '',
      FLOVU_TLS_KEY_FILE: '',
      FLOVU_LOG_LEVEL: 'warn',
    },
  },
});
