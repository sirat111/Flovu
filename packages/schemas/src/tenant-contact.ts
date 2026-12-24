import { z } from 'zod';
import { ActorSchema } from './actor.js';
import { MAX_CONTACT_PHONE_LENGTH } from './create-order.js';
import {
  MAX_ADDRESS_POSTAL_CODE_LENGTH,
  MAX_CITY_DISTRICT_LENGTH,
  MAX_STREET_LENGTH,
} from './delivery-address.js';
import { singleLineText } from './street.js';
import { TenantSchema } from './tenant.js';
import { UserRoleSchema } from './user-role.js';

// Adresse und Telefon des Restaurants (Bon-Fuss, ADR 0019): Stammdaten, keine Personendaten. Sie stehen auf jedem Bon,
// deshalb gilt die Zeichenregel der uebrigen Freitexte (keine Drucker-Steuersequenzen). Rolle und Akteur setzt die
// aufrufende Schicht aus der Sitzung, nie aus dem Body. Alle vier Felder sind Pflicht im Body, damit ein Formular nie
// still eines verliert; leer heisst „nicht gesetzt“ (`null`).

export const TENANT_CONTACT_FIELDS = ['street_line', 'postal_code', 'city', 'phone'] as const;
export const TenantContactFieldSchema = z.enum(TENANT_CONTACT_FIELDS);
export type TenantContactField = z.infer<typeof TenantContactFieldSchema>;

// Ziffern mit den ueblichen Trennzeichen (Leerzeichen, `/`, `-`, Klammern) und einem `+` fuer die internationale Form,
// mindestens eine Ziffer. Kein Buchstabe: Auf dem Bon steht nur die Nummer.
// Vor der ersten Ziffer stehen nur Trennzeichen: So passt jeder Text auf hoechstens eine Weise, und die Pruefung
// waechst nur mit der Laenge. Die Laengengrenze davor bricht nicht ab, das Muster sieht auch zu lange Texte.
const PHONE_FORMAT = /^[ +/()-]*\d[\d +/()-]*$/;

const storedStreetLine = singleLineText(MAX_STREET_LENGTH);
const storedPostalCode = singleLineText(MAX_ADDRESS_POSTAL_CODE_LENGTH);
const storedCity = singleLineText(MAX_CITY_DISTRICT_LENGTH);
const storedPhone = singleLineText(MAX_CONTACT_PHONE_LENGTH).regex(PHONE_FORMAT);

// Ein leerer oder nur aus Leerraum bestehender Text wird `null`; alles andere prueft die Feldregel.
function clearable<T extends z.ZodType<string>>(field: T) {
  return z.preprocess(
    (value) => (typeof value === 'string' && value.trim() === '' ? null : value),
    field.nullable(),
  );
}

const ContactShape = {
  street_line: clearable(storedStreetLine),
  postal_code: clearable(storedPostalCode),
  city: clearable(storedCity),
  phone: clearable(storedPhone),
};

export const SetTenantContactBodySchema = z.object(ContactShape).strict();
export type SetTenantContactBody = z.input<typeof SetTenantContactBodySchema>;
// Die vier Felder nach der Prüfung: getrimmt, nicht gesetzt als `null`.
export type TenantContactValues = z.output<typeof SetTenantContactBodySchema>;

export const SetTenantContactInputSchema = z
  .object({ role: UserRoleSchema, actor: ActorSchema, ...ContactShape })
  .strict();
export type SetTenantContactInput = z.input<typeof SetTenantContactInputSchema>;

// Antwort auf das Speichern der Kontaktdaten. `changed: false`: Der Zielzustand bestand schon.
export const SetTenantContactResponseSchema = z
  .object({ ok: z.literal(true), changed: z.boolean() })
  .strict();
export type SetTenantContactResponse = z.infer<typeof SetTenantContactResponseSchema>;

// Lese-Form des eigenen Restaurants: Name, Zeitzone und die vier Kontaktfelder, nicht gesetzt als `null`.
export const TenantProfileSchema = z
  .object({
    name: TenantSchema.shape.name,
    timezone: TenantSchema.shape.timezone,
    street_line: storedStreetLine.nullable(),
    postal_code: storedPostalCode.nullable(),
    city: storedCity.nullable(),
    phone: storedPhone.nullable(),
  })
  .strict();
export type TenantProfile = z.infer<typeof TenantProfileSchema>;

// Woran ein Betreiber-Werkzeug ein Restaurant wiedererkennt: Name und Zeitzone, ohne Kontaktfelder.
export const TenantIdentitySchema = TenantProfileSchema.pick({ name: true, timezone: true });
export type TenantIdentity = z.infer<typeof TenantIdentitySchema>;

// Payload von `tenant.contact_changed`: nur die Namen der geaenderten Felder, nie die Werte — Payloads im Event-Log
// tragen keine Adresse, auch nicht die des Restaurants.
export const TenantContactChangedPayloadSchema = z
  .object({ fields: z.array(TenantContactFieldSchema).min(1) })
  .strict();
export type TenantContactChangedPayload = z.infer<typeof TenantContactChangedPayloadSchema>;
