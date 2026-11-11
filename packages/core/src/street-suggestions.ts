import { sql, type Tx } from '@fluvo/db';
import { MIN_STREET_PREFIX_LENGTH, normalizeStreetName, type StreetRow } from '@fluvo/schemas';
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
  if (normalizedPrefix.length < MIN_STREET_PREFIX_LENGTH) return [];
  const boundedLimit = Number.isFinite(limit)
    ? Math.min(Math.max(Math.trunc(limit), 1), MAX_LIMIT)
    : DEFAULT_LIMIT;

  // Semi-Join (`in`) statt Join: haben mehrere Zonen dieselbe PLZ, erscheint eine Strasse trotzdem
  // nur einmal — ohne DISTINCT. Die PLZ-Normalform der Zonenseite entspricht der der Strassenliste.
  // Sortiert ueber den Dubletten-Anker, damit gleiche Eingaben stabil gleiche Listen liefern.
  const res = await tx.execute<StreetRow>(sql`
    select s.street, s.city, s.district, s.postal_code
      from streets s
     where s.postal_code_norm in (
             select replace(z.postal_code, ' ', '') from delivery_zones z
              where z.tenant_id = ${TENANT} and z.archived_at is null and z.postal_code is not null
           )
       and s.street_norm like ${`${escapeLikePattern(normalizedPrefix)}%`} escape '\\'
     order by s.street_norm, s.postal_code_norm, s.city_norm, s.district_norm
     limit ${boundedLimit}
  `);
  return res.rows;
}
