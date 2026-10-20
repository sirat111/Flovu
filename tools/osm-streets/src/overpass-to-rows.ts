import { normalizePostalCode, normalizeStreetName, type StreetRow } from '@fluvo/schemas';

// Reine Umwandlung Overpass-Elemente → Zeilen der Strassenliste (ADR 0029, „Weg A ∪ B"). Lebt im
// Werkzeug und nicht im Kern, weil OSM-Tag-Wissen Wissen ueber eine Datenquelle ist (Regel 10
// sinngemaess): der Server kennt nur das neutrale CSV-Format.
//
//  - Weg A: benannte Wege mit adress-tauglicher `highway`-Art — findet fast alles, auch Strassen ohne
//    gepflegte Hausadressen, aber ohne Ort/Ortsteil.
//  - Weg B: Elemente mit `addr:street` und passender `addr:postcode` — liefert Ort (`addr:city`) und,
//    wo gepflegt, Ortsteil (`addr:suburb`).
// Beide zusammen ergeben eine Zeile je Strasse und Ort/Ortsteil; Ort/Ortsteil kommen aus B.

export interface OverpassElement {
  readonly type: string;
  readonly tags?: Readonly<Record<string, string>> | undefined;
}

// Nur Arten, an denen Hausadressen liegen. Fuss-, Feld-, Zufahrtswege und Bahnsteige tragen Namen,
// sind aber keine Lieferadresse.
const ADDRESSABLE_HIGHWAYS = new Set([
  'motorway',
  'trunk',
  'primary',
  'secondary',
  'tertiary',
  'unclassified',
  'residential',
  'living_street',
  'pedestrian',
  'road',
]);

interface Locality {
  readonly city: string | null;
  readonly district: string | null;
}

interface StreetEntry {
  // Name aus Weg A hat Vorrang: der Wegname ist die gepflegte Schreibweise, `addr:street` ist oft
  // abgekuerzt („Caroline-Michaelis-Str.").
  nameFromWay: string | null;
  nameFromAddress: string | null;
  readonly localities: Map<string, Locality>;
}

function nonEmpty(value: string | undefined): string | null {
  const trimmed = value?.trim();
  return trimmed === undefined || trimmed.length === 0 ? null : trimmed;
}

function localityKey(locality: Locality): string {
  return JSON.stringify([locality.city, locality.district]);
}

// Eine Angabe ohne Ortsteil (oder ohne Ort) ist ueberfluessig, wenn dieselbe Strasse mit genauerer
// Angabe vorliegt — sonst erschiene „Hauptstraße, Berlin" neben „Hauptstraße, Berlin, Mitte".
function isCoveredBy(a: Locality, b: Locality): boolean {
  if (a === b) return false;
  const cityCovered = a.city === null || a.city === b.city;
  const districtCovered = a.district === null || a.district === b.district;
  return cityCovered && districtCovered;
}

export function overpassElementsToStreetRows(
  elements: readonly OverpassElement[],
  postalCode: string,
): readonly StreetRow[] {
  const queriedPostalCode = normalizePostalCode(postalCode);
  const byStreet = new Map<string, StreetEntry>();

  function entryFor(name: string): StreetEntry {
    const key = normalizeStreetName(name);
    let entry = byStreet.get(key);
    if (entry === undefined) {
      entry = { nameFromWay: null, nameFromAddress: null, localities: new Map() };
      byStreet.set(key, entry);
    }
    return entry;
  }

  for (const element of elements) {
    const tags = element.tags ?? {};
    const wayName = nonEmpty(tags['name']);
    const highway = tags['highway'];
    if (
      element.type === 'way' &&
      wayName !== null &&
      highway !== undefined &&
      ADDRESSABLE_HIGHWAYS.has(highway)
    ) {
      const entry = entryFor(wayName);
      entry.nameFromWay ??= wayName;
    }

    const addressStreet = nonEmpty(tags['addr:street']);
    const addressPostalCode = nonEmpty(tags['addr:postcode']);
    // Nur Adressen der abgefragten PLZ: Grenzstrassen sollen je PLZ mit der richtigen PLZ erscheinen.
    if (
      addressStreet !== null &&
      addressPostalCode !== null &&
      normalizePostalCode(addressPostalCode) === queriedPostalCode
    ) {
      const entry = entryFor(addressStreet);
      entry.nameFromAddress ??= addressStreet;
      const locality: Locality = {
        city: nonEmpty(tags['addr:city']),
        district: nonEmpty(tags['addr:suburb']),
      };
      entry.localities.set(localityKey(locality), locality);
    }
  }

  const rows: StreetRow[] = [];
  for (const entry of byStreet.values()) {
    const street = entry.nameFromWay ?? entry.nameFromAddress;
    if (street === null) continue;
    const all = [...entry.localities.values()];
    const specific = all.filter((a) => !all.some((b) => isCoveredBy(a, b)));
    const localities = specific.length > 0 ? specific : [{ city: null, district: null }];
    for (const locality of localities) {
      rows.push({
        street,
        city: locality.city,
        district: locality.district,
        postal_code: queriedPostalCode,
      });
    }
  }
  // Feste Reihenfolge, damit zwei Laeufe auf demselben Stand dieselbe Datei ergeben.
  return rows.sort(
    (x, y) =>
      x.street.localeCompare(y.street, 'de-DE') ||
      (x.city ?? '').localeCompare(y.city ?? '', 'de-DE') ||
      (x.district ?? '').localeCompare(y.district ?? '', 'de-DE'),
  );
}
