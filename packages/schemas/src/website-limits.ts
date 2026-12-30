import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import { PositiveCentsSchema } from './money.js';
import { UserRoleSchema } from './user-role.js';

// Grenzen fuer unbezahlte Bestellungen der Website, je Restaurant (ADR 0081 Punkt 6). Nur der Inhaber aendert sie. Die
// Datenbank prueft dieselben Bereiche (Migration 0081). Genau der Wert ist noch erlaubt:
//  - max_total_cents: hoechster zahlbarer Betrag einer Bestellung, mit Liefergebuehr,
//  - max_open_per_phone: so viele offene Bestellungen darf eine Rufnummer haben,
//  - max_waiting: so viele Bestellungen duerfen zugleich auf das Quittieren warten.

// Nur gegen Tippfehler: Wie eng ein Restaurant seine Grenzen zieht, entscheidet der Inhaber. Der Betrag endet dort, wo
// es ohnehin keine Bestellung mehr gibt.
export const MAX_WEBSITE_OPEN_PER_PHONE = 100;
export const MAX_WEBSITE_WAITING = 100;

export const WEBSITE_ORDER_LIMIT_FIELDS = [
  'max_total_cents',
  'max_open_per_phone',
  'max_waiting',
] as const;

const LimitsObjectSchema = z
  .object({
    max_total_cents: PositiveCentsSchema.max(MAX_ORDER_TOTAL_CENTS),
    max_open_per_phone: z.number().int().positive().max(MAX_WEBSITE_OPEN_PER_PHONE),
    max_waiting: z.number().int().positive().max(MAX_WEBSITE_WAITING),
  })
  .strict();

// Lese-Form (`GET /api/owner/website-limits`) und Body von `PUT /api/owner/website-limits`: alle Werte sind Pflicht,
// damit ein Formular nie still einen verliert.
export const WebsiteOrderLimitsSchema = LimitsObjectSchema.readonly();
export type WebsiteOrderLimits = z.infer<typeof WebsiteOrderLimitsSchema>;

// Startwerte, nicht gemessen; dieselben sind die Spalten-Vorgabe der Datenbank.
export const DEFAULT_WEBSITE_ORDER_LIMITS: WebsiteOrderLimits = {
  max_total_cents: 10_000,
  max_open_per_phone: 3,
  max_waiting: 10,
};

// Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body.
export const SetWebsiteOrderLimitsInputSchema = LimitsObjectSchema.extend({
  role: UserRoleSchema,
  actor: ActorSchema,
})
  .strict()
  .readonly();
export type SetWebsiteOrderLimitsInput = z.infer<typeof SetWebsiteOrderLimitsInputSchema>;

// Antwort von `PUT /api/owner/website-limits`: ob sich etwas geaendert hat. Abgelehnt antwortet die Route 400
// `invalid_input` (mit Feldpfaden) oder 403.
export const SetWebsiteOrderLimitsResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();

// Alter und neuer Wert, beim Lesen nicht auf den heutigen Bereich geprueft: Aendert er sich, bleiben alte Ereignisse
// lesbar.
const ValueChangeSchema = z
  .object({ from: z.number().int().positive(), to: z.number().int().positive() })
  .strict();

// Payload von `tenant.website_limits_changed`: je geaendertem Wert alt und neu, sonst nichts.
export const TenantWebsiteLimitsChangedPayloadSchema = z
  .object({
    max_total_cents: ValueChangeSchema.optional(),
    max_open_per_phone: ValueChangeSchema.optional(),
    max_waiting: ValueChangeSchema.optional(),
  })
  .strict()
  .refine((payload) => WEBSITE_ORDER_LIMIT_FIELDS.some((field) => payload[field] !== undefined), {
    message: 'no limit changed',
  });
export type TenantWebsiteLimitsChangedPayload = z.infer<
  typeof TenantWebsiteLimitsChangedPayloadSchema
>;
