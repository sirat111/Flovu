import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { NonNegativeCentsSchema } from './money.js';

// Eingabe/Ergebnis des Kern-Befehls `settleShift` (AP-024, Plan B4; FA-16 Schritt a, ADR 0023
// Punkt 3/7). Abschluss je Mitarbeiter: der SERVER rechnet das Soll (Bargeld-Summe + Gutschein-Zeile)
// aus den `order_collections` der Schicht ([FEST 8]); der gemeldete Betrag und — bei Abweichung —
// ein Pflicht-Kommentar werden ZUSAETZLICH festgehalten (`cash_settlements`, append-only). Offene
// Bestellungen sperren diesen Schritt NIE (FA-16-T31). Wiederholung (unique je Schicht) → `changed:false`.
//
// Wiederholung (unique je Schicht): gleiche Werte → `changed:false`; INHALTLICH andere Werte →
// typisierter Fehler `already_settled` mit dem gespeicherten Stand (Review 3) — nie stilles Verschlucken.

// Hoechstlaenge des Beleg-Kommentars (Pflicht bei Abweichung) — Belegfreitext OHNE Personenbezug
// (K5 C B4, Datenwoerterbuch): nie in `order_events`/Logs. Schutz gegen Aufblaehung der Klasse-b-Zeile.
export const MAX_SETTLEMENT_COMMENT_LENGTH = 500;

export const SettleShiftInputSchema = z
  .object({
    shift_id: z.uuid(),
    // Vom Mitarbeiter gemeldeter Bargeld-Betrag (Cent). Der Soll kommt vom Server, nicht aus der Eingabe.
    reported_cash_cents: NonNegativeCentsSchema,
    // Belegfreitext, OHNE Personenbezug — Pflicht bei Abweichung (prueft der Kern, nicht das Schema).
    comment: z.string().min(1).max(MAX_SETTLEMENT_COMMENT_LENGTH).optional(),
    // Meldende Person (reine ID; gehoert zur Schicht).
    reported_by: z.uuid(),
    actor: ActorSchema,
  })
  .strict();
export type SettleShiftInput = z.infer<typeof SettleShiftInputSchema>;

// Erwartbare Fehler: Schicht unbekannt/fremd (RLS) → `not_found`; gemeldeter Betrag weicht vom Soll ab,
// aber ohne Kommentar → `comment_required` (FA-16-T8); bereits abgeschlossen mit ANDEREN Werten →
// `already_settled`; schemawidrig → `invalid_input`.
export const SettleShiftErrorSchema = z.enum([
  'not_found',
  'comment_required',
  'already_settled',
  'invalid_input',
]);
export type SettleShiftError = z.infer<typeof SettleShiftErrorSchema>;

const SettleShiftOkSchema = z
  .object({
    ok: z.literal(true),
    settlement_id: z.uuid(),
    // Vom Server gerechnetes Soll (nie ueberschrieben), getrennt Bargeld und Gutschein.
    expected_cash_cents: NonNegativeCentsSchema,
    expected_voucher_cents: NonNegativeCentsSchema,
    voucher_count: z.number().int().nonnegative(),
    reported_cash_cents: NonNegativeCentsSchema,
    changed: z.boolean(),
  })
  .strict();
// `already_settled` traegt den GESPEICHERTEN Stand (Review 3), damit der Aufrufer den Widerspruch sieht.
const SettleShiftAlreadySettledSchema = z
  .object({
    ok: z.literal(false),
    error: z.literal('already_settled'),
    settlement_id: z.uuid(),
    expected_cash_cents: NonNegativeCentsSchema,
    expected_voucher_cents: NonNegativeCentsSchema,
    voucher_count: z.number().int().nonnegative(),
    reported_cash_cents: NonNegativeCentsSchema,
  })
  .strict();
const SettleShiftErrSchema = z.discriminatedUnion('error', [
  SettleShiftAlreadySettledSchema,
  z.object({ ok: z.literal(false), error: z.literal('not_found') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('comment_required') }).strict(),
  z.object({ ok: z.literal(false), error: z.literal('invalid_input') }).strict(),
]);
export const SettleShiftResultSchema = z.union([SettleShiftOkSchema, SettleShiftErrSchema]);
export type SettleShiftResult = z.infer<typeof SettleShiftResultSchema>;
