import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { IdempotencyKeySchema } from './idempotency-key.js';
import { UserRoleSchema } from './user-role.js';

// Kategorien der Karte (FA-12): anlegen, umbenennen, verschieben und leer entfernen, nur der Inhaber. Rolle und Akteur
// setzt die aufrufende Schicht aus der Sitzung, nie aus dem Body (siehe menu-commands.ts).

export const MAX_MENU_CATEGORY_NAME_LENGTH = 50;
// Mehr Kategorien hat keine Karte; die Grenze haelt die Position klein.
export const MAX_MENU_CATEGORY_POSITION = 999;

// Steuer- und Formatzeichen (Zeilenumbruch, Nullbreite, Nullbyte) haben in einer Ueberschrift nichts verloren.
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;

// Eindeutig ist der Name je Restaurant ohne Gross/klein (Unique-Index aus Migration 0030). Damit „Dessert",
// „ Dessert " und „Des  sert" nicht als drei Namen durchgehen, wird hier vereinheitlicht: Leerraum am Rand weg, innen
// ein Leerzeichen, Umlaute in zusammengesetzter Form (NFC), sonst waere „ä" zweimal moeglich.
export const MenuCategoryNameSchema = z
  .string()
  .max(MAX_MENU_CATEGORY_NAME_LENGTH * 4)
  .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
  .transform((raw) => raw.normalize('NFC').trim().replace(/\s+/g, ' '))
  .pipe(z.string().min(1).max(MAX_MENU_CATEGORY_NAME_LENGTH));

const PositionSchema = z.number().int().min(0).max(MAX_MENU_CATEGORY_POSITION);

const Who = { role: UserRoleSchema, actor: ActorSchema } as const;

export const CreateMenuCategoryInputSchema = z
  .object({
    ...Who,
    name: MenuCategoryNameSchema,
    // Macht die Anlage wiederholbar wie bei `createMenuItem`; die Route verlangt ihn.
    idempotency_key: IdempotencyKeySchema.optional(),
  })
  .strict();
export type CreateMenuCategoryInput = z.infer<typeof CreateMenuCategoryInputSchema>;

export const RenameMenuCategoryInputSchema = z
  .object({ ...Who, category_id: z.uuid(), name: MenuCategoryNameSchema })
  .strict();
export type RenameMenuCategoryInput = z.infer<typeof RenameMenuCategoryInputSchema>;

// `position`: der Platz ab 0, an dem die Kategorie danach steht. Ein Platz hinter der letzten heisst „ganz unten".
export const MoveMenuCategoryInputSchema = z
  .object({ ...Who, category_id: z.uuid(), position: PositionSchema })
  .strict();
export type MoveMenuCategoryInput = z.infer<typeof MoveMenuCategoryInputSchema>;

// Entfernen.
export const MenuCategoryActionInputSchema = z.object({ ...Who, category_id: z.uuid() }).strict();
export type MenuCategoryActionInput = z.infer<typeof MenuCategoryActionInputSchema>;

// Route-Bodies: Kategorie im Pfad, Rolle und Akteur aus der Sitzung. Anlegen verlangt den Schluessel: Eine verlorene
// Antwort darf beim Wiederholen keine zweite Kategorie anlegen.
export const CreateMenuCategoryBodySchema = z
  .object({ name: MenuCategoryNameSchema, idempotency_key: IdempotencyKeySchema })
  .strict();
export type CreateMenuCategoryBody = z.infer<typeof CreateMenuCategoryBodySchema>;

export const RenameMenuCategoryBodySchema = z.object({ name: MenuCategoryNameSchema }).strict();
export type RenameMenuCategoryBody = z.infer<typeof RenameMenuCategoryBodySchema>;

export const MoveMenuCategoryBodySchema = z.object({ position: PositionSchema }).strict();
export type MoveMenuCategoryBody = z.infer<typeof MoveMenuCategoryBodySchema>;

export const MenuCategoryActionBodySchema = z.object({}).strict();
export type MenuCategoryActionBody = z.infer<typeof MenuCategoryActionBodySchema>;

export const CreateMenuCategoryResponseSchema = z
  .object({ ok: z.literal(true), categoryId: z.uuid() })
  .strict();
export type CreateMenuCategoryResponse = z.infer<typeof CreateMenuCategoryResponseSchema>;

// `changed: false`: Der Zielzustand bestand schon.
export const MenuCategoryCommandResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type MenuCategoryCommandResponse = z.infer<typeof MenuCategoryCommandResponseSchema>;

// Lese-Formen der Payloads: nur IDs und Plaetze, nie der Name (ADR 0052, er kommt beim Lesen aus den Stammdaten).
export const MenuCategoryRefPayloadSchema = z.object({ category_id: z.uuid() });
export type MenuCategoryRefPayload = z.infer<typeof MenuCategoryRefPayloadSchema>;

export const MenuCategoryMovedPayloadSchema = z.object({
  category_id: z.uuid(),
  from: z.number().int().nonnegative(),
  to: z.number().int().nonnegative(),
});
export type MenuCategoryMovedPayload = z.infer<typeof MenuCategoryMovedPayloadSchema>;
