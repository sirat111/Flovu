import { defineConfig } from 'drizzle-kit';

// Wo das Schema und die Migrationen liegen. Mehr braucht `pnpm db:generate` nicht: Es vergleicht das Schema mit
// dem letzten Abzug im Repo und spricht mit keiner Datenbank. Zugangsdaten verlangt erst drizzle.config.ts.
export const schemaFiles = {
  dialect: 'postgresql',
  schema: './src/schema',
  out: './migrations',
} as const;

export default defineConfig(schemaFiles);
