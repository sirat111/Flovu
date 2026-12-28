// Der rohe Pool wird bewusst nicht exportiert: der einzige Weg zu Tabellen ist `withTenant`. Benannte
// Ausnahmen ohne Tenant-Kontext: die Auth-Resolver (Token → Tenant), `pingDatabase` (ohne Tabelle),
// der Rundblick des Verteilers (nur Tenant-Kennungen mit offener Outbox-Arbeit, ADR 0056), der Rundblick der
// Loeschfrist-Durchsicht (nur Tenant-Kennungen, ADR 0066), der Rundblick des Abgleich-Takts der Telefon-KI
// (`listTenantsWithDueVoiceSync`, nur Tenant-Kennungen mit fälligem Abgleich, ADR 0068), der Ausweis
// eines Druckers (`resolvePrinterByCredentials`, Geraete-ID und Token → Tenant) und die Startpruefung
// (`checkDatabaseReady`, liest nur das Migrations-Ledger). Eine Verbindung ausserhalb des Pools haelt nur
// `createTenantSignals` (ADR 0076): Sie lauscht auf Signale, liest keine Tabelle und gibt die Verbindung nicht heraus.

export { withTenant } from './with-tenant.js';
export {
  appendOrderEvent,
  type AppendOrderEventResult,
  canonicalOrderId,
  isLockConflict,
  isLockTimeout,
  pgError,
} from './append-order-event.js';
// Live-Meldung (ADR 0076): das Signal „im Restaurant hat sich etwas geaendert“ in der laufenden Transaktion und die eine
// lauschende Verbindung des Prozesses, die es streng je Restaurant verteilt.
export { notifyTenantChanged } from './tenant-changed.js';
export {
  createTenantSignals,
  type TenantSignalNotice,
  type TenantSignals,
  type TenantSignalsOptions,
  type TenantSignalSubscriber,
} from './tenant-signals.js';
// Tenant-agnostische Lookups (Token → Tenant), vor `withTenant`.
export {
  hashAuthToken,
  resolveDeviceByToken,
  type ResolvedDevice,
  findSessionByToken,
  type FoundSession,
  resolveSession,
  type ResolvedSession,
  resolveInvitationByToken,
  type ResolvedInvitation,
  resolvePrinterByCredentials,
  type ResolvedPrinter,
} from './auth-resolvers.js';
// Zuordnung eines Anrufs zum Restaurant ueber die Agent-ID des Anbieters, vor `withTenant` (Migration 0050).
export {
  readLiveVoiceAgents,
  resolveVoiceAgent,
  type LiveVoiceAgent,
  type LiveVoiceAgents,
  type ResolvedVoiceAgent,
} from './voice-agent-resolver.js';
// Zuordnung eines Auftritts zum Restaurant ueber den aufgerufenen Rechnernamen, vor `withTenant` (ADR 0078 Punkt 2).
export { resolveTenantByHost, type ResolvedSiteHost } from './site-host-resolver.js';
// Rundblick des Verteilers: welche Tenants offene Outbox-Zeilen haben, vor `withTenant`.
export { listTenantsWithPendingDispatch } from './dispatch-scan.js';
export { listTenantsWithDueVoiceDrift, listTenantsWithDueVoiceSync } from './voice-sync-scan.js';
export { listTenantsWithDueVoiceCallAudit } from './voice-call-audit-scan.js';
// Rundblick der Loeschfrist-Durchsicht: welche Restaurants es gibt, nur ihre Kennungen, vor `withTenant`. Daneben
// derselbe Rundblick unter neutralem Namen fuer andere Takte (Waechter des Drucks).
export { listTenantIds, listTenantsForRetention } from './retention-scan.js';
// Erreichbarkeitsprüfung ohne Mandantendaten (keine Tabelle), vor und neben `withTenant`.
export { pingDatabase } from './ping.js';
// Startprüfung: Datenbank erreichbar und alle Migrationen angewandt; liest nur das Ledger.
export { checkDatabaseReady, type DatabaseReadiness } from './migration-state.js';
export { assertDatabaseEnv, setDatabaseErrorLog, type PoolErrorLogEntry } from './pool.js';
// Unterscheidet einen Fehler der Datenbank von einem Fehler des eigenen Codes.
export { isDatabaseError } from './database-error.js';
export type { Tx } from './pool.js';
// Weitergereicht, damit der Kern Abfragen bauen kann, ohne `drizzle-orm` direkt zu importieren
// (Schichtung core → db, ADR 0020).
export { sql } from 'drizzle-orm';
export type { OrderEventInput } from '@fluvo/schemas';
