import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Fuenf getrennte Projekte:
//   unit         — schnelle Tests ohne Netz/DB (*.test.ts und die *.test.mjs der Werkzeuge, nicht *.db.test.ts)
//   db           — Tests gegen echtes PostgreSQL (*.db.test.ts)
//   db-operator  — dasselbe mit der Rolle `fluvo_operator`, eine Datei nach der anderen
//   web-staff    — Komponententests der Oberflaeche (*.test.tsx) in jsdom mit React-Plugin
//   web-operator — dasselbe fuer die Betreiber-App
// `pnpm test` laeuft unit, web-staff und web-operator (ohne DB), `pnpm test:db` db und db-operator.

// Mehr Zeit als die 5 Sekunden, die Vitest je Test vorgibt: unter Last (volle Prüfkette,
// Abdeckungsmessung über alle Projekte) kippten wechselnde Tests in diese Grenze, ohne dass etwas
// hing — in db und web-staff ebenso wie in unit, wo einzelne Tests ein Werkzeug über das Repo laufen
// lassen (dependency-cruiser, ESLint). Die höhere Grenze meldet einen echten Hänger weiterhin.
const LOAD_TOLERANT_TIMEOUTS = { testTimeout: 20_000, hookTimeout: 30_000 };

// Die Betreiber-Tests rechnen den Passwort-Hash mit den echten, absichtlich hohen Kosten (ADR 0071 Punkt 3,
// rund 128 MiB je Prüfung). Ein Test, der ein Konto anlegt und es mit fünf falschen Codes sperrt, rechnet ihn
// sechsmal und brauchte unter Last über 20 Sekunden, ohne zu hängen.
const OPERATOR_HASH_TIMEOUTS = { testTimeout: 90_000, hookTimeout: 90_000 };

// Drei Arbeiter in der CI: Der Runner hat wenige Kerne, und viele Tests warten auf PostgreSQL, Dateien oder
// Kindprozesse statt zu rechnen. Die Zahl steht hier je Projekt und nicht als `VITEST_MAX_WORKERS` im Workflow,
// weil Vitest diese Variable über jedes Projekt legt, auch über `fileParallelism: false` von `db-operator`;
// dessen Dateien liefen dann nebeneinander und stießen an das Verbindungslimit der Rolle. Lokal gilt die
// Vorgabe von Vitest.
const CI_WORKERS = process.env['CI'] === 'true' ? { maxWorkers: 3 } : {};

// DB-Tests, die sich als `fluvo_operator` anmelden (Projekt `db-operator` unten).
const OPERATOR_ROLE_DB_TESTS = [
  'packages/db/test/operator-*.db.test.ts',
  'packages/core/test/operator-auth/**/*.db.test.ts',
  'apps/api/test/operator/**/*.db.test.ts',
];

export default defineConfig({
  test: {
    // Ein vergessenes `.only` ließe den Rest der Datei still weg; auf GitHub ist es ohnehin ein Fehler.
    allowOnly: false,
    // Abdeckung über alle Projekte (`pnpm test:coverage`, braucht die laufende Datenbank).
    // Gemessen wird der Laufzeitcode von Backend und Tablet-App; nicht Teil von `pnpm check`.
    coverage: {
      provider: 'v8',
      include: [
        'packages/*/src/**',
        'packages/modules/*/src/**',
        'apps/api/src/**',
        'apps/web-staff/src/**',
      ],
      exclude: [
        '**/*.test.{ts,tsx}',
        '**/*.test-support.*',
        '**/*.d.ts',
        '**/__fixtures__/**',
        // Einstiegspunkte: starten Server, Probe-Meldung bzw. Oberfläche und laufen in keinem Test (die
        // Probe-Meldung nur als eigener Prozess, den die Messung nicht sieht).
        'apps/api/src/server.ts',
        'apps/api/src/watcher-probe.ts',
        'apps/web-staff/src/main.tsx',
        // Stillgelegte Routen (ADR 0033): nicht registriert, also von keinem Test erreichbar.
        'apps/api/src/routes/settlements.ts',
        'apps/api/src/routes/shifts.ts',
      ],
      reporter: ['text-summary', 'text'],
      // Knapp unter dem gemessenen Stand (2026-11-12: Zeilen 95,46 %, Zweige 88,74 %, Funktionen
      // 96,28 %, Anweisungen 93,46 %): die Schwelle soll ein Abrutschen melden, kein Ziel setzen.
      thresholds: { lines: 94, branches: 87, functions: 95, statements: 92 },
    },
    projects: [
      {
        test: {
          name: 'unit',
          // tools/osm-streets: die reine OSM-Umwandlung des Werkzeugs. tools/process-traces und die
          // Wächter-Hooks sind Node-Skripte ohne Build, ihre Tests deshalb .mjs — ebenso die
          // Kontrastprüfung des Design-Systems.
          include: [
            '{apps,packages}/**/*.test.ts',
            'tools/osm-streets/**/*.test.ts',
            // Erfassungsvorlage und Umwandler Excel → CSV, ohne Dateisystem.
            'tools/onboard-sheet/**/*.test.ts',
            'tools/voice-bench/**/*.test.ts',
            // Hilfen der Ende-zu-Ende-Konfiguration (Port-Auflösung), rein und ohne Netz.
            'tools/e2e/**/*.test.ts',
            // Startprobe des Test-Browsers vor dem Ende-zu-Ende-Lauf, am Ersatz ohne echten Browser.
            'tools/e2e/**/*.test.mjs',
            'tools/process-traces/**/*.test.mjs',
            'tools/doc-budget/**/*.test.mjs',
            // Nächste freie Nummer mit Reservierung (Wegwerf-Repos, ohne Netz) und Übersicht der Pakete.
            'tools/numbers/**/*.test.mjs',
            'tools/work-packages/**/*.test.mjs',
            // Umbauten der Datenbank nur hinzufügend: liest die Migrationen als Text, ohne Datenbank.
            'tools/migration-safety/**/*.test.mjs',
            'tools/architecture-doc/**/*.test.mjs',
            // Gegenprobe der Größenbremse: lässt ESLint mit der echten Konfiguration laufen.
            'tools/lint-limits/**/*.test.mjs',
            // Lösch-Schutz und Sicherung der Pilot-Datenbank; ohne Docker und ohne Netz.
            'tools/db-guard/**/*.test.mjs',
            'tools/pilot-db/**/*.test.mjs',
            // Prüfung eines gebauten Images: Dateiliste und Laufzeit-Einstellungen, ohne Docker.
            'tools/image-check/**/*.test.mjs',
            // Übersichtsseite: startet sie auf einem freien Port und fragt sie ab.
            'tools/cockpit/**/*.test.mjs',
            // Wegwerf-Datenbank je Arbeitsordner: Docker und Prüfkette am Ersatz, ohne Prozesse.
            'tools/throwaway-db/**/*.test.mjs',
            // Attrappe von Speicher und Wächter für die Vorführung der Sicherung.
            'tools/backup-demo/**/*.test.mjs',
            // Einstellungen des Türstehers und Bewertung seiner Antworten, ohne Docker.
            'tools/proxy-check/**/*.test.mjs',
            // Fassungen der fremden Images: eine Stelle je Image, und Dependabot liest sie.
            'tools/pin-check/**/*.test.mjs',
            // Vorab-Entscheidung und Torprüfung der Abläufe, dazu der Text der Abläufe und der Schutz-Regel.
            'tools/merge-gate/**/*.test.mjs',
            // Kurzprüfung vor dem Hochladen und die Reihenfolge der Prüfkette, in Wegwerf-Repos.
            'tools/quick-check/**/*.test.mjs',
            // Auswahl der Tests, die auf dem PC vor dem Hochladen laufen, ohne Prozesse.
            'tools/affected-tests/**/*.test.mjs',
            // Wackeltests aus den Protokollen der GitHub-Läufe, ohne Netz.
            'tools/flaky-tests/**/*.test.mjs',
            'tools/review-proof/**/*.test.mjs',
            // Aufstellung des Servers (Compose-Ausgabe, pg_hba, Host-Dateien), ohne Docker.
            'tools/server-check/**/*.test.mjs',
            // Deploy- und Rückroll-Befehl mit falschem docker, swapon und flock, ohne Docker.
            'tools/deploy-check/**/*.test.mjs',
            // Rückspiel-Weg der Sicherung: Plan, Auswertung und Aufräumen, ohne Docker.
            'tools/restore-check/**/*.test.mjs',
            // Startsperre gegen alte Einstellungsnamen und das Umbenennungs-Skript für Umgebungsdateien.
            'tools/legacy-env/**/*.test.mjs',
            'tools/env-rename/**/*.test.mjs',
            '.claude/hooks/test/**/*.test.mjs',
            'docs/konzept/oberflaechen/design-system/pruefung/**/*.test.mjs',
          ],
          // e2e/** sind Playwright-Specs (*.spec.ts) und gehören nicht in den Vitest-Lauf.
          exclude: [
            '**/*.db.test.ts',
            '**/node_modules/**',
            '**/dist/**',
            '**/__fixtures__/**',
            'e2e/**',
          ],
          ...LOAD_TOLERANT_TIMEOUTS,
          ...CI_WORKERS,
        },
      },
      {
        test: {
          name: 'db',
          include: ['{apps,packages}/**/*.db.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**', ...OPERATOR_ROLE_DB_TESTS],
          // Zugangsdaten kommen aus der lokalen Umgebungsdatei, nie aus dem Repo.
          setupFiles: ['packages/db/test/load-env.ts'],
          // Vor dem ersten DB-Test die DB frisch aufbauen und die Migrationen als fluvo_migrator
          // anwenden.
          globalSetup: ['packages/db/test/global-setup.db.ts'],
          ...LOAD_TOLERANT_TIMEOUTS,
          ...CI_WORKERS,
        },
      },
      {
        // Tests, die sich als `fluvo_operator` anmelden. Die Rolle hat `CONNECTION LIMIT 3` (Rollen-Skript,
        // ADR 0069 A), und eine Datei braucht davon bis zu drei: eine eigene Verbindung und den Pool von
        // `withOperator` mit zwei. Parallel neben anderen solchen Dateien wiese die Datenbank Anmeldungen mit
        // SQLSTATE 53300 ab. Deshalb laufen sie nacheinander, nach den übrigen DB-Tests (Vitest stellt Projekte
        // ohne Datei-Parallelität ans Ende). Läuft nur diese Gruppe, baut ihr globalSetup die DB auf; sonst
        // überspringt es den zweiten Aufbau im selben Lauf.
        test: {
          name: 'db-operator',
          include: OPERATOR_ROLE_DB_TESTS,
          exclude: ['**/node_modules/**', '**/dist/**'],
          fileParallelism: false,
          setupFiles: ['packages/db/test/load-env.ts'],
          globalSetup: ['packages/db/test/global-setup.db.ts'],
          ...OPERATOR_HASH_TIMEOUTS,
        },
      },
      {
        // Das React-Plugin uebersetzt JSX/TSX fuer die Komponententests.
        plugins: [react()],
        test: {
          name: 'web-staff',
          environment: 'jsdom',
          // Lädt den Code von jsdom einmal je Arbeiter statt je Datei (ein Drittel der Laufzeit); jede Datei bekommt
          // weiter eine eigene Attrappe mit eigenem Verlauf und Speicher (Gegenprobe `test/fresh-browser-state-*`).
          // Folge: Die gefälschte Uhr erfasst die Planung von jsdom nicht mehr, ein nicht abgewarteter
          // Verlaufsschritt kommt also wirklich an und wird vom Schutz in `test/setup.ts` gemeldet.
          pool: 'vmThreads',
          include: ['apps/web-staff/**/*.test.tsx'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/__fixtures__/**'],
          // Nach jedem Test den jsdom-Baum leeren (kein @testing-library/jest-dom, Sirat 2026-10-19).
          setupFiles: ['apps/web-staff/test/setup.ts'],
          ...LOAD_TOLERANT_TIMEOUTS,
          ...CI_WORKERS,
        },
      },
      {
        // Komponententests der Betreiber-App (ADR 0071), getrennt von der Tablet-App: eigenes Setup ohne
        // die Verlaufs-Helfer der Annahme.
        plugins: [react()],
        test: {
          name: 'web-operator',
          environment: 'jsdom',
          // Wie bei `web-staff`: jsdom einmal je Arbeiter laden, eine eigene Attrappe je Datei.
          pool: 'vmThreads',
          include: ['apps/web-operator/**/*.test.tsx'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/__fixtures__/**'],
          setupFiles: ['apps/web-operator/test/setup.ts'],
          ...LOAD_TOLERANT_TIMEOUTS,
          ...CI_WORKERS,
        },
      },
    ],
  },
});
