// Oeffentliche Oberflaeche von @fluvo/db: NUR der tenant-gebundene Zugang und der Event-Writer.
// Der rohe Pool / das drizzle-Handle (./pool.js) wird bewusst NICHT exportiert — der einzige Weg
// zur Datenbank ist `withTenant` (Skill fluvo-multi-tenant, [FEST 6]).
export const packageName = '@fluvo/db';

export { withTenant } from './with-tenant.js';
export { appendOrderEvent, type AppendOrderEventResult, pgError } from './append-order-event.js';
// AP-026 — tenant-agnostische Auth-Resolver (Token → Tenant, vor `withTenant`).
export {
  hashAuthToken,
  resolveDeviceByToken,
  type ResolvedDevice,
  findSessionByToken,
  type FoundSession,
  resolveSession,
  type ResolvedSession,
  // AP-027 — tenant-agnostischer Einladungs-Lookup (Token → Einladungszeile, vor `withTenant`).
  resolveInvitationByToken,
  type ResolvedInvitation,
} from './auth-resolvers.js';
export type { Tx } from './pool.js';
// Der sql-Tag von drizzle wird hier weitergereicht, damit orchestrierende Kern-Befehle (ADR 0020:
// core → db) Abfragen ueber den hereingereichten `tx` bauen koennen, ohne `drizzle-orm` direkt zu
// importieren (die Schichtung bleibt core → db → npm).
export { sql } from 'drizzle-orm';
// Eingabeform des Writers ist der aus packages/schemas abgeleitete Typ (eine Definition je Datenform).
export type { OrderEventInput } from '@fluvo/schemas';
