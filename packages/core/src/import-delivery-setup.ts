import { sql, type Tx } from '@fluvo/db';
import {
  countDeliverySetupImport,
  DeliveryZonesImportPlanSchema,
  OpeningHoursImportPlanSchema,
  type DeliverySetupImportCounts,
  type DeliveryZonesImportPlan,
  type OpeningHoursImportPlan,
  type PlannedDeliveryZone,
  type PlannedOpeningDay,
  type PlannedOpeningWindow,
} from '@fluvo/schemas';
import { createDeliveryZone, readTenantSettings } from './delivery-zone-commands.js';
import type { Clock, IdSource } from './deps.js';
import { setOpeningDay } from './opening-hours-commands.js';
import { TENANT } from './sql-helpers.js';

// Schreibt geprüfte Pläne für Lieferzonen und Wochen-Öffnungszeiten (plan-delivery-zones-import.ts,
// plan-opening-hours-import.ts) in ein Restaurant ohne aktive Zone und ohne aktives Fenster (ADR 0057, ADR 0053). Nur
// über die Kern-Befehle der Pflege, mit denselben Regeln und Einzelereignissen wie von Hand; ein Sammel-Ereignis gibt
// es nicht. Erst die Zonen in Plan-Reihenfolge, dann die Tage Sonntag bis Samstag. Alles läuft in einem SAVEPOINT der
// hereingereichten Transaktion: Lehnt ein Befehl ab, oder ist es ein Probelauf, wird er zurückgerollt und es bleibt
// nichts. `null` heißt, die Datei fehlte: Ihr Teil wird nicht angefasst. Den Tenant setzt der Aufrufer mit
// `withTenant` (ADR 0020), wie bei jedem Kern-Befehl.
//
// Akteur `system` und Rolle `owner` stehen fest hier, nie aus einer Eingabe: Die Einrichtung ist ein
// Betreiber-Werkzeug, kein Weg für Inhaber oder Annahme (ein Test hält sie aus der API heraus).
//
// Sperren: Der Aufrufer sperrt erst die Karte, dann das Restaurant; hier wird danach die Zeile des Restaurants in
// `tenants` gesperrt, vor der Leer-Prüfung, damit zwei gleichzeitige Einrichtungen nicht beide ein leeres Restaurant
// sehen. `setOpeningDay` sperrt dieselbe Zeile erneut, das ist in derselben Transaktion ohne Wirkung. Gegen eine
// gleichzeitige Pflege von Wochentagen und Ausnahmen wirkt die Sperre unmittelbar, weil diese Befehle dieselbe Zeile
// sperren; gegen ein gleichzeitiges `createDeliveryZone` nur mittelbar: Dessen Insert wartet über den Fremdschlüssel
// auf die gesperrte Zeile in `tenants`.

const ACTOR = 'system';
const ROLE = 'owner';
const WHO = { role: ROLE, actor: ACTOR } as const;

type Refusal<R> = R extends { readonly ok: false; readonly error: infer E } ? E : never;

// Was einer der zwei Kern-Befehle ablehnen kann, unverändert weitergegeben.
export type ImportDeliverySetupStepError =
  | Refusal<Awaited<ReturnType<typeof createDeliveryZone>>>
  | Refusal<Awaited<ReturnType<typeof setOpeningDay>>>;

export type DeliverySetupSource = PlannedDeliveryZone['source'] | PlannedOpeningWindow['source'];

export type ImportDeliverySetupResult =
  | {
      readonly ok: true;
      readonly applied: boolean;
      readonly counts: DeliverySetupImportCounts;
    }
  // Das Restaurant hat schon eine aktive Zone oder ein aktives Fenster.
  | { readonly ok: false; readonly error: 'delivery_setup_not_empty' }
  // Ein Befehl hat abgelehnt; `source` nennt Datei und Zeile des Plans, nie einen Inhalt.
  | {
      readonly ok: false;
      readonly error: ImportDeliverySetupStepError;
      readonly source: DeliverySetupSource;
    };

export interface DeliverySetupImportPlan {
  readonly zones: DeliveryZonesImportPlan | null;
  readonly hours: OpeningHoursImportPlan | null;
}

export interface ImportDeliverySetupOptions {
  // false: Probelauf, am Ende immer zurückgerollt.
  readonly apply: boolean;
}

// Trägt das Ergebnis aus dem SAVEPOINT heraus und rollt ihn dabei zurück.
// Ein ausdrückliches Feld statt einer Parameter-Property: Der Node-Loader der Skripte entfernt nur Typen.
class RollBack {
  readonly result: ImportDeliverySetupResult;
  constructor(result: ImportDeliverySetupResult) {
    this.result = result;
  }
}

const INVARIANT =
  'importDeliverySetup: Plan und Ablehnung passen nicht zusammen (Invariante verletzt)';

function required<T>(value: T | undefined): T {
  if (value === undefined) throw new Error(INVARIANT);
  return value;
}

// Leer heißt: keine aktive Zone und kein aktives Fenster; archivierte zählen nicht, ihre Namen sind frei.
async function deliverySetupIsEmpty(tx: Tx): Promise<boolean> {
  const res = await tx.execute<{ used: boolean }>(sql`
    select exists (select 1 from delivery_zones where tenant_id = ${TENANT} and archived_at is null)
        or exists (select 1 from opening_hours where tenant_id = ${TENANT} and archived_at is null)
       as used
  `);
  return res.rows[0]?.used === false;
}

function refuse(error: ImportDeliverySetupStepError, source: DeliverySetupSource): never {
  throw new RollBack({ ok: false, error, source });
}

async function writeZone(tx: Tx, zone: PlannedDeliveryZone, deps: IdSource): Promise<void> {
  const created = await createDeliveryZone(
    tx,
    {
      ...WHO,
      name: zone.name,
      postal_code: zone.postal_code,
      min_order_cents: zone.min_order_cents,
      delivery_fee_cents: zone.delivery_fee_cents,
      delivery_time_minutes: zone.delivery_time_minutes,
    },
    deps,
  );
  if (!created.ok) refuse(created.error, zone.source);
}

// Ein Ruhetag wird nicht gesetzt: Das Restaurant hat ohnehin kein aktives Fenster, und ein Befehl ohne Änderung
// schriebe nichts.
async function writeDay(tx: Tx, day: PlannedOpeningDay, deps: Clock & IdSource): Promise<void> {
  if (day.windows.length === 0) return;
  const result = await setOpeningDay(
    tx,
    {
      ...WHO,
      weekday: day.weekday,
      windows: day.windows.map((w) => ({ open: w.open, close: w.close })),
    },
    deps,
  );
  if (result.ok) return;
  // Ein ungültiges Fenster zeigt auf seine eigene Zeile, jede andere Ablehnung auf die erste Zeile des Tages.
  const index = result.error === 'invalid_windows' ? required(result.windows[0]).index : 0;
  refuse(result.error, required(day.windows[index]).source);
}

async function writePlan(
  tx: Tx,
  zones: DeliveryZonesImportPlan | null,
  hours: OpeningHoursImportPlan | null,
  deps: Clock & IdSource,
): Promise<ImportDeliverySetupResult | undefined> {
  await readTenantSettings(tx, true);
  if (!(await deliverySetupIsEmpty(tx))) return { ok: false, error: 'delivery_setup_not_empty' };

  for (const zone of zones?.zones ?? []) await writeZone(tx, zone, deps);
  for (const day of hours?.days ?? []) await writeDay(tx, day, deps);
  return undefined;
}

export async function importDeliverySetup(
  tx: Tx,
  plan: DeliverySetupImportPlan,
  deps: Clock & IdSource,
  options: ImportDeliverySetupOptions,
): Promise<ImportDeliverySetupResult> {
  // Die Pläne kommen vom Betreiber-Werkzeug; passen sie nicht zur Form, ist das ein Programmfehler, und es wird
  // nichts geschrieben.
  const zones = plan.zones === null ? null : DeliveryZonesImportPlanSchema.parse(plan.zones);
  const hours = plan.hours === null ? null : OpeningHoursImportPlanSchema.parse(plan.hours);
  const counts = countDeliverySetupImport(zones, hours);
  // Fehlen beide Dateien, gibt es nichts zu prüfen und nichts zu schreiben.
  if (zones === null && hours === null) return { ok: true, applied: false, counts };

  try {
    await tx.transaction(async (sp) => {
      const refused = await writePlan(sp, zones, hours, deps);
      if (refused !== undefined) throw new RollBack(refused);
      if (!options.apply) throw new RollBack({ ok: true, applied: false, counts });
    });
  } catch (error) {
    if (error instanceof RollBack) return error.result;
    throw error;
  }
  return { ok: true, applied: true, counts };
}
