import { z } from 'zod';
import { NO_CONTROL_OR_FORMAT_CHARS } from './street.js';

// Lieferadresse, Klasse a (ADR 0016): landet nur in `order_customer_details`, nie im Ereignis, in Logs
// oder Fehlermeldungen. `city_district` dient der Zonen-Zuordnung. Gespeichert wird wie erfasst,
// nur ohne Rand-Leerraum, gematcht ueber eine normalisierte Form (zone-assignment.ts). PLZ-Format nicht
// fest verdrahtet, weil es im DACH-Raum je Land verschieden ist (ADR 0019).

// Gegen Aufblaehung der Klasse-a-Spalten durch die KI oder einen fehlerhaften Aufrufer.
export const MAX_STREET_LENGTH = 200;
export const MAX_HOUSE_NUMBER_LENGTH = 20;
export const MAX_ADDRESS_POSTAL_CODE_LENGTH = 20;
export const MAX_CITY_DISTRICT_LENGTH = 100;
export const MAX_FLOOR_LENGTH = 50;

// Getrimmt und ohne unsichtbare Zeichen, weil sich die Pflicht sonst mit einem Leerzeichen oder U+200B
// umgehen liesse: Das waere eine Angabe, und eine Bestellung mit Luecke saehe vollstaendig aus (ADR 0040,
// Nachtrag 2026-11-04). Ein Nullbyte scheiterte sonst erst in der Datenbank. Sichtbares wie `-` oder `.`
// bleibt erlaubt: Ob eine Angabe inhaltlich taugt, prueft der Eingang der KI, nicht diese Form.
function addressField(max: number) {
  return z.string().trim().min(1).max(max).regex(NO_CONTROL_OR_FORMAT_CHARS);
}

export const DeliveryAddressSchema = z
  .object({
    street: addressField(MAX_STREET_LENGTH),
    house_number: addressField(MAX_HOUSE_NUMBER_LENGTH),
    postal_code: addressField(MAX_ADDRESS_POSTAL_CODE_LENGTH),
    city_district: addressField(MAX_CITY_DISTRICT_LENGTH).optional(),
    floor: addressField(MAX_FLOOR_LENGTH).optional(),
  })
  .strict();
export type DeliveryAddress = z.infer<typeof DeliveryAddressSchema>;

// Nur fuer das Anlegen: Eine Person darf Strasse oder Hausnummer offen lassen, weil Zone, Gebuehr und
// Summe allein an PLZ und Ortsteil haengen. Abgeleitet, damit weich eine ausdrueckliche Wahl bleibt und
// Felder und Grenzen eine Definition haben. Fehlend heisst fehlend: `''`, Leerraum, unsichtbare Zeichen und
// `null` scheitern. Nicht oeffentlich: Von aussen gibt es sie nur ueber die Bestellform.
export const DeliveryAddressWithGapsSchema = DeliveryAddressSchema.partial({
  street: true,
  house_number: true,
});
