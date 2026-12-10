// Wartungs-Eingang von `@fluvo/db` (Unterpfad `@fluvo/db/maintenance`): Pflege tenant-neutraler
// Nachschlagedaten und die Anlage eines Restaurants als Migrator-Rolle. Getrennt vom Laufzeit-Eingang,
// dessen einziger DB-Weg `withTenant` ist — Laufzeitcode importiert von hier nichts.
export {
  maintenanceConnectionConfig,
  migrationConnectionConfig,
  openMaintenanceConnection,
  type MaintenanceConnection,
  type MaintenanceConnectionConfig,
  type MigrationConnectionConfig,
} from './connection.js';
// Umbau-Laeufer: Migrationen auf dem Server, ohne drizzle-kit.
export {
  DEFAULT_REQUIRED_ROLES,
  migrateDatabase,
  OPERATOR_TABLE_GRANTS,
  POSTGIS_READ_ONLY_RELATIONS,
  ROLE_ATTRIBUTE_PROBLEMS,
  ROLE_GRANT_PROBLEMS,
  ROLE_PROBLEMS,
  type MigrateDatabaseOptions,
  type MigrateDatabaseResult,
  type OperatorTableGrant,
  type RoleAttributeProblem,
  type RoleGrantProblem,
  type RoleProblem,
} from './migrate.js';
export { createTenant, type CreateTenantDeps, type CreateTenantResult } from './create-tenant.js';
// Den Anzeigenamen im Verzeichnis des Betreiber-Bereichs leeren; Kennung und Anlagedatum bleiben.
export {
  clearTenantDirectoryName,
  type ClearTenantDirectoryNameResult,
} from './clear-tenant-directory-name.js';
// Vor dem Anlegen: Tenant-IDs der Restaurants mit gleichem Namen und gleicher Zeitzone, über alle Restaurants.
export { findSameTenants } from './find-same-tenants.js';
export {
  isDatabaseRejection,
  MaintenanceSetupError,
  MissingRowCountError,
  safeFailureSummary,
} from './errors.js';
export { importStreetRows, importStreets, type ImportStreetsResult } from './import-streets.js';
export type { MaintenanceClient } from './transaction.js';
