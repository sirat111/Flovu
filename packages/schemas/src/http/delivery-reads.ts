import { z } from 'zod';
import { DeliveryZoneAreaSchema, normalizeDistrict } from '../delivery-zone.js';
import { NO_CONTROL_OR_FORMAT_CHARS, StreetRowSchema } from '../street.js';
import { StoredIdSchema } from './read-shared.js';

// Lesewege der Annahme fuer die Lieferadresse: die Orte des eigenen Liefergebiets
// (`GET /delivery-places`) und Strassenvorschlaege (`POST /streets/search`). Ein Ort ist nur Hilfe fuer
// die Oberflaeche — welche Zone gilt, bestimmen Anlegen und Vorschau weiter ueber PLZ und Ortsteil.

// --- Orte ------------------------------------------------------------------------------------------

// Gleiche Leerzeichen-Regel wie die Zuordnung (`normalizePostalCode` entfernt jede Art) und die
// Datenbank (entfernt nur das einfache Leerzeichen): eine PLZ mit anderen Leerzeichen wuerde von beiden
// verschieden verglichen und wird deshalb nicht angeboten.
const OTHER_WHITESPACE = /[^\S ]/u;

// Fuer die Zone zaehlen nur `postal_code` und `district` des Ortes; die Oberflaeche schickt nie den
// Ortsteil eines Strassenvorschlags.
export const DeliveryPlaceSchema = z
  .object({
    // ID des Gebiets (`delivery_zone_areas`).
    place_id: StoredIdSchema,
    zone_id: StoredIdSchema,
    postal_code: DeliveryZoneAreaSchema.shape.postal_code.refine(
      (postal) => !OTHER_WHITESPACE.test(postal),
      { message: 'postal code with other whitespace than plain blanks' },
    ),
    // `null` = Gebiet der ganzen PLZ (auch ein leerer Ortsteil, wie bei der Zuordnung).
    district: DeliveryZoneAreaSchema.shape.district
      .unwrap()
      .regex(NO_CONTROL_OR_FORMAT_CHARS)
      .nullable(),
    // Abgeleitet: Ortsteil, sonst der eine Ort der Strassenliste zur PLZ, sonst „PLZ <plz>"; kommt ein
    // Name mehrfach vor, mit „(PLZ)".
    display_name: z.string().min(1),
  })
  .strict();
export type DeliveryPlace = z.infer<typeof DeliveryPlaceSchema>;

// Fehlpflege kippt die Liste nicht: ein Gebiet, das sich nicht anbieten laesst, steht nur mit ID und
// Grund hier.
//  - `ambiguous_area`: derselbe Ortsteil derselben PLZ in zwei Zonen (Q47) — weder verschwiegen noch
//    waehlbar;
//  - `duplicate_area`: derselbe Ortsteil derselben PLZ zweimal in derselben Zone — einer wird
//    angeboten, die weiteren hier gemeldet;
//  - `invalid_area`: ein Gebiet, das seine Form verletzt;
//  - `name_collision`: der Name faellt auch mit PLZ-Zusatz mit einem anderen zusammen (z. B. ein Ortsteil,
//    der selbst „X (12345)" heisst) — der erste wird angeboten, die weiteren hier gemeldet;
//  - `zone_incomplete`: die Zone hat keine Gebuehr oder keinen Mindestbestellwert und liefert nicht.
export const DeliveryPlaceIssueSchema = z.discriminatedUnion('problem', [
  z
    .object({
      place_id: StoredIdSchema,
      problem: z.enum(['ambiguous_area', 'duplicate_area', 'invalid_area', 'name_collision']),
    })
    .strict(),
  z
    .object({
      place_id: StoredIdSchema,
      zone_id: StoredIdSchema,
      problem: z.literal('zone_incomplete'),
    })
    .strict(),
]);
export type DeliveryPlaceIssue = z.infer<typeof DeliveryPlaceIssueSchema>;

// Namen werden verglichen wie Ortsteile.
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
      if (seen.has(place.place_id)) {
        ctx.addIssue({ code: 'custom', path: ['places', index], message: 'place listed twice' });
      }
      seen.add(place.place_id);
      // Die Annahme waehlt nach dem Namen: zwei gleiche Namen waeren nicht zu unterscheiden.
      if (names.has(nameKey(place.display_name))) {
        ctx.addIssue({
          code: 'custom',
          path: ['places', index, 'display_name'],
          message: 'display name listed twice',
        });
      }
      names.add(nameKey(place.display_name));
    });
    response.incomplete.forEach((entry, index) => {
      if (seen.has(entry.place_id)) {
        ctx.addIssue({
          code: 'custom',
          path: ['incomplete', index],
          message: 'left out but listed',
        });
      }
      seen.add(entry.place_id);
    });
  });
export type DeliveryPlacesResponse = z.infer<typeof DeliveryPlacesResponseSchema>;

// --- Strassen --------------------------------------------------------------------------------------

export const MAX_STREET_PREFIX_LENGTH = 100;
// Obergrenze der Rohlaenge vor jeder weiteren Pruefung.
const MAX_RAW_STREET_PREFIX_LENGTH = 200;
// Steuer- und Formatzeichen haben in einem Praefix nichts verloren; abgelehnt statt still entfernt.
const CONTROL_OR_FORMAT = /[\p{Cc}\p{Cf}]/u;

// Der Praefix ist Teil einer Kundenadresse: nur im Body, nie in Pfad oder Query (ADR 0038). Kuerzer als
// zwei Zeichen ist kein Fehler — die Antwort ist dann leer.
export const StreetSearchBodySchema = z
  .object({
    prefix: z
      .string()
      .max(MAX_RAW_STREET_PREFIX_LENGTH)
      .refine((raw) => !CONTROL_OR_FORMAT.test(raw), { message: 'control or format character' })
      .transform((raw) => raw.trim())
      .pipe(z.string().max(MAX_STREET_PREFIX_LENGTH)),
  })
  .strict();
export type StreetSearchBody = z.infer<typeof StreetSearchBodySchema>;

// Strasse aus der gemeinsamen Liste mit dem Ort des eigenen Liefergebiets, zu dem sie eindeutig
// gehoert — sonst `null` (die Annahme waehlt den Ort dann selbst).
export const StreetSuggestionSchema = StreetRowSchema.extend({
  place_id: StoredIdSchema.nullable(),
}).strict();
export type StreetSuggestion = z.infer<typeof StreetSuggestionSchema>;

export const StreetSearchResponseSchema = z
  .object({ suggestions: z.array(StreetSuggestionSchema).readonly() })
  .strict();
export type StreetSearchResponse = z.infer<typeof StreetSearchResponseSchema>;
