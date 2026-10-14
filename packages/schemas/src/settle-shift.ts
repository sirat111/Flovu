import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { NonNegativeCentsSchema } from './money.js';

// Abschluss je Mitarbeiter (ADR 0023). Das Soll rechnet der Server; der gemeldete Betrag und bei
// Abweichung ein Pflicht-Kommentar werden zusaetzlich festgehalten. Eine Wiederholung mit gleichen
// Werten ist `changed:false`, mit anderen Werten `already_settled`, nie still verschluckt.

// Der Kommentar ist Belegfreitext ohne Personenbezug und steht nie in `order_events` oder Logs. Die
// Grenze schuetzt die Klasse-b-Zeile gegen Aufblaehung.
export const MAX_SETTLEMENT_COMMENT_LENGTH = 500;

export const SettleShiftInputSchema = z
  .object({
    shift_id: z.uuid(),
    // Das Soll kommt vom Server, nie aus der Eingabe.
    reported_cash_cents: NonNegativeCentsSchema,
    // Die Pflicht bei Abweichung prueft der Kern, nicht das Schema.
    comment: z.string().min(1).max(MAX_SETTLEMENT_COMMENT_LENGTH).optional(),
    reported_by: z.uuid(),
    actor: ActorSchema,
  })
  .strict();
export type SettleShiftInput = z.infer<typeof SettleShiftInputSchema>;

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
    // Soll, nie ueberschrieben; Bargeld und Gutschein getrennt.
    expected_cash_cents: NonNegativeCentsSchema,
    expected_voucher_cents: NonNegativeCentsSchema,
    voucher_count: z.number().int().nonnegative(),
    reported_cash_cents: NonNegativeCentsSchema,
    changed: z.boolean(),
  })
  .strict();
// Traegt den gespeicherten Stand, damit der Aufrufer den Widerspruch sieht.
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
