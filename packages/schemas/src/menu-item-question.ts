import { z } from 'zod';
import { MAX_CHOICE_GROUPS } from './create-order.js';
import { StoredIdSchema } from './http/read-shared.js';

// Was die Pruefung eines Gerichts (`order-checks.ts`) zur Wahl stellt: Gericht, Groesse oder Option einer Pflichtgruppe,
// und was davon schon gewaehlt ist.

const Name = z.string().min(1);

export const MAX_ITEM_CANDIDATES = 5;
// Nach dem Klang nennt eine Rueckfrage weniger: Es sind Vermutungen.
export const MAX_SIMILAR_CANDIDATES = 3;

export const hasDoubles = (values: readonly string[]): boolean =>
  new Set(values).size !== values.length;

// Schon gewaehlte Optionen, je Gruppe eine; die KI gibt sie beim naechsten Aufruf wieder mit. Ohne Wahl fehlt das Feld.
const ChoiceIdsSchema = z
  .array(StoredIdSchema)
  .min(1)
  .max(MAX_CHOICE_GROUPS)
  .refine((ids) => !hasDoubles(ids), { message: 'choice listed twice' })
  .readonly();
const CHOSEN = { choice_ids: ChoiceIdsSchema.optional() } as const;

export const ChosenChoicesShape = {
  ...CHOSEN,
  choice_names: z.array(Name).min(1).max(MAX_CHOICE_GROUPS).readonly().optional(),
} as const;
// Je Kennung ein Name, in derselben Reihenfolge.
export const isChoiceNamed = (chosen: {
  readonly choice_ids?: readonly string[] | undefined;
  readonly choice_names?: readonly string[] | undefined;
}): boolean => chosen.choice_ids?.length === chosen.choice_names?.length;

// `choice_ids`: Der Gast nannte ein Getraenk ueber seine Sorte („Cola“ fuer „Softdrink“); der Name traegt sie dann auch.
const ItemCandidateSchema = z.object({ item_id: StoredIdSchema, name: Name, ...CHOSEN }).strict();
const SizeCandidateSchema = z.object({ variant_id: StoredIdSchema, name: Name }).strict();
export const ChoiceGroupCandidateSchema = z
  .object({
    group_id: StoredIdSchema,
    name: Name,
    choices: z
      .array(z.object({ choice_id: StoredIdSchema, name: Name }).strict())
      .min(1)
      .readonly(),
  })
  .strict();

export const AmbiguousItemSchema = z
  .object({
    outcome: z.literal('ambiguous'),
    next_step: z.literal('ask_which_item'),
    candidates: z.array(ItemCandidateSchema).min(2).max(MAX_ITEM_CANDIDATES).readonly(),
  })
  .strict();

// Kein Gericht heisst so, diese klingen aehnlich („Vesufio“): nur zum Nachfragen, auch bei einem einzigen.
export const SimilarItemSchema = z
  .object({
    outcome: z.literal('similar'),
    next_step: z.literal('ask_which_item'),
    candidates: z.array(ItemCandidateSchema).min(1).max(MAX_SIMILAR_CANDIDATES).readonly(),
  })
  .strict();

export const SizeUnknownSchema = z
  .object({
    outcome: z.literal('size_unknown'),
    next_step: z.literal('ask_size'),
    item_id: StoredIdSchema,
    item_name: Name,
    sizes: z.array(SizeCandidateSchema).min(1).readonly(),
    ...CHOSEN,
  })
  .strict();

// `groups`: die offenen Gruppen; `choice_ids`: die Wahlen der uebrigen.
export const ChoiceNeededSchema = z
  .object({
    outcome: z.literal('choice_needed'),
    next_step: z.literal('ask_choice'),
    item_id: StoredIdSchema,
    variant_id: StoredIdSchema,
    item_name: Name,
    groups: z.array(ChoiceGroupCandidateSchema).min(1).readonly(),
    ...CHOSEN,
  })
  .strict()
  .refine(
    ({ groups, choice_ids = [] }) =>
      !groups.some((group) => group.choices.some((c) => choice_ids.includes(c.choice_id))),
    { path: ['choice_ids'], message: 'choice of an open group' },
  );
