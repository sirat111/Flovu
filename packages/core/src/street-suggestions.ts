import { sql, type Tx } from '@fluvo/db';
import { normalizeStreetName, type StreetRow } from '@fluvo/schemas';

// Strassenvorschlaege fuer das Adressfeld (AP-034): Strassen aus der gemeinsamen Liste (ADR 0029),
// deren PLZ in einer Lieferzone des aufrufenden Restaurants liegt und deren Name mit dem Getippten
// beginnt. Laeuft im `withTenant`-Kontext des Aufrufers: `streets` selbst hat keine tenant_id, die
// Mandantentrennung kommt aus der RLS auf `delivery_zone_areas` — die Unterabfrage sieht nur die PLZ
// des eigenen Tenants.
//
// Die Liste SCHLAEGT NUR VOR (FA-17). Ob eine Adresse geliefert wird, entscheidet weiter allein
// `resolveDeliveryZone`. Deshalb filtert die Suche nur ueber die PLZ und nicht ueber den Ortsteil
// einer Zone: OSM kennt den Ortsteil nicht ueberall, ein Ortsteil-Filter wuerde gueltige Strassen
// verschlucken.

// Unter zwei Zeichen waere die Treffermenge zu gross, um im Stress zu helfen.
const MIN_PREFIX_LENGTH = 2;
// Klein, weil die Liste unter einem Eingabefeld steht; die Obergrenze schuetzt vor einem
// versehentlich riesigen Limit.
const DEFAULT_LIMIT = 10;
const MAX_LIMIT = 50;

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
  if (normalizedPrefix.length < MIN_PREFIX_LENGTH) return [];
  const boundedLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  // Semi-Join (`in`) statt Join: haben mehrere Zonen dieselbe PLZ, erscheint eine Strasse trotzdem
  // nur einmal — ohne DISTINCT. Die PLZ-Normalform der Zonenseite entspricht deren Unique-Index.
  // Sortiert ueber den Dubletten-Anker, damit gleiche Eingaben stabil gleiche Listen liefern.
  const res = await tx.execute<StreetRow>(sql`
    select s.street, s.city, s.district, s.postal_code
      from streets s
     where s.postal_code_norm in (
             select replace(a.postal_code, ' ', '') from delivery_zone_areas a
           )
       and s.street_norm like ${`${escapeLikePattern(normalizedPrefix)}%`} escape '\\'
     order by s.street_norm, s.postal_code_norm, s.city_norm, s.district_norm
     limit ${boundedLimit}
  `);
  return res.rows;
}
