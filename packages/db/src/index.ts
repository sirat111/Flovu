// Der rohe Pool wird bewusst nicht exportiert: der einzige Weg zur Datenbank ist `withTenant`.

export { withTenant } from './with-tenant.js';
export { appendOrderEvent, type AppendOrderEventResult, pgError } from './append-order-event.js';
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
export { assertDatabaseEnv } from './pool.js';
export type { Tx } from './pool.js';
// Weitergereicht, damit der Kern Abfragen bauen kann, ohne `drizzle-orm` direkt zu importieren
// (Schichtung core → db, ADR 0020).
export { sql } from 'drizzle-orm';
export type { OrderEventInput } from '@fluvo/schemas';
