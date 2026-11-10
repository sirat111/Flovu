import { z } from 'zod';
import {
  DeliveryZoneAreaSchema,
  MAX_DISTRICT_LENGTH,
  MAX_POSTAL_CODE_LENGTH,
  normalizeDistrict,
} from '../delivery-zone.js';
import { MAX_LOCALITY_LENGTH, NO_CONTROL_OR_FORMAT_CHARS, StreetRowSchema } from '../street.js';
import { StoredIdSchema } from './read-shared.js';

// Lesewege der Annahme fuer die Lieferadresse: die Orte des eigenen Liefergebiets
// (`GET /delivery-places`) und Strassenvorschlaege (`POST /streets/search`). Ein Ort ist nur Hilfe fuer
// die Oberflaeche — welche Zone gilt, bestimmen Anlegen und Vorschau weiter ueber PLZ und Ortsteil.
// Seit ADR 0053 ist jeder Ort eine Lieferzone: `place_id` = `zone_id`, Ortsteil und Name = Zonenname, PLZ der Zone.
// Die Annahme schickt den Ort als Adresse (PLZ, Zonenname als Ortsteil) und trifft damit genau diese Zone.

// --- Orte ------------------------------------------------------------------------------------------

// Gleiche Leerzeichen-Regel wie die Zuordnung (`normalizePostalCode` entfernt jede Art) und die
// Datenbank (entfernt nur das einfache Leerzeichen): eine PLZ mit anderen Leerzeichen wuerde von beiden
// verschieden verglichen und wird deshalb nicht angeboten.
const OTHER_WHITESPACE = /[^\S ]/u;

// Der laengste ableitbare Name: Ort der Strassenliste oder Ortsteil mit PLZ-Zusatz „<Name> (<PLZ>)".
// „PLZ <plz>" bleibt darunter.
export const MAX_PLACE_DISPLAY_NAME_LENGTH =
  Math.max(MAX_LOCALITY_LENGTH, MAX_DISTRICT_LENGTH) +
  ' ('.length +
  MAX_POSTAL_CODE_LENGTH +
  ')'.length;

// Fuer die Zone zaehlen nur `postal_code` und `district` des Ortes; die Oberflaeche schickt nie den
// Ortsteil eines Strassenvorschlags.
export const DeliveryPlaceSchema = z
  .object({
    // ID der Zone (frueher des Gebiets in `delivery_zone_areas`).
    place_id: StoredIdSchema,
    zone_id: StoredIdSchema,
    postal_code: DeliveryZoneAreaSchema.shape.postal_code
      .regex(NO_CONTROL_OR_FORMAT_CHARS)
      .refine((postal) => !OTHER_WHITESPACE.test(postal), {
        message: 'postal code with other whitespace than plain blanks',
      })
      // Das Anlegen lehnt sie ab, also darf die Annahme sie nicht auswaehlen koennen.
      .refine((postal) => postal.trim() !== '', { message: 'postal code of blanks only' }),
    // Der Zonenname; `null` bleibt fuer die Form erlaubt (frueher: Gebiet der ganzen PLZ).
    district: DeliveryZoneAreaSchema.shape.district
      .unwrap()
      .regex(NO_CONTROL_OR_FORMAT_CHARS)
      .nullable(),
    // Der Zonenname. Unsichtbare Zeichen werden wie beim Ortsteil abgelehnt, nicht still entfernt.
    display_name: z
      .string()
      .min(1)
      .max(MAX_PLACE_DISPLAY_NAME_LENGTH)
      .regex(NO_CONTROL_OR_FORMAT_CHARS),
  })
  .strict();
export type DeliveryPlace = z.infer<typeof DeliveryPlaceSchema>;

// Fehlpflege kippt die Liste nicht: eine Zone, die sich nicht anbieten laesst, steht nur mit ID und Grund hier.
//  - `ambiguous_area`: zwei Zonen derselben PLZ mit demselben normalisierten Namen — weder verschwiegen noch
//    waehlbar (der Unique-Index vergleicht ohne NFC);
//  - `duplicate_area`: entsteht nicht mehr (frueher derselbe Ort zweimal in einer Zone), bleibt fuer die Form;
//  - `invalid_area`: eine Zone, die ihre Form als Ort verletzt;
//  - `name_collision`: der Name faellt mit dem einer Zone anderer PLZ zusammen (nur jenseits des Unique-Index
//    moeglich) — die erste wird angeboten, die weiteren hier gemeldet;
//  - `zone_incomplete`: die Zone hat keine Gebuehr oder keinen Mindestbestellwert und liefert nicht;
//  - `postal_code_missing`: die Zone hat keine PLZ (Altbestand vor ADR 0053) und trifft keine Adresse.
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
  z
    .object({
      place_id: StoredIdSchema,
      zone_id: StoredIdSchema,
      problem: z.literal('postal_code_missing'),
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

// Strasse aus der gemeinsamen Liste mit dem Ort (der Zone) des eigenen Liefergebiets, zu dem sie eindeutig
// gehoert — sonst `null` (die Annahme waehlt den Ort dann selbst). Teilen sich Zonen die PLZ, gehoert die Strasse
// nur zu einer, wenn ihr Ortsteil gleich dem Zonennamen ist (ADR 0053).
// Vertrag mit der Ortsliste: Die Suche nennt nur Zonen, die die Ortsliste anbietet. Zwischen zwei Lesungen kann
// sich das aendern; fehlt eine `place_id` in `GET /delivery-places`, behandelt die Oberflaeche sie wie `null`.
export const StreetSuggestionSchema = StreetRowSchema.extend({
  place_id: StoredIdSchema.nullable(),
}).strict();
export type StreetSuggestion = z.infer<typeof StreetSuggestionSchema>;

export const StreetSearchResponseSchema = z
  .object({ suggestions: z.array(StreetSuggestionSchema).readonly() })
  .strict();
export type StreetSearchResponse = z.infer<typeof StreetSearchResponseSchema>;
