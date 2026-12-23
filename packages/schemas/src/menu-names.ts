import { z } from 'zod';
import { FORBIDDEN_CHAR_CLASS } from './street.js';

// Die Namen der Speisekarte, wie ein Gast sie am Telefon oder im Chat sagt: Gerichte, Größen, Wahlen der
// Pflicht-Auswahl, Extras, Kombis und Kategorien („eine Pizza …“). Nur Namen — kein Preis, keine Verfügbarkeit, keine
// Beschreibung, keine Allergene, keine IDs. Gedacht als Hörhilfe für eine Spracherkennung und als Maß dafür, wie groß eine Karte ist (Q5, ADR 0068).
// Namen von Wahlgruppen und Zutaten gehören nicht dazu.

// Feste Reihenfolge der Arten, auch innerhalb eines Eintrags.
export const MENU_NAME_KINDS = ['item', 'size', 'choice', 'extra', 'combo', 'category'] as const;
export const MenuNameKindSchema = z.enum(MENU_NAME_KINDS);
export type MenuNameKind = z.infer<typeof MenuNameKindSchema>;

// Ein Name, wie er auf der Karte steht, vor dem Zusammenlegen.
export const RawMenuNameSchema = z.object({ kind: MenuNameKindSchema, name: z.string() }).strict();
export type RawMenuName = z.infer<typeof RawMenuNameSchema>;

// Ein Name nach dem Zusammenlegen: Gleiche Namen (ohne Groß/klein und überzählige Leerzeichen) sind ein Eintrag, mit
// allen Arten, unter denen sie vorkommen.
export const MenuNameEntrySchema = z
  .object({
    name: z.string().min(1),
    kinds: z.array(MenuNameKindSchema).min(1).max(MENU_NAME_KINDS.length),
  })
  .strict();
export type MenuNameEntry = z.infer<typeof MenuNameEntrySchema>;

// Geordnet nach `menuNameKey`, je Schlüssel ein Eintrag.
export const MenuNamesSchema = z.array(MenuNameEntrySchema);
export type MenuNames = z.infer<typeof MenuNamesSchema>;

// Vergleichsschlüssel zweier Namen: zusammengesetzte Form (NFC), ohne Ränder, Leerzeichen zusammengefasst, klein
// geschrieben. Dieselbe Regel wie die Unique-Indizes der Karte und der Import.
export function menuNameKey(name: string): string {
  return name.normalize('NFC').trim().replace(/\s+/g, ' ').toLowerCase();
}

// Nach Zeichencode, nicht nach Sprache: Die Reihenfolge darf nicht von der Umgebung abhängen.
export function compareCodeUnits(x: string, y: string): number {
  if (x === y) return 0;
  return x < y ? -1 : 1;
}

// Die eine Reihenfolge der Namensliste: nach `menuNameKey`, nach Zeichencode.
export function compareMenuNames(x: string, y: string): number {
  return compareCodeUnits(menuNameKey(x), menuNameKey(y));
}

// Zeichen, die man nicht hört und die eine einzeilige Angabe nicht tragen darf (dieselbe Klasse wie
// `singleLineText`): Steuerzeichen, Formatzeichen wie der weiche Trennstrich oder Zeichen ohne Breite, aus kopierten
// PDF-Karten. Ein kombinierendes Zeichen am Anfang hat keinen Träger; es fällt auch hinter führenden Leerzeichen weg,
// denn die werden danach ohnehin abgeschnitten.
const INVISIBLE = new RegExp(`[${FORBIDDEN_CHAR_CLASS}]`, 'gu');
const LEADING_MARKS = /^[\s\p{M}]+/u;

export function withoutInvisibleChars(text: string): string {
  return text.replace(INVISIBLE, '').replace(LEADING_MARKS, '');
}
