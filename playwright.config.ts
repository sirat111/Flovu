import { randomBytes } from 'node:crypto';
import { defineConfig, devices } from '@playwright/test';
import { e2eBrowserFrom, WEBKIT_SPECS } from './tools/e2e/e2e-browser.mjs';
import { e2ePortFrom } from './tools/e2e/e2e-port.js';
import { OPERATOR_E2E_HOST } from './tools/e2e/operator-env.mjs';
import { sitePortFrom } from './tools/e2e/site-env.mjs';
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
// Dieselben Schritte wie `pnpm serve:e2e` bzw. `serve:e2e:env`, aber der Server startet direkt aus der
// Shell von Playwright, nicht als pnpm-Skript: pnpm startet jedes Skript in einer eigenen
// Prozessgruppe. Unter Linux beendet Playwright am Ende nur seine Gruppe; ein Server hinter pnpm liefe
// weiter, und Playwright wartete ohne Ende auf ihn. Testdaten und Build dürfen über pnpm laufen, sie
// sind vor dem Serverstart fertig.
const serverEnvFile = fromEnvironment ? '' : ' --env-file=.env';

// Der Betreiber-Bereich ist in jedem Lauf eingeschaltet: Die Restaurant-App muss neben ihm unverändert arbeiten
// (ADR 0071 Punkt 1). Sein Rechnername ist immer `operator.localhost`; Chromium löst `*.localhost` auf den eigenen
// Rechner auf. In der Wegwerf-Variante kommen Rolle und Passwort aus dem Werkzeug, den Schlüssel des zweiten Faktors
// erzeugt dieser Lauf frisch — über `process.env`, damit die Worker ihn erben: Die Testfälle legen Konten an, deren
// Geheimnis mit genau diesem Schlüssel versiegelt sein muss. Mit Umgebungsdatei kommen Rolle, Passwort und Schlüssel
// aus der Datei; fehlt dort etwas, bricht der erste Schritt mit einer Meldung ab, bevor Testdaten und Builds laufen.
process.env.FLOVU_OPERATOR_HOST = OPERATOR_E2E_HOST;
if (fromEnvironment && (process.env.FLOVU_OPERATOR_TOTP_KEY ?? '') === '') {
  process.env.FLOVU_OPERATOR_TOTP_KEY = randomBytes(32).toString('base64url');
}
const serveCommand = [
  ...(fromEnvironment ? [] : ['node --env-file=.env tools/e2e/operator-env-cli.mjs']),
  'pnpm seed',
  'pnpm --filter @fluvo/web-staff build',
  'pnpm --filter @fluvo/web-operator build',
  `node${serverEnvFile} --import ./apps/api/demo/enable-ts.mjs apps/api/src/server.ts`,
].join(' && ');

// ADR 0035 D8: Playwright gegen den echten Server ohne TLS auf 127.0.0.1 (Chromium
// behandelt Loopback als sicheren Kontext -> Secure-Cookie + Service Worker). Alle Faelle laufen nur
// in Chromium; WebKit nur auf Wunsch und nur mit einer Auswahl (tools/e2e/e2e-browser.mjs). WebKit nimmt die
// Secure-Cookies nur über https an; dafür steht dort ein TLS-Vorsatz vor demselben Server (tools/e2e/tls-front.mjs).
// `webServer` setzt die Testdaten neu und startet die Betriebsschale (siehe serveCommand).
// Port wählbar über FLOVU_E2E_PORT, damit der Lauf neben einem Vorführ-Server auf 4178 starten kann.
const PORT = e2ePortFrom(process.env);
const BASE_URL = `http://127.0.0.1:${PORT}`;
const OPERATOR_BASE_URL = `http://${OPERATOR_E2E_HOST}:${PORT}`;
const TLS_PORT = PORT + 1;
const TLS_BASE_URL = `https://127.0.0.1:${TLS_PORT}`;
const inWebkit = e2eBrowserFrom(process.env) === 'webkit';
// Nur der Dateiname zählt: Playwright vergleicht den ganzen Pfad, und ein Ordner darüber kann selbst „betreiber-“ heißen.
const OPERATOR_SPECS = /[\\/]betreiber-[^\\/]*\.spec\.ts$/;
const WEBSITE_SPECS = /[\\/]website-[^\\/]*\.spec\.ts$/;

// Die Restaurant-Website ist ein eigener Server (ADR 0078): Er rendert jede Seite selbst und holt die Karte über den
// öffentlichen Leseweg der API dieses Laufs. Er hängt am Projekt `website`, nicht an der Liste `webServer` unten: So
// bleibt der Start für Restaurant-App und Betreiber-Bereich, wie er ist, und ein Lauf mit `--project` ohne die Website
// baut und startet sie nicht. Playwright startet ihn nach dem Server der Restaurant-App; die API braucht er ohnehin
// erst beim ersten Abruf einer Startseite.
const SITE_PORT = sitePortFrom(process.env);
// Eigener Ordner unter `dist/`: Astro leert den Ausgabe-Ordner vor dem Bau. Im üblichen `dist/` träfe das eine Website,
// die gerade daraus vorgeführt wird, und die Bau-Ordner eines gleichzeitig laufenden Tests der Website.
const SITE_OUT_DIR = 'dist/e2e';
const siteServer = {
  // Bau über pnpm, Start direkt mit node: derselbe Grund wie bei `serveCommand` (Prozessgruppen unter Linux).
  command: [
    `pnpm --filter @fluvo/site build --outDir ${SITE_OUT_DIR}`,
    `node apps/site/${SITE_OUT_DIR}/server/entry.mjs`,
  ].join(' && '),
  // Bereit ist der Server, sobald er die gemeinsamen Stile liefert: Sie hängen an keinem Auftritt und an keiner Karte.
  // Die Startseite taugt dafür nicht: Unter 127.0.0.1 gibt es keinen Auftritt, sie antwortet dort mit 404, und das
  // wertet Playwright nie als bereit. Den Namen eines Auftritts (`*.localhost`) löst Node, anders als Chromium, nicht
  // auf jedem Rechner auf.
  url: `http://127.0.0.1:${SITE_PORT}/bausteine.css`,
  reuseExistingServer: false,
  timeout: 120_000,
  env: {
    HOST: '127.0.0.1',
    PORT: String(SITE_PORT),
    FLOVU_SITE_API_URL: BASE_URL,
    // Die Specs prüfen die öffentlichen Beispiel-Auftritte. Leer zählt wie nicht gesetzt und gewinnt gegen einen
    // Ordner echter Auftritte aus der Umgebung des Rechners.
    FLOVU_SITE_AUFTRITTE_DIR: '',
  },
};

const CHROMIUM_PROJECTS = [
  {
    name: 'chromium',
    testIgnore: [OPERATOR_SPECS, WEBSITE_SPECS],
    use: { ...devices['Desktop Chrome'] },
  },
  {
    // Derselbe Server unter dem Betreiber-Namen.
    name: 'betreiber',
    testMatch: OPERATOR_SPECS,
    use: { ...devices['Desktop Chrome'], baseURL: OPERATOR_BASE_URL },
  },
  {
    // Die Specs bauen ihre Adressen selbst (`siteUrl`): Der Rechnername wählt den Auftritt.
    name: 'website',
    testMatch: WEBSITE_SPECS,
    use: { ...devices['Desktop Chrome'] },
    webServer: siteServer,
  },
];
const WEBKIT_PROJECTS = [
  {
    name: 'webkit',
    testMatch: WEBKIT_SPECS.map((file) => `**/${file}`),
    use: {
      ...devices['Desktop Safari'],
      baseURL: TLS_BASE_URL,
      // Das Zertifikat entsteht je Lauf und ist nirgends hinterlegt.
      ignoreHTTPSErrors: true,
      // Steuert ein Service Worker die Seite, gehen ihre Abrufe in WebKit an `page.route` vorbei: Ob eine vorgetäuschte
      // Antwort ankäme, hinge davon ab, wie schnell er bereit ist. `shell.spec.ts` und `uebersicht.spec.ts` täuschen
      // nichts vor und schalten ihn wieder ein.
      serviceWorkers: 'block' as const,
    },
  },
];

const appServer = {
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
    // Hunderte Fälle nacheinander über ein Gerät und eine Adresse schöpften die Anfragebremsen eines Tablets
    // in Sekunden aus; ob ein Fall dann 429 bekäme, hinge davon ab, wie schnell die Fälle davor liefen. Das Profil
    // hebt nur die Grenzen an und gilt nur für Klartext auf Loopback (apps/api/src/server-env.ts).
    FLOVU_THROTTLE_PROFILE: 'e2e',
    FLOVU_OPERATOR_HOST: OPERATOR_E2E_HOST,
    // Der Zugriff aus dem Betreiber-Bereich auf den Betrieb eines Restaurants (ADR 0075); ohne Eintrag ist er aus.
    FLOVU_OPERATOR_CUSTOMER_ACCESS: 'on',
    // Vertrag je Kunde (ADR 0069, Nachtrag 2026-12-22); ohne Eintrag ist er aus.
    FLOVU_OPERATOR_CONTRACT: 'on',
    ...(fromEnvironment
      ? { FLOVU_OPERATOR_TOTP_KEY: process.env.FLOVU_OPERATOR_TOTP_KEY ?? '' }
      : {}),
  },
};
const tlsFront = {
  command: `node tools/e2e/tls-front-cli.mjs ${TLS_PORT} ${PORT}`,
  url: TLS_BASE_URL,
  ignoreHTTPSErrors: true,
  reuseExistingServer: false,
  timeout: 30_000,
};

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
  // Netz in der CI: Ein voller Lauf dauert dort je nach Maschine 30 bis 45 Minuten. Hängt er, endet er nach 60 Minuten
  // rot, statt bis zur Grenze des Jobs Rechenzeit zu verbrauchen. Lokal ohne Grenze (0).
  globalTimeout: process.env.CI ? 60 * 60_000 : 0,
  retries: 0,
  reporter: 'list',
  use: {
    baseURL: BASE_URL,
    trace: 'on-first-retry',
    // Knöpfe blenden ihre Fläche 140 ms lang über, die Schrift springt sofort um. Wer direkt nach dem Wechsel auf Dunkel
    // misst, sähe helle Schrift auf heller Fläche. Mit „weniger Bewegung“ entfällt die Überblendung (bausteine.css).
    contextOptions: { reducedMotion: 'reduce' },
  },
  projects: inWebkit ? WEBKIT_PROJECTS : CHROMIUM_PROJECTS,
  webServer: inWebkit ? [appServer, tlsFront] : appServer,
});
