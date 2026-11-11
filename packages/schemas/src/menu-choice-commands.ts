import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_CHOICE_GROUPS, MAX_CHOICES_PER_GROUP } from './create-order.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { MAX_MENU_OPTION_SURCHARGE_CENTS } from './menu-option-commands.js';
import { NonNegativeCentsSchema } from './money.js';
import { StoredIdSchema } from './http/read-shared.js';
import { UserRoleSchema } from './user-role.js';

// Pflicht-Auswahl am Gericht pflegen (ADR 0055): Wahlgruppen wie „Nudelsorte“ und ihre Optionen mit pauschalem
// Aufpreis, nur der Inhaber. Rolle und Akteur setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body (siehe
// menu-commands.ts).

export const MAX_MENU_CHOICE_NAME_LENGTH = 100;

// Steuer- und Formatzeichen (Zeilenumbruch, Nullbreite, Nullbyte) haben in einem Namen auf dem Bon nichts verloren.
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;

// Eindeutig je Gericht bzw. je Gruppe ohne Gross/klein (partielle Unique-Indizes aus Migration 0032). Vereinheitlicht
// wie der Name einer Kategorie, damit „Rigatoni“, „ Rigatoni “ und „Riga  toni“ nicht als drei Namen durchgehen.
export const MenuChoiceNameSchema = z
  .string()
  .max(MAX_MENU_CHOICE_NAME_LENGTH * 4)
  .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
  .transform((raw) => raw.normalize('NFC').trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1).max(MAX_MENU_CHOICE_NAME_LENGTH));

// Pauschal je Option, nicht je Groesse; 0 heisst: ohne Aufpreis.
export const ChoiceSurchargeCentsSchema = NonNegativeCentsSchema.max(
  MAX_MENU_OPTION_SURCHARGE_CENTS,
);

export const NewMenuChoiceSchema = z
  .object({ name: MenuChoiceNameSchema, surcharge_cents: ChoiceSurchargeCentsSchema })
  .strict();
export type NewMenuChoice = z.infer<typeof NewMenuChoiceSchema>;

// Je Gruppe jeder Name einmal, verglichen wie der Unique-Index (klein geschrieben).
function uniqueNames(choices: readonly { readonly name: string }[]): boolean {
  return new Set(choices.map((c) => c.name.toLowerCase())).size === choices.length;
}

// Eine Gruppe entsteht immer mit mindestens einer Option: Eine Gruppe ohne Option naehme das Gericht von der Karte.
export const NewMenuChoicesSchema = z
  .array(NewMenuChoiceSchema)
  .min(1)
  .max(MAX_CHOICES_PER_GROUP)
  .refine(uniqueNames, { message: 'choice names must be unique in a group' });

const Who = { role: UserRoleSchema, actor: ActorSchema } as const;

export const ChoiceGroupCreateFields = {
  name: MenuChoiceNameSchema,
  choices: NewMenuChoicesSchema,
} as const;

export const CreateMenuChoiceGroupInputSchema = z
  .object({
    ...Who,
    item_id: z.uuid(),
    ...ChoiceGroupCreateFields,
    // Macht die Anlage wiederholbar wie beim Extra; die Route verlangt ihn.
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateMenuChoiceGroupInput = z.infer<typeof CreateMenuChoiceGroupInputSchema>;

export const RenameMenuChoiceGroupInputSchema = z
  .object({ ...Who, group_id: z.uuid(), name: MenuChoiceNameSchema })
  .strict();
export type RenameMenuChoiceGroupInput = z.infer<typeof RenameMenuChoiceGroupInputSchema>;

// Entfernen.
export const MenuChoiceGroupActionInputSchema = z.object({ ...Who, group_id: z.uuid() }).strict();
export type MenuChoiceGroupActionInput = z.infer<typeof MenuChoiceGroupActionInputSchema>;

export const CreateMenuChoiceInputSchema = z
  .object({
    ...Who,
    group_id: z.uuid(),
    ...NewMenuChoiceSchema.shape,
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateMenuChoiceInput = z.infer<typeof CreateMenuChoiceInputSchema>;

// Name und Aufpreis einer Option; mindestens eins von beiden.
export const ChoiceChangeShape = {
  name: MenuChoiceNameSchema.optional(),
  surcharge_cents: ChoiceSurchargeCentsSchema.optional(),
} as const;

function changesSomething(change: {
  readonly name?: string | undefined;
  readonly surcharge_cents?: number | undefined;
}): boolean {
  return change.name !== undefined || change.surcharge_cents !== undefined;
}
const CHANGE_REQUIRED_MESSAGE = 'at least one of name or surcharge_cents is required';

export const UpdateMenuChoiceInputSchema = z
  .object({ ...Who, choice_id: z.uuid(), ...ChoiceChangeShape })
  .strict()
  .refine(changesSomething, { message: CHANGE_REQUIRED_MESSAGE });
export type UpdateMenuChoiceInput = z.infer<typeof UpdateMenuChoiceInputSchema>;

// Entfernen.
export const MenuChoiceActionInputSchema = z.object({ ...Who, choice_id: z.uuid() }).strict();
export type MenuChoiceActionInput = z.infer<typeof MenuChoiceActionInputSchema>;

// „Übernehmen von“: die aktiven Gruppen eines anderen Gerichts samt aktiven Optionen als Kopie.
export const CopyMenuChoiceGroupsInputSchema = z
  .object({
    ...Who,
    item_id: z.uuid(),
    from_item_id: z.uuid(),
    // Macht das Übernehmen wiederholbar: Derselbe Schluessel liefert dieselben Gruppen; die Route verlangt ihn.
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CopyMenuChoiceGroupsInput = z.infer<typeof CopyMenuChoiceGroupsInputSchema>;

// Route-Bodies: Gericht, Gruppe bzw. Option im Pfad; Rolle und Akteur aus der Sitzung. Anlegen und Übernehmen
// verlangen den Schluessel: Eine verlorene Antwort darf beim Wiederholen nichts doppelt anlegen.
export const CreateMenuChoiceGroupBodySchema = z
  .object({ ...ChoiceGroupCreateFields, idempotency_key: IdempotencyKeySchema })
  .strict();
export type CreateMenuChoiceGroupBody = z.infer<typeof CreateMenuChoiceGroupBodySchema>;

export const RenameMenuChoiceGroupBodySchema = z.object({ name: MenuChoiceNameSchema }).strict();
export type RenameMenuChoiceGroupBody = z.infer<typeof RenameMenuChoiceGroupBodySchema>;

export const MenuChoiceGroupActionBodySchema = z.object({}).strict();
export type MenuChoiceGroupActionBody = z.infer<typeof MenuChoiceGroupActionBodySchema>;

export const CreateMenuChoiceBodySchema = z
  .object({ ...NewMenuChoiceSchema.shape, idempotency_key: IdempotencyKeySchema })
  .strict();
export type CreateMenuChoiceBody = z.infer<typeof CreateMenuChoiceBodySchema>;

export const UpdateMenuChoiceBodySchema = z
  .object(ChoiceChangeShape)
  .strict()
  .refine(changesSomething, { message: CHANGE_REQUIRED_MESSAGE });
export type UpdateMenuChoiceBody = z.infer<typeof UpdateMenuChoiceBodySchema>;

export const MenuChoiceActionBodySchema = z.object({}).strict();
export type MenuChoiceActionBody = z.infer<typeof MenuChoiceActionBodySchema>;

export const CopyMenuChoiceGroupsBodySchema = z
  .object({ from_item_id: z.uuid(), idempotency_key: IdempotencyKeySchema })
  .strict();
export type CopyMenuChoiceGroupsBody = z.infer<typeof CopyMenuChoiceGroupsBodySchema>;

// Antworten: die neue ID bzw. die neuen Gruppen in der Reihenfolge der Quelle.
export const CreateMenuChoiceGroupResponseSchema = z
  .object({ ok: z.literal(true), groupId: StoredIdSchema })
  .strict();
export type CreateMenuChoiceGroupResponse = z.infer<typeof CreateMenuChoiceGroupResponseSchema>;

export const CreateMenuChoiceResponseSchema = z
  .object({ ok: z.literal(true), choiceId: StoredIdSchema })
  .strict();
export type CreateMenuChoiceResponse = z.infer<typeof CreateMenuChoiceResponseSchema>;

export const CopyMenuChoiceGroupsResponseSchema = z
  .object({ ok: z.literal(true), groupIds: z.array(StoredIdSchema).min(1).max(MAX_CHOICE_GROUPS) })
  .strict();
export type CopyMenuChoiceGroupsResponse = z.infer<typeof CopyMenuChoiceGroupsResponseSchema>;

// `changed: false`: Der Zielzustand bestand schon.
export const MenuChoiceCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type MenuChoiceCommandResponse = z.infer<typeof MenuChoiceCommandResponseSchema>;

// Lese-Formen der Payloads: nur IDs und Cent, nie ein Name (ADR 0052). Andere Felder werden ignoriert.
// `from_item_id`: Die Gruppe ist eine Kopie aus „Übernehmen von“ dieses Gerichts. `copied_group_ids` steht nur am
// ersten Ereignis einer Kopie, das den Schluessel traegt: alle Gruppen dieser Kopie, damit eine Wiederholung sie findet.
export const MenuChoiceGroupCreatedPayloadSchema = z.object({
  item_id: z.uuid(),
  group_id: z.uuid(),
  choices: z.array(z.object({ choice_id: z.uuid(), surcharge_cents: NonNegativeCentsSchema })),
  from_item_id: z.uuid().optional(),
  copied_group_ids: z.array(z.uuid()).min(1).optional(),
});
export type MenuChoiceGroupCreatedPayload = z.infer<typeof MenuChoiceGroupCreatedPayloadSchema>;

export const MenuChoiceGroupRefPayloadSchema = z.object({
  item_id: z.uuid(),
  group_id: z.uuid(),
});
export type MenuChoiceGroupRefPayload = z.infer<typeof MenuChoiceGroupRefPayloadSchema>;

export const MenuChoiceCreatedPayloadSchema = z.object({
  item_id: z.uuid(),
  group_id: z.uuid(),
  choice_id: z.uuid(),
  surcharge_cents: NonNegativeCentsSchema,
});
export type MenuChoiceCreatedPayload = z.infer<typeof MenuChoiceCreatedPayloadSchema>;

export const MenuChoiceUpdatedPayloadSchema = z.object({
  item_id: z.uuid(),
  group_id: z.uuid(),
  choice_id: z.uuid(),
  name_changed: z.boolean(),
  surcharge_from: NonNegativeCentsSchema,
  surcharge_to: NonNegativeCentsSchema,
});
export type MenuChoiceUpdatedPayload = z.infer<typeof MenuChoiceUpdatedPayloadSchema>;

export const MenuChoiceRefPayloadSchema = z.object({
  item_id: z.uuid(),
  group_id: z.uuid(),
  choice_id: z.uuid(),
});
export type MenuChoiceRefPayload = z.infer<typeof MenuChoiceRefPayloadSchema>;
