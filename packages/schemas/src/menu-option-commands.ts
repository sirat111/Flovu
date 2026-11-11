import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { MAX_MENU_ITEM_SIZES, uniqueVariantIds, VARIANT_IDS_MESSAGE } from './menu-commands.js';
import { NonNegativeCentsSchema } from './money.js';
import { UserRoleSchema } from './user-role.js';

// Extras eines Gerichts mit Aufpreis je Groesse (FA-12). Rolle und Akteur setzt die aufrufende Schicht aus der
// Sitzung, nie aus dem Body (siehe menu-commands.ts).

export const MAX_MENU_OPTION_NAME_LENGTH = 100;

// Getrimmt, damit Leerzeichen kein zweites gleichnamiges Extra ergeben: Der Unique-Index kennt nur Gross/klein. Ein
// Nullbyte kann PostgreSQL in `text` nicht speichern.
const OptionNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_MENU_OPTION_NAME_LENGTH)
  .refine((name) => !name.includes('\u0000'));

// Mehr als eine ganze Bestellung kostet kein Extra; die `integer`-Spalte haelt das sicher. 0 heisst: bewusst
// kostenlos in dieser Groesse.
export const MAX_MENU_OPTION_SURCHARGE_CENTS = MAX_ORDER_TOTAL_CENTS;

export const OptionSurchargeSchema = z
  .object({
    variant_id: z.uuid(),
    surcharge_cents: NonNegativeCentsSchema.max(MAX_MENU_OPTION_SURCHARGE_CENTS),
  })
  .strict();
export type OptionSurcharge = z.infer<typeof OptionSurchargeSchema>;

// Je Groesse hoechstens ein Aufpreis; mehr Groessen hat kein Gericht.
export const OptionSurchargesSchema = z
  .array(OptionSurchargeSchema)
  .min(1)
  .max(MAX_MENU_ITEM_SIZES)
  .refine(uniqueVariantIds, { message: VARIANT_IDS_MESSAGE });

// Felder der Anlage ohne Rolle und Akteur: Route-Body und Kern-Eingabe bauen auf denselben Regeln auf. Die Anlage
// nennt einen Aufpreis fuer jede Groesse des Gerichts; ob alle da sind, prueft der Kern gegen die Karte.
export const MenuOptionCreateFields = {
  name: OptionNameSchema,
  surcharges: OptionSurchargesSchema,
} as const;

export const CreateMenuOptionInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
    ...MenuOptionCreateFields,
    // Macht die Anlage wiederholbar wie bei `createMenuItem`; die Route verlangt ihn.
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateMenuOptionInput = z.infer<typeof CreateMenuOptionInputSchema>;

// Nur die genannten Groessen aendern sich; fehlt fuer eine Groesse der Aufpreis noch, wird er gesetzt.
export const ChangeMenuOptionPricesInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    option_id: z.uuid(),
    surcharges: OptionSurchargesSchema,
  })
  .strict();
export type ChangeMenuOptionPricesInput = z.infer<typeof ChangeMenuOptionPricesInputSchema>;

// Entfernen und wiederherstellen.
export const MenuOptionActionInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    option_id: z.uuid(),
  })
  .strict();
export type MenuOptionActionInput = z.infer<typeof MenuOptionActionInputSchema>;

// Antwort auf das Anlegen: Die Oberflaeche braucht die neue ID, um das Extra danach zu finden.
export const CreateMenuOptionResponseSchema = z
  .object({ ok: z.literal(true), optionId: z.uuid() })
  .strict();
export type CreateMenuOptionResponse = z.infer<typeof CreateMenuOptionResponseSchema>;

// Antwort auf Preise, Entfernen und Wiederherstellen. `changed: false`: Der Zielzustand bestand schon.
export const MenuOptionCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type MenuOptionCommandResponse = z.infer<typeof MenuOptionCommandResponseSchema>;

// Lese-Form der Payload von `menu_option.created`: welches Extra an welchem Gericht mit welchen Aufpreisen. Eine
// wiederholte Anlage und das Protokoll lesen sie.
export const MenuOptionCreatedPayloadSchema = z.object({
  item_id: z.uuid(),
  option_id: z.uuid(),
  surcharges: z.array(z.object({ variant_id: z.uuid(), surcharge_cents: NonNegativeCentsSchema })),
});
export type MenuOptionCreatedPayload = z.infer<typeof MenuOptionCreatedPayloadSchema>;

// `from: null`: Fuer diese Groesse gab es noch keinen Aufpreis.
export const MenuOptionPricePayloadSchema = z.object({
  item_id: z.uuid(),
  option_id: z.uuid(),
  variant_id: z.uuid(),
  from: NonNegativeCentsSchema.nullable(),
  to: NonNegativeCentsSchema,
});

export const MenuOptionRefPayloadSchema = z.object({
  item_id: z.uuid(),
  option_id: z.uuid(),
});
