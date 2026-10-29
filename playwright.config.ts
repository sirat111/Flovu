import { defineConfig, devices } from '@playwright/test';
import { e2ePortFrom } from './tools/e2e/e2e-port.js';

// ADR 0035 D8: Playwright gegen den echten Server ohne TLS auf 127.0.0.1 (Chromium
// behandelt Loopback als sicheren Kontext -> Secure-Cookie + Service Worker). Nur Chromium.
// `webServer` setzt die Testdaten neu und startet die Betriebsschale ueber `pnpm serve:e2e`.
// Port wählbar über FLUVO_E2E_PORT, damit der Lauf neben einem Vorführ-Server auf 4178 starten kann.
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
    command: 'pnpm serve:e2e',
    url: BASE_URL,
    // Nie einen laufenden Server mitbenutzen: der koennte mit TLS oder anderen Daten laufen.
    reuseExistingServer: false,
    timeout: 120_000,
    // Gewinnt gegen `.env` (`--env-file` ueberschreibt nichts Gesetztes): Klartext nur auf Loopback.
    env: {
      FLUVO_HOST: '127.0.0.1',
      FLUVO_PORT: String(PORT),
      FLUVO_TLS_CERT_FILE: '',
      FLUVO_TLS_KEY_FILE: '',
      FLUVO_LOG_LEVEL: 'warn',
    },
  },
});
