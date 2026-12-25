import { sql, type Tx } from '@fluvo/db';
import type { OpeningNow, OpeningState } from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import {
  isOpenAt,
  nextOpeningAt,
  windowCarrying,
  type DatedClosure,
  type OpeningWindow,
} from './opening-hours-rule.js';
import { TENANT } from './sql-helpers.js';

// Ob gerade geoeffnet ist und, wenn nicht, wann wieder (ADR 0040, Nachtrag 2026-11-03): bestellart- und
// zonenunabhaengig, eine Lesung von `opening_hours` und `closures`, beide Antworten aus derselben Regel.
// Mandantengebunden ueber RLS und den Tenant-Filter jeder Abfrage, ohne Personendaten.

// Die Form kommt aus dem Schema der Rechnung (eine Definition).
export type { OpeningState };

// Type-Aliase statt interface, damit der Constraint Record<string, unknown> von execute<…> passt.
type OpeningHoursRow = { weekday: string | number; open_time: string; close_time: string };
type ClosureRow = {
  kind: string;
  date_from: string | Date;
  date_to: string | Date;
  special_open: string | null;
  special_close: string | null;
};

export interface OpeningRules {
  readonly windows: readonly OpeningWindow[];
  readonly closures: readonly DatedClosure[];
}

function isoDate(value: string | Date): string {
  return value instanceof Date ? value.toISOString().slice(0, 10) : value.slice(0, 10);
}

const MS_PER_DAY = 86_400_000;

// Ortsdatum des Tenants minus einen Tag als `YYYY-MM-DD`. `businessDateFor` mit Tagesgrenze 00:00
// liefert das reine Kalenderdatum in der Zeitzone; „ein Tag zurueck" ist dann UTC-Arithmetik.
function localDateMinusOneDay(now: Date, timezone: string): string {
  const localDate = businessDateFor(now, timezone, '00:00');
  return new Date(Date.parse(`${localDate}T00:00:00.000Z`) - MS_PER_DAY).toISOString().slice(0, 10);
}

// Oeffnungszeiten und die Ausnahmen, die ab `at` zaehlen, mandantengebunden ueber RLS und Tenant-Filter. Ersetzte
// Fenster und entfernte Ausnahmen sind archiviert und zaehlen nie (Migration 0025).
export async function readOpeningRules(tx: Tx, timezone: string, at: Date): Promise<OpeningRules> {
  const hoursRes = await tx.execute<OpeningHoursRow>(
    sql`select weekday, open_time, close_time from opening_hours
         where tenant_id = ${TENANT} and archived_at is null`,
  );
  // `isOpenAt` prueft auch den gestrigen Beginntag (Fenster ueber Mitternacht gehoeren zum Vortag),
  // `nextOpeningAt` die Tage danach: Relevant ist also jede Ausnahme, die nicht VOR gestern endet.
  const closuresRes = await tx.execute<ClosureRow>(sql`
    select kind, date_from, date_to, special_open, special_close
      from closures
     where tenant_id = ${TENANT}
       and date_to >= ${localDateMinusOneDay(at, timezone)}::date
       and archived_at is null
  `);
  const windows: readonly OpeningWindow[] = hoursRes.rows.map((r) => ({
    weekday: Number(r.weekday),
    open_time: r.open_time,
    close_time: r.close_time,
  }));
  const closures: readonly DatedClosure[] = closuresRes.rows.map((r) => ({
    kind: r.kind,
    date_from: isoDate(r.date_from),
    date_to: isoDate(r.date_to),
    special_open: r.special_open,
    special_close: r.special_close,
  }));
  return { windows, closures };
}

export async function resolveOpeningState(
  tx: Tx,
  timezone: string,
  now: Date,
): Promise<OpeningState> {
  const { windows, closures } = await readOpeningRules(tx, timezone, now);
  if (isOpenAt(now, timezone, windows, closures)) return { open: true };
  const opening = nextOpeningAt(now, timezone, windows, closures);
  return { open: false, reopens_at: opening === null ? null : opening.toISOString() };
}

// Der naechste Fensterbeginn ab `from`, `from` eingeschlossen; `null` wie bei `nextOpeningAt`.
export async function resolveOpeningFrom(
  tx: Tx,
  timezone: string,
  from: Date,
): Promise<string | null> {
  const { windows, closures } = await readOpeningRules(tx, timezone, from);
  const justBefore = new Date(from.getTime() - 1);
  return nextOpeningAt(justBefore, timezone, windows, closures)?.toISOString() ?? null;
}

// Wie `resolveOpeningState`, dazu bis wann das laufende Fenster geht (Uhrzeit des Restaurants). Fuer die
// Inhaber-Uebersicht: „Geoeffnet bis 23:00“. Ein Fenster vom Vorabend ueber Mitternacht traegt mit seinem Ende.
export async function resolveOpeningNow(tx: Tx, timezone: string, now: Date): Promise<OpeningNow> {
  const { windows, closures } = await readOpeningRules(tx, timezone, now);
  const carrying = windowCarrying(now, timezone, windows, closures);
  if (carrying !== null) return { open: true, open_until: carrying.close };
  const opening = nextOpeningAt(now, timezone, windows, closures);
  return { open: false, reopens_at: opening === null ? null : opening.toISOString() };
}
