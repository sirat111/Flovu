import { sql, type Tx } from '@fluvo/db';
import {
  MIN_STREET_PREFIX_LENGTH,
  normalizeStreetName,
  uniquePostalCodes,
  type StreetRow,
} from '@fluvo/schemas';
import { TENANT } from './sql-helpers.js';

// Strassenvorschlaege fuer das Adressfeld: Strassen aus der gemeinsamen Liste (ADR 0029),
// deren PLZ in einer Lieferzone des aufrufenden Restaurants liegt und deren Name mit dem Getippten
// beginnt. Laeuft im `withTenant`-Kontext des Aufrufers: `streets` selbst hat keine tenant_id, die
// Mandantentrennung kommt aus der RLS auf `delivery_zones` und zusaetzlich aus der Bindung an den Tenant der Sitzung —
// die Unterabfrage sieht nur die PLZ des eigenen Tenants (ADR 0029, ADR 0053).
//
// Die Liste SCHLAEGT NUR VOR (FA-17). Ob eine Adresse geliefert wird, entscheidet weiter allein
// `resolveDeliveryZone`. Deshalb filtert die Suche nur ueber die PLZ und nicht ueber den Namen der
// Zone: OSM kennt den Ortsteil nicht ueberall, ein Ortsteil-Filter wuerde gueltige Strassen
// verschlucken.

// Klein, weil die Liste unter einem Eingabefeld steht; die Obergrenze schuetzt vor einem
// versehentlich riesigen Limit.
const DEFAULT_LIMIT = 10;
export const MAX_STREET_SUGGESTIONS = 50;

// Ein SQL-Baustein; `drizzle-orm` importiert der Kern nicht direkt (ADR 0020).
type SqlFragment = ReturnType<typeof sql>;

// Die PLZ-Spalte einer Zone, verglichen mit `streets.postal_code_norm` (geschrieben mit `normalizePostalCode`: NFC,
// jede Art Leerraum raus). Das SQL entfernt nur das einfache Leerzeichen. Das traegt, weil die Strassenliste nur
// Ziffern und einfache Leerzeichen zulaesst (`StreetRowSchema`) und eine Zonen-PLZ beim Speichern keinen anderen
// Leerraum haben darf (`ZonePostalCodeSchema`); fuer Ziffern aendert NFC nichts. Eine Stelle fuer Suche,
// Zonen-Pruefung des Imports und das Merkmal `has_streets` der Pflege-Seite: Wichen sie ab, meldete die Pflege-Seite
// Strassen, die die Annahme nicht vorschlaegt. Die Spalte kommt herein, damit kein Aufrufer an einem Alias haengt.
export function zonePostalCodeNorm(postalCodeColumn: SqlFragment): SqlFragment {
  return sql`replace(${postalCodeColumn}, ' ', '')`;
}

// Die PLZ, fuer die das Restaurant der Sitzung Strassen vorgeschlagen bekommt: die seiner aktiven Zonen.
const ACTIVE_ZONE_POSTAL_CODES = sql`
  select ${zonePostalCodeNorm(sql`z.postal_code`)} as postal_code_norm from delivery_zones z
   where z.tenant_id = ${TENANT} and z.archived_at is null and z.postal_code is not null`;

// `like` behandelt % und _ als Platzhalter; aus dem Getippten muessen sie woertlich gelten.
function escapeLikePattern(value: string): string {
  return value.replace(/[\\%_]/g, (ch) => `\\${ch}`);
}

export async function findStreetSuggestions(
  tx: Tx,
  prefix: string,
  limit: number = DEFAULT_LIMIT,
): Promise<readonly StreetRow[]> {
  const normalizedPrefix = normalizeStreetName(prefix);
  if (normalizedPrefix.length < MIN_STREET_PREFIX_LENGTH) return [];
  const boundedLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.trunc(limit), 1), MAX_STREET_SUGGESTIONS)
    : DEFAULT_LIMIT;

  // Semi-Join (`in`) statt Join: haben mehrere Zonen dieselbe PLZ, erscheint eine Strasse trotzdem
  // nur einmal — ohne DISTINCT. Die PLZ-Normalform der Zonenseite entspricht der der Strassenliste.
  // Sortiert ueber den Dubletten-Anker, damit gleiche Eingaben stabil gleiche Listen liefern.
  const res = await tx.execute<StreetRow>(sql`
    select s.street, s.city, s.district, s.postal_code
      from streets s
     where s.postal_code_norm in (${ACTIVE_ZONE_POSTAL_CODES})
       and s.street_norm like ${`${escapeLikePattern(normalizedPrefix)}%`} escape '\\'
     order by s.street_norm, s.postal_code_norm, s.city_norm, s.district_norm
     limit ${boundedLimit}
  `);
  return res.rows;
}

// Die PLZ aus `postalCodes`, fuer die das Restaurant der Sitzung keine aktive Zone hat — fuer sie schlaegt
// `findStreetSuggestions` nie eine Strasse vor. Fuer den Betreiber nach dem Einspielen einer Strassenliste. Laeuft
// im `withTenant`-Kontext: Zonen eines anderen Restaurants zaehlen nie. Ergebnis in Normalform, ohne Doppel,
// aufsteigend.
export async function postalCodesWithoutZone(
  tx: Tx,
  postalCodes: readonly string[],
): Promise<readonly string[]> {
  const wanted = uniquePostalCodes(postalCodes);
  if (wanted.length === 0) return [];
  // Ein Restaurant hat wenige Zonen; sie zu lesen ist billiger und einfacher als die Liste als Parameter zu senden.
  const res = await tx.execute<{ postal_code_norm: string }>(ACTIVE_ZONE_POSTAL_CODES);
  const covered = new Set(res.rows.map((row) => row.postal_code_norm));
  return wanted.filter((code) => !covered.has(code));
}
