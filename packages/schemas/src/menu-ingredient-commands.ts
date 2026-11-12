import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_ORDER_TOTAL_CENTS } from './create-order.js';
import { NonNegativeCentsSchema } from './money.js';
import { UserRoleSchema } from './user-role.js';

// Zutatenpflege je Gericht (ADR 0049 Punkt 8). Rolle und Akteur setzt die aufrufende Schicht aus der
// Sitzung, nie aus dem Body (siehe menu-commands.ts).

export const MAX_INGREDIENT_NAME_LENGTH = 100;

// Getrimmt, damit Leerzeichen keine zweite gleichnamige Zutat ergeben: Der Unique-Index kennt nur
// Gross/klein. Ein Nullbyte kann PostgreSQL in `text` nicht speichern.
export const IngredientNameSchema = z
  .string()
  .trim()
  .min(1)
  .max(MAX_INGREDIENT_NAME_LENGTH)
  .refine((name) => !name.includes('\u0000'));

// Mehr als eine ganze Bestellung kann eine Zutat nie ausgleichen; die `integer`-Spalte haelt das sicher.
export const MAX_INGREDIENT_CREDIT_CENTS = MAX_ORDER_TOTAL_CENTS;

const IngredientCreditSchema = NonNegativeCentsSchema.max(MAX_INGREDIENT_CREDIT_CENTS);

export const CreateMenuItemIngredientInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    item_id: z.uuid(),
    name: IngredientNameSchema,
    credit_cents: IngredientCreditSchema,
  })
  .strict();
export type CreateMenuItemIngredientInput = z.infer<typeof CreateMenuItemIngredientInputSchema>;

// Zod 4 erlaubt `.omit()` nicht auf verfeinerten Objekten: Kern-Eingabe und Route-Body bauen deshalb auf
// denselben Feldern und derselben Regel auf.
export const IngredientChangeShape = {
  name: IngredientNameSchema.optional(),
  credit_cents: IngredientCreditSchema.optional(),
} as const;

export function changesSomething(change: {
  readonly name?: string | undefined;
  readonly credit_cents?: number | undefined;
}): boolean {
  return change.name !== undefined || change.credit_cents !== undefined;
}

export const CHANGE_REQUIRED_MESSAGE = 'at least one of name or credit_cents is required';

export const UpdateMenuItemIngredientInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    ingredient_id: z.uuid(),
    ...IngredientChangeShape,
  })
  .strict()
  .refine(changesSomething, { message: CHANGE_REQUIRED_MESSAGE });
export type UpdateMenuItemIngredientInput = z.infer<typeof UpdateMenuItemIngredientInputSchema>;

export const ArchiveMenuItemIngredientInputSchema = z
  .object({
    role: UserRoleSchema,
    actor: ActorSchema,
    ingredient_id: z.uuid(),
  })
  .strict();
export type ArchiveMenuItemIngredientInput = z.infer<typeof ArchiveMenuItemIngredientInputSchema>;

// Antwort auf das Anlegen: Die Oberflaeche braucht die neue ID, um die Zutat danach aendern zu koennen.
export const CreateMenuItemIngredientResponseSchema = z
  .object({ ok: z.literal(true), ingredientId: z.uuid() })
  .strict();
export type CreateMenuItemIngredientResponse = z.infer<
  typeof CreateMenuItemIngredientResponseSchema
>;

// Antwort auf Aendern und Entfernen. `changed: false`: Der Zielzustand bestand schon, etwa nach einer verlorenen Antwort.
export const MenuItemIngredientCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type MenuItemIngredientCommandResponse = z.infer<
  typeof MenuItemIngredientCommandResponseSchema
>;
