import { sql, type Tx } from '@fluvo/db';
import {
  DeliveryPlaceSchema,
  fieldIssuesOf,
  normalizeDistrict,
  normalizePostalCode,
  StreetRowSchema,
  StreetSuggestionSchema,
  type DeliveryPlace,
  type DeliveryPlaceIssue,
  type DeliveryPlacesResponse,
  type FieldIssue,
  type StreetSuggestion,
} from '@fluvo/schemas';
import { isZoneComplete } from './delivery-terms.js';
import { findStreetSuggestions } from './street-suggestions.js';
import { resolveDeliveryZone } from './zone-assignment.js';

// Orte des Liefergebiets fuer die Annahme: jedes eigene Gebiet (`delivery_zone_areas`) mit einem
// abgeleiteten Anzeigenamen, ohne eigene Spalte. Ein Ort ist nur Hilfe fuer die Oberflaeche — welche
// Zone gilt, bestimmen `createOrder` und die Vorschau weiter ueber PLZ und Ortsteil
// (`resolveDeliveryZone`). PLZ und Ortsteil werden genau wie dort verglichen (dieselbe Normalisierung).
// Angeboten wird nur, was dort auch geliefert wird: ein Ort einer Zone ohne Gebuehr oder
// Mindestbestellwert steht unter `incomplete` (dieselbe Regel wie `delivery_unavailable`).

export type PlaceArea = Pick<DeliveryPlace, 'place_id' | 'zone_id' | 'postal_code' | 'district'>;

// Feldpfad und Zod-Code einer Fehlpflege — nie der Wert.
export type PlaceIssue = FieldIssue;

function placeKey(area: Pick<PlaceArea, 'postal_code' | 'district'>): string {
  return `${normalizePostalCode(area.postal_code)}\u0000${normalizeDistrict(area.district) ?? ''}`;
}

function baseName(area: PlaceArea, towns: readonly string[]): string {
  if (area.district !== null && normalizeDistrict(area.district) !== null) {
    return area.district.trim();
  }
  const distinct = new Map<string, string>();
  for (const town of towns) {
    const key = normalizeDistrict(town);
    if (key !== null && !distinct.has(key)) distinct.set(key, town.trim());
  }
  const [only, ...more] = distinct.values();
  return only !== undefined && more.length === 0 ? only : `PLZ ${area.postal_code}`;
}

function repeated(names: ReadonlyMap<string, string>): Set<string> {
  const counts = new Map<string, number>();
  for (const name of names.values()) {
    const key = normalizeDistrict(name) ?? '';
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return new Set([...counts].filter(([, n]) => n > 1).map(([key]) => key));
}

// Anzeigenamen der angebotenen Orte: Ortsteil; ein Gebiet der ganzen PLZ heisst nach dem einen Ort,
// den die Strassenliste fuer diese PLZ kennt, sonst „PLZ <plz>". Jeder Name, der mehrfach vorkommt,
// bekommt die PLZ dazu („Teststadt (99901)"); faellt danach noch ein Name zusammen (Ort der ganzen PLZ
// gleich einem Ortsteil derselben PLZ), heisst das Gebiet der ganzen PLZ „PLZ <plz>". So ist jeder
// Name eindeutig, solange je PLZ und Ortsteil nur ein Ort angeboten wird.
export function placeDisplayNames(
  areas: readonly PlaceArea[],
  townsOf: (postalCode: string) => readonly string[],
): ReadonlyMap<string, string> {
  const names = new Map(areas.map((a) => [a.place_id, baseName(a, townsOf(a.postal_code))]));
  const twice = repeated(names);
  for (const area of areas) {
    const name = names.get(area.place_id) ?? '';
    if (twice.has(normalizeDistrict(name) ?? '')) {
      names.set(area.place_id, `${name} (${area.postal_code})`);
    }
  }
  const stillTwice = repeated(names);
  for (const area of areas) {
    const name = names.get(area.place_id) ?? '';
    if (
      stillTwice.has(normalizeDistrict(name) ?? '') &&
      normalizeDistrict(area.district) === null
    ) {
      names.set(area.place_id, `PLZ ${area.postal_code}`);
    }
  }
  return names;
}

// Der Ort einer Strasse — abgeleitet aus `resolveDeliveryZone`, nicht nachgebaut: erst die Zone, die
// das Anlegen fuer diese Adresse waehlen wuerde, dann das Gebiet dieser Zone, das sie getroffen hat.
// Keine Zone (keine oder mehrdeutige) heisst: kein Ort. Steht dasselbe Gebiet mehrfach in der Zone,
// gilt das erste angebotene — dasselbe, das auch die Ortsliste waehlt. Die Ortsliste kann dieses Gebiet
// danach noch wegen seines Namens auslassen (`name_collision`, `invalid_area`); der Vertrag dazu steht
// bei `StreetSuggestionSchema`. `isOffered` fehlt nur, wo jedes Gebiet als angeboten gilt.
export function placeForStreet(
  street: { readonly postal_code: string; readonly district: string | null },
  areas: readonly PlaceArea[],
  isOffered: (placeId: string) => boolean = () => true,
): string | null {
  const resolution = resolveDeliveryZone(
    { postal_code: street.postal_code, city_district: street.district },
    areas,
  );
  if (resolution.kind !== 'zone') return null;
  const postalCode = normalizePostalCode(street.postal_code);
  const district = normalizeDistrict(street.district);
  const inZone = areas.filter(
    (a) => a.zone_id === resolution.zone_id && normalizePostalCode(a.postal_code) === postalCode,
  );
  const byDistrict = inZone.filter(
    (a) => district !== null && normalizeDistrict(a.district) === district,
  );
  const hit =
    byDistrict.length > 0
      ? byDistrict
      : inZone.filter((a) => normalizeDistrict(a.district) === null);
  return hit.find((a) => isOffered(a.place_id))?.place_id ?? null;
}

type AreaRow = {
  id: string;
  zone_id: string;
  postal_code: string;
  district: string | null;
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
};
type TownRow = { postal_code_norm: string; city: string };

type AreaStatus =
  | { readonly area: PlaceArea; readonly offered: true }
  | { readonly area: PlaceArea; readonly offered: false; readonly issue: DeliveryPlaceIssue };

// Ein Gebiet ohne Anzeigename auf seine Form pruefen: die Strassensuche braucht nur, ob ein Ort
// angeboten wird, nicht seinen Namen.
const PlaceFormSchema = DeliveryPlaceSchema.omit({ display_name: true });

// Ein Ort der Strassenliste in derselben Form wie beim Import.
const TownSchema = StreetRowSchema.pick({ city: true });

// Wozu der Aufrufer Feldpfade bekommt: ein ausgelassenes Gebiet (`invalid_area`) oder ein Gebiet der
// ganzen PLZ, dessen Ort aus der Strassenliste seine Form verletzt — es bleibt waehlbar und heisst
// „PLZ <plz>" (`invalid_town`).
export type PlaceNote = {
  readonly place_id: string;
  readonly problem: Extract<DeliveryPlaceIssue['problem'], 'invalid_area'> | 'invalid_town';
};

export interface ListDeliveryPlacesOptions {
  // Fuers Log des Aufrufers: je Fehlpflege die Feldpfade und Codes, nie die Werte.
  readonly onInvalid?: (entry: PlaceNote, issues: readonly PlaceIssue[]) => void;
}

// Alle Gebiete mit ihrem Stand. Die Reihenfolge ist fest (PLZ, Ortsteil, ID), damit „das erste von
// zwei gleichen" in Ortsliste und Strassensuche dasselbe ist.
async function readAreaStatuses(
  tx: Tx,
  settings: ListDeliveryPlacesOptions,
): Promise<{ readonly areas: readonly PlaceArea[]; readonly statuses: readonly AreaStatus[] }> {
  const res = await tx.execute<AreaRow>(sql`
    select a.id, a.zone_id, a.postal_code, a.district, z.delivery_fee_cents, z.min_order_cents
      from delivery_zone_areas a
      join delivery_zones z on z.id = a.zone_id and z.tenant_id = a.tenant_id
     where a.archived_at is null
     order by a.postal_code, a.district nulls first, a.id
  `);
  const rows = res.rows.map((row) => ({
    row,
    area: {
      place_id: row.id,
      zone_id: row.zone_id,
      postal_code: row.postal_code,
      // Ein leerer Ortsteil gilt wie bei der Zuordnung als ganze PLZ.
      district: normalizeDistrict(row.district) === null ? null : row.district,
    } satisfies PlaceArea,
  }));
  const areas: PlaceArea[] = rows.map((r) => r.area);
  const zonesByKey = new Map<string, Set<string>>();
  for (const area of areas) {
    const zones = zonesByKey.get(placeKey(area)) ?? new Set<string>();
    zones.add(area.zone_id);
    zonesByKey.set(placeKey(area), zones);
  }
  const offeredKeys = new Set<string>();
  const statuses = rows.map(({ row, area }): AreaStatus => {
    const key = placeKey(area);
    const leaveOut = (issue: DeliveryPlaceIssue): AreaStatus => ({ area, offered: false, issue });
    if ((zonesByKey.get(key)?.size ?? 0) > 1) {
      return leaveOut({ place_id: area.place_id, problem: 'ambiguous_area' });
    }
    if (!isZoneComplete(row)) {
      return leaveOut({
        place_id: area.place_id,
        zone_id: area.zone_id,
        problem: 'zone_incomplete',
      });
    }
    if (offeredKeys.has(key))
      return leaveOut({ place_id: area.place_id, problem: 'duplicate_area' });
    const form = PlaceFormSchema.safeParse(area);
    if (!form.success) {
      const note = { place_id: area.place_id, problem: 'invalid_area' } as const;
      settings.onInvalid?.(note, fieldIssuesOf(form.error));
      return leaveOut(note);
    }
    offeredKeys.add(key);
    return { area, offered: true };
  });
  return { areas, statuses };
}

// Orte je PLZ: die gueltigen in fester Reihenfolge, dazu Feldpfade und Codes der ungueltigen (je Art
// einmal, ohne Werte).
function townsByPostalCode(
  rows: readonly TownRow[],
): ReadonlyMap<string, { readonly valid: string[]; readonly issues: PlaceIssue[] }> {
  const towns = new Map<string, { valid: string[]; issues: PlaceIssue[] }>();
  // Stabile Reihenfolge, unabhaengig von der Abfrage.
  const sorted = [...rows].sort((a, b) => (a.city < b.city ? -1 : a.city > b.city ? 1 : 0));
  for (const row of sorted) {
    const entry = towns.get(row.postal_code_norm) ?? { valid: [], issues: [] };
    const checked = TownSchema.safeParse({ city: row.city });
    if (checked.success) {
      entry.valid.push(row.city);
    } else {
      for (const issue of fieldIssuesOf(checked.error)) {
        if (!entry.issues.some((i) => i.path === issue.path && i.code === issue.code)) {
          entry.issues.push(issue);
        }
      }
    }
    towns.set(row.postal_code_norm, entry);
  }
  return towns;
}

export async function listDeliveryPlaces(
  tx: Tx,
  settings: ListDeliveryPlacesOptions = {},
): Promise<DeliveryPlacesResponse> {
  const { statuses } = await readAreaStatuses(tx, settings);
  if (statuses.length === 0) return { places: [], incomplete: [] };
  // Orte je PLZ aus der gemeinsamen Strassenliste (ohne tenant_id, ADR 0029). Die PLZ-Menge kommt nur
  // aus den eigenen, per RLS geschuetzten Gebieten.
  const townsRes = await tx.execute<TownRow>(sql`
    select distinct s.postal_code_norm, s.city
      from streets s
     where s.city is not null
       and s.postal_code_norm in (
             select replace(a.postal_code, ' ', '') from delivery_zone_areas a
              where a.archived_at is null
           )
  `);
  const towns = townsByPostalCode(townsRes.rows);

  const offered = statuses.filter((s) => s.offered).map((s) => s.area);
  // Die Strassenliste ist gemeinsam (ADR 0029): ein kaputter Ort darf dem Restaurant keine PLZ nehmen,
  // die es selbst nicht reparieren kann. Hat eine PLZ einen ungueltigen Ort, heisst ihr Gebiet
  // „PLZ <plz>" — der ungueltige wird nicht still weggelassen, sonst gaelte ein uebriger gueltiger
  // faelschlich als „der eine Ort".
  const names = placeDisplayNames(offered, (postal) => {
    const entry = towns.get(normalizePostalCode(postal));
    return entry === undefined || entry.issues.length > 0 ? [] : entry.valid;
  });
  for (const area of offered) {
    const issues = towns.get(normalizePostalCode(area.postal_code))?.issues ?? [];
    if (area.district === null && issues.length > 0) {
      settings.onInvalid?.({ place_id: area.place_id, problem: 'invalid_town' }, issues);
    }
  }
  const places: DeliveryPlace[] = [];
  const incomplete = statuses.flatMap((s) => (s.offered ? [] : [s.issue]));
  // Faellt ein Name auch mit PLZ-Zusatz noch zusammen (ein Ortsteil heisst selbst „X (12345)"), wird
  // der erste angeboten und jeder weitere einzeln gemeldet — die Liste kippt nicht. Die Pruefung des
  // fertigen Namens ist das zweite Netz hinter der Pruefung der Orte.
  const taken = new Set<string>();
  for (const area of offered) {
    const display_name = names.get(area.place_id) ?? `PLZ ${area.postal_code}`;
    const place = DeliveryPlaceSchema.safeParse({ ...area, display_name });
    if (!place.success) {
      const note = { place_id: area.place_id, problem: 'invalid_area' } as const;
      settings.onInvalid?.(note, fieldIssuesOf(place.error));
      incomplete.push(note);
      continue;
    }
    const key = normalizeDistrict(display_name) ?? '';
    if (taken.has(key)) {
      incomplete.push({ place_id: area.place_id, problem: 'name_collision' });
      continue;
    }
    taken.add(key);
    places.push(place.data);
  }
  return { places, incomplete };
}

export interface SuggestDeliveryStreetsOptions {
  // Fuers Log des Aufrufers: je verworfenem Vorschlag die Feldpfade und Codes (keine Werte).
  readonly onInvalid?: (issues: readonly PlaceIssue[]) => void;
}

// Strassenvorschlaege fuer das Adressfeld (`findStreetSuggestions`, nur PLZ des eigenen Gebiets) mit dem
// Ort, zu dem die Strasse eindeutig gehoert — sonst `null`, und die Annahme waehlt den Ort selbst.
// Je Tastendruck nur Gebiete und ihr Stand, keine Ortsnamen aus der Strassenliste. Ein Vorschlag, der
// seine Form verletzt, faellt einzeln heraus und wird dem Aufrufer gemeldet; die Liste kippt nicht.
export async function suggestDeliveryStreets(
  tx: Tx,
  prefix: string,
  settings: SuggestDeliveryStreetsOptions = {},
): Promise<readonly StreetSuggestion[]> {
  const streets = await findStreetSuggestions(tx, prefix);
  if (streets.length === 0) return [];
  const { areas, statuses } = await readAreaStatuses(tx, {});
  const offered = new Set(statuses.filter((s) => s.offered).map((s) => s.area.place_id));
  const suggestions: StreetSuggestion[] = [];
  for (const street of streets) {
    const checked = StreetSuggestionSchema.safeParse({
      ...street,
      place_id: placeForStreet(street, areas, (id) => offered.has(id)),
    });
    if (checked.success) suggestions.push(checked.data);
    else settings.onInvalid?.(fieldIssuesOf(checked.error));
  }
  return suggestions;
}
