import { z } from 'zod';
import { OrderIdSchema } from './order-id.js';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { UserRoleSchema } from './user-role.js';

// Quittieren setzt ein Merkmal am Kopf (`orders.acknowledged`), keinen Zustand (ADR 0010, ADR 0015).
// Rolle und Akteur setzt der Server, nie der Client-Body. Eine Zeitwahl gibt es bewusst noch nicht;
// `.strict()` lehnt sie deshalb als Fremdfeld ab.
export const AcknowledgeOrderInputSchema = z
  .object({
    order_id: OrderIdSchema,
    // Wird heute nicht gelesen; reserviert fuer die Rechtepruefung, sobald weitere Rollen existieren.
    role: UserRoleSchema,
    actor: ActorSchema,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type AcknowledgeOrderInput = z.infer<typeof AcknowledgeOrderInputSchema>;

// `changed:false`: war bereits quittiert, kein Ereignis (K3-T17).
// `acknowledged: z.literal(true)` schliesst „ok, aber nicht quittiert" aus; der Client uebernimmt
// das Feld unveraendert.
const AcknowledgeOrderOkSchema = z
  .object({ ok: z.literal(true), acknowledged: z.literal(true), changed: z.boolean() })
  .strict();
// Kein `forbidden`: Annahme und Inhaber duerfen beide quittieren.
// `idempotency_key_reused`: Der Schluessel gehoert schon zu einer anderen Bestellung oder einem anderen Befehl.
export const AcknowledgeOrderErrorSchema = z.enum([
  'not_found',
  'not_open',
  'idempotency_key_reused',
  'invalid_input',
]);
export type AcknowledgeOrderError = z.infer<typeof AcknowledgeOrderErrorSchema>;
// Eine gemeinsame Fehlerform, weil kein Fehler Zusatzfelder traegt; kommt einer dazu, auf Glieder je
// Fehler umstellen wie bei advance.
const AcknowledgeOrderErrSchema = z
  .object({ ok: z.literal(false), error: AcknowledgeOrderErrorSchema })
  .strict();
export const AcknowledgeOrderResultSchema = z.union([
  AcknowledgeOrderOkSchema,
  AcknowledgeOrderErrSchema,
]);
export type AcknowledgeOrderResult = z.infer<typeof AcknowledgeOrderResultSchema>;
