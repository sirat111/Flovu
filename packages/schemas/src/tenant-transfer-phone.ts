import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_CONTACT_PHONE_LENGTH } from './create-order.js';
import { phoneKeyOf, type PhoneKeyRule } from './phone-key.js';
import { singleLineText } from './street.js';
import { UserRoleSchema } from './user-role.js';
import { CallerPhoneSchema } from './voice-call.js';

// Zweite Nummer zum Durchstellen (Nachtrag ADR 0013): An sie stellt die KI durch, wenn das Annahme-Geraet nicht
// erreichbar ist. Sie kann ein privates Handy sein, also ein Personendatum: Keine Ablehnung, kein Ereignis und keine
// Meldung nennt sie. Jedes Restaurant hat eine; leeren laesst sie sich nicht, nur ersetzen. Rolle und Akteur setzt die
// aufrufende Schicht aus der Sitzung, nie aus dem Body.

// Ziffern mit den ueblichen Trennzeichen, international (`+49 …`, `0049 …`) oder in der Inlandsform (`030 …`, auch
// `(030) …`). Eine Nummer ohne 0 und ohne + hinge von der Ortsvorwahl ab und waere nicht sicher waehlbar.
// `+` nur ganz vorn, hoechstens nach einer Klammer: Ein `+` mitten in der Nummer verschoebe die Landesvorwahl.
// Vor der naechsten Ziffer stehen nur Trennzeichen, damit die Pruefung nur mit der Laenge waechst (wie `PHONE_FORMAT`).
const TRANSFER_PHONE_FORMAT = /^\(?[+0][ /()-]*\d[\d /()-]*$/;

// Gespeichert wird E.164 (`+4930…`), dieselbe Form, in der der Anbieter Rufnummern liefert: der Suchschluessel
// (`phoneKeyOf`, Inlandsform mit der Landesvorwahl) mit `+` davor. Was so keine E.164-Nummer ergibt, ist ungueltig,
// ebenso die haeufige Mischform `+49 030 …`: Nach der Landesvorwahl gibt es keine Verkehrsausscheidungsziffer 0.
function e164Of(phone: string): string | null {
  const key = phoneKeyOf(phone);
  if (key === null || key.startsWith('490')) return null;
  const e164 = `+${key}`;
  return CallerPhoneSchema.safeParse(e164).success ? e164 : null;
}

// Nur die Form: eine waehlbare Nummer, als E.164. Ob sie ein erlaubtes Ziel ist, prueft `checkTransferPhone`, damit die
// Ablehnung einen eigenen Code bekommt.
export const TransferPhoneFormatSchema = singleLineText(MAX_CONTACT_PHONE_LENGTH)
  .regex(TRANSFER_PHONE_FORMAT)
  .transform((phone, ctx) => {
    const e164 = e164Of(phone);
    if (e164 !== null) return e164;
    ctx.addIssue({ code: 'custom', message: 'transfer_phone must be a dialable number' });
    return z.NEVER;
  });

// Wohin durchgestellt werden darf: Das Restaurant zahlt die Weiterleitung, also nur Ziele zum gewoehnlichen Tarif, als
// Positivliste je Land. Sonder- und Dienstnummern stehen hinter einer erlaubten Vorwahl und werden eigens ausgenommen.
// Ein weiteres Land kommt als weiterer Eintrag dazu.
interface TransferDestinationRule {
  readonly countryCallingCode: string;
  // Gelesen an der Inlandsnummer ohne die fuehrende 0.
  readonly allowed: RegExp;
  readonly blocked: RegExp;
}

const TRANSFER_DESTINATIONS: readonly TransferDestinationRule[] = [
  {
    countryCallingCode: '49',
    // Mobilfunk 015x, 0160, 0162, 0163, 017x und Festnetz mit Ortsvorwahl (2 bis 9 vorn). Der Rest des Blocks 01 ist
    // Sonderdienst, Funkruf (0164, 0168, 0169) oder kein Mobilfunk (0161, 0165 bis 0167).
    allowed: /^(?:15|16[023]|17|[2-9])/,
    // Testnummern 031, nationale Teilnehmernummer 032, persoenliche Rufnummer 0700, Service 0800, Mehrwert 0900.
    blocked: /^(?:31|32|700|800|900)/,
  },
];

function isAllowedDestination(e164: string): boolean {
  return TRANSFER_DESTINATIONS.some((rule) => {
    const prefix = `+${rule.countryCallingCode}`;
    if (!e164.startsWith(prefix)) return false;
    const national = e164.slice(prefix.length);
    return rule.allowed.test(national) && !rule.blocked.test(national);
  });
}

// Form und Ziel: so beim Einrichten, wo eine Ablehnung den Schalter oder die Spalte nennt.
export const TransferPhoneSchema = TransferPhoneFormatSchema.refine(
  isAllowedDestination,
  'transfer_phone must be a German mobile or landline number',
);
export type TransferPhone = z.output<typeof TransferPhoneSchema>;

export type TransferPhoneCheck =
  | { readonly ok: true; readonly transfer_phone: TransferPhone }
  | {
      readonly ok: false;
      readonly error: 'invalid_input' | 'transfer_phone_not_allowed' | 'same_as_main_phone';
    };

// Ist die Hauptnummer im Restaurant gesetzt, darf die zweite Nummer nicht dieselbe sein, sonst stellte die KI auf die
// Leitung durch, auf der der Anruf gerade ankommt. Verglichen ueber den Suchschluessel, damit Leerzeichen oder die
// Inlandsform sie nicht verstecken. Wirft nie.
export function checkTransferPhone(
  raw: unknown,
  mainPhone: string | null,
  rule: PhoneKeyRule = {},
): TransferPhoneCheck {
  const parsed = TransferPhoneFormatSchema.safeParse(raw);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  if (!isAllowedDestination(parsed.data)) return { ok: false, error: 'transfer_phone_not_allowed' };
  if (mainPhone !== null && phoneKeyOf(mainPhone, rule) === phoneKeyOf(parsed.data, rule)) {
    return { ok: false, error: 'same_as_main_phone' };
  }
  return { ok: true, transfer_phone: parsed.data };
}

export const SetTenantTransferPhoneBodySchema = z
  .object({ transfer_phone: TransferPhoneFormatSchema })
  .strict();
export type SetTenantTransferPhoneBody = z.input<typeof SetTenantTransferPhoneBodySchema>;

export const SetTenantTransferPhoneInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, transfer_phone: TransferPhoneFormatSchema })
  .strict();
export type SetTenantTransferPhoneInput = z.input<typeof SetTenantTransferPhoneInputSchema>;

export const SetTenantTransferPhoneResultSchema = z.union([
  z.object({ ok: z.literal(true), changed: z.boolean() }).strict(),
  z
    .object({
      ok: z.literal(false),
      error: z.enum([
        'forbidden',
        'invalid_input',
        'transfer_phone_not_allowed',
        'same_as_main_phone',
      ]),
    })
    .strict(),
]);
export type SetTenantTransferPhoneResult = z.infer<typeof SetTenantTransferPhoneResultSchema>;

// Lese-Form fuer den Inhaber: `null`, solange ein Restaurant aus der Zeit vor der Pflicht noch keine hat.
export const TenantTransferPhoneSchema = z
  .object({ transfer_phone: z.string().nullable() })
  .strict();
export type TenantTransferPhone = z.infer<typeof TenantTransferPhoneSchema>;

// Payload von `tenant.transfer_phone_changed`: nur, ob vorher schon eine Nummer gesetzt war. Nie die Nummer.
export const TenantTransferPhoneChangedPayloadSchema = z
  .object({ previously_set: z.boolean() })
  .strict();
export type TenantTransferPhoneChangedPayload = z.infer<
  typeof TenantTransferPhoneChangedPayloadSchema
>;
