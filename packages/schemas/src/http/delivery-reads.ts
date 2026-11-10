import { z } from 'zod';
import { DeliveryZoneSchema, normalizeDistrict } from '../delivery-zone.js';
import { NO_CONTROL_OR_FORMAT_CHARS, StreetRowSchema } from '../street.js';
import { StoredIdSchema } from './read-shared.js';

// Lesewege der Annahme fuer die Lieferadresse: die Lieferzonen des eigenen Restaurants (`GET /delivery-places`) und
// Strassenvorschlaege (`POST /streets/search`). Eine Zone ist ein benannter Ortsteil mit genau einer PLZ (ADR 0053).
// Die Annahme waehlt sie beim Namen und schickt sie als Adresse (PLZ der Zone, Zonenname als Ortsteil); welche Zone
// gilt und was sie kostet, bestimmen Anlegen und Vorschau weiter selbst — nie eine Zonen-ID aus der Oberflaeche.

// --- Zonen zur Auswahl -------------------------------------------------------------------------------

// Gleiche Leerzeichen-Regel wie die Zuordnung (`normalizePostalCode` entfernt jede Art) und die
// Datenbank (entfernt nur das einfache Leerzeichen): eine PLZ mit anderen Leerzeichen wuerde von beiden
// verschieden verglichen und wird deshalb nicht angeboten.
const OTHER_WHITESPACE = /[^\S ]/u;

export const DeliveryPlaceSchema = z
  .object({
    zone_id: StoredIdSchema,
    // Wie der Name der Zone; unsichtbare Zeichen und reine Leerzeichen werden abgelehnt, nicht still entfernt: Die
    // Annahme waehlt beim Namen und schickt ihn als Ortsteil.
    name: DeliveryZoneSchema.shape.name
      .regex(NO_CONTROL_OR_FORMAT_CHARS)
      .refine((name) => name.trim() !== '', { message: 'name of blanks only' }),
    postal_code: DeliveryZoneSchema.shape.postal_code
      .unwrap()
      .regex(NO_CONTROL_OR_FORMAT_CHARS)
      .refine((postal) => !OTHER_WHITESPACE.test(postal), {
        message: 'postal code with other whitespace than plain blanks',
      })
      // Das Anlegen lehnt sie ab, also darf die Annahme sie nicht auswaehlen koennen.
      .refine((postal) => postal.trim() !== '', { message: 'postal code of blanks only' }),
  })
  .strict();
export type DeliveryPlace = z.infer<typeof DeliveryPlaceSchema>;

// Fehlpflege kippt die Liste nicht: eine Zone, die sich nicht anbieten laesst, steht nur mit ID und Grund hier —
// nie mit Namen.
//  - `ambiguous_name`: zwei Zonen derselben PLZ mit demselben normalisierten Namen (der Unique-Index vergleicht ohne
//    NFC) — weder verschwiegen noch waehlbar;
//  - `name_collision`: der Name faellt mit dem einer Zone anderer PLZ zusammen — die erste wird angeboten;
//  - `invalid_entry`: Name oder PLZ verletzen die Form der Auswahl;
//  - `zone_incomplete`: die Zone hat keine Gebuehr oder keinen Mindestbestellwert und liefert nicht;
//  - `postal_code_missing`: die Zone hat keine PLZ (Altbestand vor ADR 0053) und trifft keine Adresse.
export const DELIVERY_PLACE_PROBLEMS = [
  'ambiguous_name',
  'name_collision',
  'invalid_entry',
  'zone_incomplete',
  'postal_code_missing',
] as const;

export const DeliveryPlaceIssueSchema = z
  .object({ zone_id: StoredIdSchema, problem: z.enum(DELIVERY_PLACE_PROBLEMS) })
  .strict();
export type DeliveryPlaceIssue = z.infer<typeof DeliveryPlaceIssueSchema>;

// Namen werden verglichen wie die Zuordnung sie vergleicht.
function nameKey(name: string): string {
  return normalizeDistrict(name) ?? '';
}

export const DeliveryPlacesResponseSchema = z
  .object({
    places: z.array(DeliveryPlaceSchema).readonly(),
    incomplete: z.array(DeliveryPlaceIssueSchema).readonly(),
  })
  .strict()
  .superRefine((response, ctx) => {
    const seen = new Set<string>();
    const names = new Set<string>();
    response.places.forEach((place, index) => {
      if (seen.has(place.zone_id)) {
        ctx.addIssue({ code: 'custom', path: ['places', index], message: 'zone listed twice' });
      }
      seen.add(place.zone_id);
      // Die Annahme waehlt nach dem Namen: zwei gleiche Namen waeren nicht zu unterscheiden.
      if (names.has(nameKey(place.name))) {
        ctx.addIssue({
          code: 'custom',
          path: ['places', index, 'name'],
          message: 'name listed twice',
        });
      }
      names.add(nameKey(place.name));
    });
    response.incomplete.forEach((entry, index) => {
      if (seen.has(entry.zone_id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['incomplete', index],
          message: 'left out but listed',
        });
      }
      seen.add(entry.zone_id);
    });
  });
export type DeliveryPlacesResponse = z.infer<typeof DeliveryPlacesResponseSchema>;

// --- Strassen --------------------------------------------------------------------------------------

// Ab dieser Laenge (ohne Rand-Leerraum) fragt die Oberflaeche und sucht der Kern; darunter waere die
// Treffermenge zu gross, um im Stress zu helfen. Kuerzer ist kein Fehler, die Antwort ist leer.
export const MIN_STREET_PREFIX_LENGTH = 2;
export const MAX_STREET_PREFIX_LENGTH = 100;
// Obergrenze der Rohlaenge vor jeder weiteren Pruefung.
const MAX_RAW_STREET_PREFIX_LENGTH = 200;

// Der Praefix ist Teil einer Kundenadresse: nur im Body, nie in Pfad oder Query (ADR 0038). Kuerzer als
// zwei Zeichen ist kein Fehler — die Antwort ist dann leer.
export const StreetSearchBodySchema = z
  .object({
    prefix: z
      .string()
      .max(MAX_RAW_STREET_PREFIX_LENGTH)
      // Dieselbe Sperre wie fuer Strasse, Ort und Ortsteil: ein unsichtbares Zeichen wird abgelehnt
      // statt still nichts zu finden.
      .regex(NO_CONTROL_OR_FORMAT_CHARS)
      .transform((raw) => raw.trim())
      // Noch einmal nach dem Trimmen: Die Regel zum ersten Zeichen gilt fuer den Wert, der gesucht wird.
      .pipe(z.string().max(MAX_STREET_PREFIX_LENGTH).regex(NO_CONTROL_OR_FORMAT_CHARS)),
  })
  .strict();
export type StreetSearchBody = z.infer<typeof StreetSearchBodySchema>;

// Strasse aus der gemeinsamen Liste mit der Zone des eigenen Liefergebiets, zu der sie eindeutig gehoert — sonst
// `null` (die Annahme waehlt die Zone dann selbst). Teilen sich Zonen die PLZ, gehoert die Strasse nur zu einer, wenn
// ihr Ortsteil gleich dem Zonennamen ist (ADR 0053).
// Vertrag mit der Auswahl: Die Suche nennt nur Zonen, die `GET /delivery-places` anbietet. Zwischen zwei Lesungen
// kann sich das aendern; fehlt eine `zone_id` dort, behandelt die Oberflaeche sie wie `null`.
export const StreetSuggestionSchema = StreetRowSchema.extend({
  zone_id: StoredIdSchema.nullable(),
}).strict();
export type StreetSuggestion = z.infer<typeof StreetSuggestionSchema>;

export const StreetSearchResponseSchema = z
  .object({ suggestions: z.array(StreetSuggestionSchema).readonly() })
  .strict();
export type StreetSearchResponse = z.infer<typeof StreetSearchResponseSchema>;
