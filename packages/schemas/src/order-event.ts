import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';

// Ereignisart im unveraenderlichen Event-Log. Die Union waechst je Scheibe; sie ist der Grenzschutz
// gegen unbekannte Arten (String-Literal-Union aus dem Schema, kein enum).
// AP-017: `order.created`, `consent.recorded`.
// AP-018 (architect-Entscheidung 3): Karten-Aenderungen werden protokolliert — `menu_item.*` ohne
// Bestellbezug (`order_id`/`seq` null).
// AP-022: die vier End-/Storno-Ereignisse der Zustandsmaschine (K3, [FEST 4]). Jedes traegt `from`/`to`
// im Payload und einen `reason_code` (bei ended_unpaid/cancelled), nie Freitext.
// AP-023 (FA-11, K5, ADR 0022): `order.amended` (jede Aenderung = neue Fassung; Payload personenfrei:
// `from_revision`/`to_revision`/`from_total_cents`/`to_total_cents` — nie Adresse/Notiz) und
// `order.reprint_decision` (die protokollierte Nachdruck-Wahl; Payload `decision`/`from_total_cents`/
// `to_total_cents`). Die enge Payload-Form schreibt der jeweilige Kern-Befehl (amendOrder/
// recordReprintDecision) — `OrderEventInputSchema.payload` bleibt (wie fuer alle Ereignisarten) das
// generische, personenfreie JSON-Objekt.
// AP-024 (FA-16, ADR 0023 Punkt 5/7): der Tagesabschluss (`business_day.closed`, ohne Bestellbezug —
// `order_id`/`seq` null, Payload `{business_date, closing_id}`) und die Inhaber-Bestaetigung eines
// Mitarbeiter-Abschlusses (`counter.settlement_confirmed`, Payload personenfrei: settlement_id,
// shift_id, self_confirmed, closed_with_discrepancy, Betraege — NIE `comment`/`discrepancy_reason`).
// AP-026 (FA-19, ADR 0025 Punkt 4): die Anmeldung als Ereignis, ohne Bestellbezug (`order_id`/`seq`
// null) — `staff.signed_in` (Payload nur IDs: user_id, device_id, session_id, shift_id), `auth.failed`
// (je Fehlversuch: device_id, user_id) und `auth.locked` (5. Fehlversuch: device_id, user_id). NIE PIN,
// NIE Token, NIE Name (Regel 8, FA-19-T9).
// AP-027 (FA-20, ADR 0026 Teilentscheidung 5): Einladung und regulaere Geraete-/Personenverwaltung, alle
// ohne Bestellbezug (`order_id`/`seq` null), Payload personenfrei (nur IDs + Rolle — NIE E-Mail, NIE
// Token, NIE `display_name`, NIE PIN): `invitation.created`, `invitation.redeemed`, `staff.created`
// (user_id + role), `staff.pin_set` (user_id), `staff.deactivated` (user_id), `device.registered`
// (device_id + kind) und `device.revoked` (device_id).
export const OrderEventTypeSchema = z.enum([
  'order.created',
  'order.delivered',
  'order.handed_over',
  'order.ended_unpaid',
  'order.cancelled',
  'order.amended',
  'order.reprint_decision',
  'counter.settlement_confirmed',
  'business_day.closed',
  'staff.signed_in',
  'auth.failed',
  'auth.locked',
  'invitation.created',
  'invitation.redeemed',
  'staff.created',
  'staff.pin_set',
  'staff.deactivated',
  'device.registered',
  'device.revoked',
  'consent.recorded',
  'menu_item.created',
  'menu_item.archived',
  'menu_item.restored',
  'menu_item.price_changed',
  'menu_item.allergens_changed',
  'menu_item.tax_rate_changed',
  'menu_item.availability_changed',
]);
export type OrderEventType = z.infer<typeof OrderEventTypeSchema>;

// Eingabe fuer ein zu schreibendes Ereignis an der Systemgrenze. `order_id` optional (auch
// Ereignisse ohne Bestellbezug, z. B. consent.recorded). `payload` ohne Personendaten — nur IDs
// und betriebliche Werte (hier als beliebiges JSON-Objekt geprueft; feinere Form je Ereignis spaeter).
export const OrderEventInputSchema = z
  .object({
    type: OrderEventTypeSchema,
    order_id: z.uuid().optional(),
    actor: ActorSchema,
    payload: z.record(z.string(), z.unknown()).optional(),
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  // .strict(): unbekannte Felder werden abgelehnt (volle Validierung der gesamten Eingabe an der Grenze).
  .strict();

export type OrderEventInput = z.infer<typeof OrderEventInputSchema>;
