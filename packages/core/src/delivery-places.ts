import { sql, type Tx } from '@fluvo/db';
import {
  DeliveryPlaceSchema,
  fieldIssuesOf,
  normalizeDistrict,
  normalizePostalCode,
  StreetSuggestionSchema,
  type DeliveryPlace,
  type DeliveryPlaceIssue,
  type DeliveryPlacesResponse,
  type FieldIssue,
  type StreetSuggestion,
} from '@fluvo/schemas';
import type { PublicDeliveryArea } from '@fluvo/schemas/site';
import { isZoneComplete } from './delivery-terms.js';
import { TENANT } from './sql-helpers.js';
import { findStreetSuggestions } from './street-suggestions.js';
import { resolveDeliveryZone, type ZoneCandidate } from './zone-assignment.js';

// Die Lieferzonen zur Auswahl in der Annahme (ADR 0053): je aktive Zone ein Eintrag mit ID, Namen und PLZ. Die Annahme
// schickt die gewaehlte Zone als Adresse (PLZ, Zonenname als Ortsteil); `createOrder` und die Vorschau bestimmen die
// Zone daraus weiter selbst (`resolveDeliveryZone`) — so trifft die Auswahl genau ihre Zone. Angeboten wird
// nur, was dort auch geliefert wird: eine Zone ohne Gebuehr oder Mindestbestellwert, ohne PLZ oder mit einem Namen, der
// auf ihrer PLZ nicht eindeutig ist, steht unter `incomplete` (Pflege-Hinweis nach ADR 0041).

// Feldpfad und Zod-Code einer Fehlpflege — nie der Wert.
export type PlaceIssue = FieldIssue;

// Wozu der Aufrufer Feldpfade bekommt: eine Zone, die die Form der Auswahl verletzt.
export type PlaceNote = {
  readonly zone_id: string;
  readonly problem: Extract<DeliveryPlaceIssue['problem'], 'invalid_entry'>;
};

export interface ListDeliveryPlacesOptions {
  // Fuers Log des Aufrufers: je Fehlpflege die Feldpfade und Codes, nie die Werte.
  readonly onInvalid?: (entry: PlaceNote, issues: readonly PlaceIssue[]) => void;
}

// Der Ort einer Strasse — abgeleitet aus `resolveDeliveryZone`, nicht nachgebaut: die Zone, die das Anlegen fuer diese
// Adresse waehlen wuerde. Teilen sich Zonen die PLZ, ist das nur die Zone, deren Name dem Ortsteil der Strasse gleicht.
// Keine Zone (keine oder mehrdeutige) oder eine, die nicht angeboten wird, heisst: kein Ort. `isOffered` fehlt nur, wo
// jede Zone als angeboten gilt.
export function placeForStreet(
  street: { readonly postal_code: string; readonly district: string | null },
  zones: readonly ZoneCandidate[],
  isOffered: (placeId: string) => boolean = () => true,
): string | null {
  const resolution = resolveDeliveryZone(
    { postal_code: street.postal_code, city_district: street.district },
    zones,
  );
  if (resolution.kind !== 'zone') return null;
  return isOffered(resolution.zone_id) ? resolution.zone_id : null;
}

type ZoneRow = {
  id: string;
  name: string;
  postal_code: string | null;
  delivery_fee_cents: string | number | null;
  min_order_cents: string | number | null;
};

type ZoneStatus =
  | {
      readonly zone: ZoneCandidate;
      readonly offered: true;
      readonly place: DeliveryPlace;
      readonly terms: Pick<PublicDeliveryArea, 'delivery_fee_cents' | 'min_order_cents'>;
    }
  | { readonly zone: ZoneCandidate; readonly offered: false; readonly issue: DeliveryPlaceIssue };

// PLZ und Name so verglichen wie die Zuordnung.
function nameKey(zone: Pick<ZoneCandidate, 'name'>): string {
  return normalizeDistrict(zone.name) ?? '';
}

function postalNameKey(zone: ZoneCandidate): string {
  return `${normalizePostalCode(zone.postal_code ?? '')}\u0000${nameKey(zone)}`;
}

// Alle aktiven Zonen mit ihrem Stand. Die Reihenfolge ist fest (PLZ, Name, ID), damit „die erste von zwei gleichen" in
// Ortsliste und Strassensuche dieselbe ist.
async function readZoneStatuses(
  tx: Tx,
  settings: ListDeliveryPlacesOptions,
): Promise<{ readonly zones: readonly ZoneCandidate[]; readonly statuses: readonly ZoneStatus[] }> {
  const res = await tx.execute<ZoneRow>(sql`
    select id, name, postal_code, delivery_fee_cents, min_order_cents
      from delivery_zones
     where tenant_id = ${TENANT} and archived_at is null
     order by postal_code nulls last, name, id
  `);
  const rows = res.rows.map((row) => ({
    row,
    zone: { zone_id: row.id, name: row.name, postal_code: row.postal_code } satisfies ZoneCandidate,
  }));
  const zones = rows.map((r) => r.zone);
  const twins = new Map<string, number>();
  for (const zone of zones) {
    if (zone.postal_code === null) continue;
    twins.set(postalNameKey(zone), (twins.get(postalNameKey(zone)) ?? 0) + 1);
  }
  const takenNames = new Set<string>();
  const statuses = rows.map(({ row, zone }): ZoneStatus => {
    const leaveOut = (issue: DeliveryPlaceIssue): ZoneStatus => ({ zone, offered: false, issue });
    const id = zone.zone_id;
    if (zone.postal_code === null) {
      return leaveOut({ zone_id: id, problem: 'postal_code_missing' });
    }
    // Zwei Zonen derselben PLZ mit demselben Namen: Die Zuordnung waere mehrdeutig, also keine waehlbar.
    if ((twins.get(postalNameKey(zone)) ?? 0) > 1) {
      return leaveOut({ zone_id: id, problem: 'ambiguous_name' });
    }
    if (!isZoneComplete(row)) {
      return leaveOut({ zone_id: id, problem: 'zone_incomplete' });
    }
    const place = DeliveryPlaceSchema.safeParse({
      zone_id: id,
      name: zone.name,
      postal_code: zone.postal_code,
    });
    if (!place.success) {
      const note = { zone_id: id, problem: 'invalid_entry' } as const;
      settings.onInvalid?.(note, fieldIssuesOf(place.error));
      return leaveOut(note);
    }
    // Die Annahme waehlt beim Namen: Faellt er mit dem einer Zone anderer PLZ zusammen (nur jenseits des
    // Unique-Index moeglich), wird die erste angeboten und jede weitere gemeldet — die Liste kippt nicht.
    if (takenNames.has(nameKey(zone))) return leaveOut({ zone_id: id, problem: 'name_collision' });
    takenNames.add(nameKey(zone));
    return {
      zone,
      offered: true,
      place: place.data,
      // `isZoneComplete` oben: Beide Werte sind gepflegt.
      terms: {
        delivery_fee_cents: Number(row.delivery_fee_cents),
        min_order_cents: Number(row.min_order_cents),
      },
    };
  });
  return { zones, statuses };
}

export async function listDeliveryPlaces(
  tx: Tx,
  settings: ListDeliveryPlacesOptions = {},
): Promise<DeliveryPlacesResponse> {
  const { statuses } = await readZoneStatuses(tx, settings);
  return {
    places: statuses.flatMap((s) => (s.offered ? [s.place] : [])),
    incomplete: statuses.flatMap((s) => (s.offered ? [] : [s.issue])),
  };
}

// Dieselben Zonen in derselben Reihenfolge fuer die Website (ADR 0081 Punkt 4): Name und PLZ mit Gebuehr und
// Mindestbestellwert, ohne Kennung der Zone. Pflege-Hinweise zu ausgelassenen Zonen meldet der Leseweg der Annahme.
export async function listPublicDeliveryAreas(tx: Tx): Promise<readonly PublicDeliveryArea[]> {
  const { statuses } = await readZoneStatuses(tx, {});
  return statuses.flatMap((s) =>
    s.offered ? [{ name: s.place.name, postal_code: s.place.postal_code, ...s.terms }] : [],
  );
}

export interface SuggestDeliveryStreetsOptions {
  // Fuers Log des Aufrufers: je verworfenem Vorschlag die Feldpfade und Codes (keine Werte).
  readonly onInvalid?: (issues: readonly PlaceIssue[]) => void;
  // Hoechstens so viele Strassen (`findStreetSuggestions` begrenzt nach oben); ohne Angabe dessen Vorgabe.
  readonly limit?: number;
}

// Strassenvorschlaege fuer das Adressfeld (`findStreetSuggestions`, nur PLZ des eigenen Gebiets) mit dem Ort (der
// Zone), zu dem die Strasse eindeutig gehoert — sonst `null`, und die Annahme waehlt den Ort selbst. Ein Vorschlag, der
// seine Form verletzt, faellt einzeln heraus und wird dem Aufrufer gemeldet; die Liste kippt nicht.
export async function suggestDeliveryStreets(
  tx: Tx,
  prefix: string,
  settings: SuggestDeliveryStreetsOptions = {},
): Promise<readonly StreetSuggestion[]> {
  const streets = await findStreetSuggestions(tx, prefix, settings.limit);
  if (streets.length === 0) return [];
  const { zones, statuses } = await readZoneStatuses(tx, {});
  const offered = new Set(statuses.filter((s) => s.offered).map((s) => s.zone.zone_id));
  const suggestions: StreetSuggestion[] = [];
  for (const street of streets) {
    const checked = StreetSuggestionSchema.safeParse({
      ...street,
      zone_id: placeForStreet(street, zones, (id) => offered.has(id)),
    });
    if (checked.success) suggestions.push(checked.data);
    else settings.onInvalid?.(fieldIssuesOf(checked.error));
  }
  return suggestions;
}
