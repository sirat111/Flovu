import { defineConfig } from 'vitest/config';
import react from '@vitejs/plugin-react';

// Drei getrennte Projekte:
//   unit      — schnelle Tests ohne Netz/DB (*.test.ts, aber nicht *.db.test.ts)
//   db        — Tests gegen echtes PostgreSQL (*.db.test.ts), nur ueber `pnpm test:db`
//   web-staff — Komponententests der Oberflaeche (*.test.tsx) in jsdom mit React-Plugin
// `pnpm test` laeuft unit und web-staff (beide ohne DB), `pnpm test:db` nur db.
export default defineConfig({
  test: {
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
            // Hilfen der Ende-zu-Ende-Konfiguration (Port-Auflösung), rein und ohne Netz.
            'tools/e2e/**/*.test.ts',
            'tools/process-traces/**/*.test.mjs',
            'tools/doc-budget/**/*.test.mjs',
            // Lösch-Schutz und Sicherung der Pilot-Datenbank; ohne Docker und ohne Netz.
            'tools/db-guard/**/*.test.mjs',
            'tools/pilot-db/**/*.test.mjs',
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
        },
      },
      {
        test: {
          name: 'db',
          include: ['{apps,packages}/**/*.db.test.ts'],
          exclude: ['**/node_modules/**', '**/dist/**'],
          // Zugangsdaten kommen aus der lokalen Umgebungsdatei, nie aus dem Repo.
          setupFiles: ['packages/db/test/load-env.ts'],
          // Vor dem ersten DB-Test die DB frisch aufbauen und die Migrationen als fluvo_migrator
          // anwenden.
          globalSetup: ['packages/db/test/global-setup.db.ts'],
        },
      },
      {
        // Das React-Plugin uebersetzt JSX/TSX fuer die Komponententests.
        plugins: [react()],
        test: {
          name: 'web-staff',
          environment: 'jsdom',
          include: ['apps/web-staff/**/*.test.tsx'],
          exclude: ['**/node_modules/**', '**/dist/**', '**/__fixtures__/**'],
          // Nach jedem Test den jsdom-Baum leeren (kein @testing-library/jest-dom, Sirat 2026-10-19).
          setupFiles: ['apps/web-staff/test/setup.ts'],
        },
      },
    ],
  },
});
