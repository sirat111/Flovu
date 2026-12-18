import { z } from 'zod';
import { TimeOfDaySchema } from './opening-hours.js';
import { singleLineText } from './street.js';
import { TransferPhoneSchema } from './tenant-transfer-phone.js';

// Stammdaten eines Restaurants (Mandant). Weitere Einstellungen je Restaurant kommen dazu, sobald sie
// gebraucht werden (ADR 0019).
//
// Intl.DateTimeFormat wirft bei unbekannter Zone einen RangeError; so wird gegen die
// Zeitzonen-Datenbank der Laufzeit geprueft statt gegen eine eigene Liste. Einen festen Versatz wie
// `+01:00` nimmt Intl an, er kennt aber keine Sommerzeit — deshalb nur benannte Zonen.
function isValidTimeZone(timeZone: string): boolean {
  if (/^[+-]/.test(timeZone)) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone });
    return true;
  } catch {
    return false;
  }
}

// Die Schreibweise der Zeitzonen-Datenbank der Laufzeit (`europe/berlin` → `Europe/Berlin`).
function canonicalTimeZone(timeZone: string): string {
  return new Intl.DateTimeFormat('en-US', { timeZone }).resolvedOptions().timeZone;
}

// Beim Anlegen nur Gebiet/Ort (`Europe/Berlin`), und nur so, wie die Laufzeit die Zone selbst nennt:
// Kuerzel und Aliasse wuerden sonst still in eine andere Zone uebersetzt (`CET` → `Europe/Brussels`,
// `US/Eastern` → `America/New_York`), `Etc/…` ist ein fester Versatz ohne Sommerzeit. Nur die Gross- und
// Kleinschreibung wird angeglichen.
const AREA_LOCATION = /^[A-Za-z]+(?:\/[A-Za-z0-9_+-]+)+$/;
function isNamedZoneWithoutAlias(timeZone: string): boolean {
  if (!AREA_LOCATION.test(timeZone) || /^etc\//i.test(timeZone)) return false;
  // Zod prueft weiter, auch wenn `isValidTimeZone` schon gescheitert ist.
  if (!isValidTimeZone(timeZone)) return false;
  return canonicalTimeZone(timeZone).toLowerCase() === timeZone.toLowerCase();
}

export const TimeZoneSchema = z
  .string()
  .min(1)
  .refine(isValidTimeZone, 'timezone must be a valid IANA time zone');

export const TenantSchema = z
  .object({
    id: z.uuid(),
    name: z.string().min(1),
    timezone: TimeZoneSchema,
    created_at: z.iso.datetime(),
  })
  .strict();

export type Tenant = z.infer<typeof TenantSchema>;

const MAX_TENANT_NAME_LENGTH = 120;

// Ein leeres Restaurant anlegen (Betreiber-Skript, ADR 0026 Teilentscheidung 6-A). Die id vergibt der
// Aufrufer; Oeffnungszeiten, Liefergebiet und Karte pflegt danach der Inhaber. Der Name landet spaeter
// auf Bons: Steuer- und Formatzeichen (etwa Drucker-Steuersequenzen) sind deshalb gesperrt.
export const CreateTenantInputSchema = z
  .object({
    name: singleLineText(MAX_TENANT_NAME_LENGTH),
    timezone: TimeZoneSchema.refine(
      isNamedZoneWithoutAlias,
      'timezone must be an area/location zone as the time zone database names it',
    ).transform(canonicalTimeZone),
    // Tagesgrenze in `timezone`: alles davor zaehlt zum Vortag. Nicht 02:00–02:59: In den DACH-Zonen
    // fehlt diese Stunde bei der Umstellung auf Sommerzeit und kommt bei der Rueckstellung doppelt vor —
    // der Geschaeftstag haette dann an zwei Tagen im Jahr keinen oder zwei Anfaenge.
    business_day_cutoff: TimeOfDaySchema.refine(
      (time) => !time.startsWith('02:'),
      'business_day_cutoff must not fall into the daylight saving changeover hour 02:00–02:59',
    ),
    // Testmarke (ADR 0069, ADR 0070 Punkt 6): nur auf ausdruecklichen Wunsch des Betreibers. Fehlt sie, entsteht ein
    // echtes Restaurant; deshalb ohne Vorgabewert, damit kein Aufrufer sie still mitschickt.
    is_test: z.boolean().optional(),
    // Zweite Nummer zum Durchstellen (Nachtrag ADR 0013): Pflicht, ohne sie entsteht kein Restaurant. Steht nie in
    // `tenant.created`.
    transfer_phone: TransferPhoneSchema,
  })
  .strict();
export type CreateTenantInput = z.input<typeof CreateTenantInputSchema>;

// Payload von `tenant.created` im unveraenderlichen Ereignis-Log: nur Zeitzone und Tagesgrenze, mit
// denen der Geschaeftstag des Restaurants beginnt. Kein Name — Payloads sind personenfrei, und der
// Name ist Stammdatum, das sich aendern darf. Restaurant und Zeitpunkt stehen in der Ereigniszeile.
export const TenantCreatedPayloadSchema = z
  .object({
    timezone: TimeZoneSchema,
    business_day_cutoff: TimeOfDaySchema,
  })
  .strict();
export type TenantCreatedPayload = z.infer<typeof TenantCreatedPayloadSchema>;
