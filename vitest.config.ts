import { defineConfig } from 'vitest/config';

// Zwei getrennte Projekte:
//   unit — schnelle Tests ohne Netz/DB (*.test.ts, aber nicht *.db.test.ts)
//   db   — Tests gegen echtes PostgreSQL (*.db.test.ts), nur ueber `pnpm test:db`
// `pnpm test` laeuft nur das unit-Projekt und schliesst DB-Tests aus.
export default defineConfig({
  test: {
    projects: [
      {
        test: {
          name: 'unit',
          // tools/osm-streets: die reine OSM-Umwandlung des Werkzeugs. tools/process-traces und die
          // Wächter-Hooks sind Node-Skripte ohne Build, ihre Tests deshalb .mjs.
          include: [
            '{apps,packages}/**/*.test.ts',
            'tools/osm-streets/**/*.test.ts',
            'tools/process-traces/**/*.test.mjs',
            '.claude/hooks/test/**/*.test.mjs',
          ],
          exclude: ['**/*.db.test.ts', '**/node_modules/**', '**/dist/**', '**/__fixtures__/**'],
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
    ],
  },
});
