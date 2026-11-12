// Wartungs-Eingang von `@fluvo/db` (Unterpfad `@fluvo/db/maintenance`): Pflege tenant-neutraler
// Nachschlagedaten und die Anlage eines Restaurants als Migrator-Rolle. Getrennt vom Laufzeit-Eingang,
// dessen einziger DB-Weg `withTenant` ist — Laufzeitcode importiert von hier nichts.
export {
  maintenanceConnectionConfig,
  openMaintenanceConnection,
  type MaintenanceConnection,
  type MaintenanceConnectionConfig,
} from './connection.js';
export { createTenant, type CreateTenantDeps, type CreateTenantResult } from './create-tenant.js';
export { isDatabaseRejection, MaintenanceSetupError, safeFailureSummary } from './errors.js';
export { importStreets, type ImportStreetsResult } from './import-streets.js';
export type { MaintenanceClient } from './transaction.js';
