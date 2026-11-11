// Der rohe Pool wird bewusst nicht exportiert: der einzige Weg zu Tabellen ist `withTenant`. Benannte
// Ausnahmen ohne Tenant-Kontext: die Auth-Resolver (Token → Tenant) und `pingDatabase` (ohne Tabelle).

export { withTenant } from './with-tenant.js';
export {
  appendOrderEvent,
  type AppendOrderEventResult,
  canonicalOrderId,
  pgError,
} from './append-order-event.js';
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
} from './auth-resolvers.js';
// Erreichbarkeitsprüfung ohne Mandantendaten (keine Tabelle), vor und neben `withTenant`.
export { pingDatabase } from './ping.js';
export { assertDatabaseEnv, setDatabaseErrorLog, type PoolErrorLogEntry } from './pool.js';
export type { Tx } from './pool.js';
// Weitergereicht, damit der Kern Abfragen bauen kann, ohne `drizzle-orm` direkt zu importieren
// (Schichtung core → db, ADR 0020).
export { sql } from 'drizzle-orm';
export type { OrderEventInput } from '@fluvo/schemas';
