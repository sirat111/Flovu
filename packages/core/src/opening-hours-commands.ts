import { appendOrderEvent, sql, type Tx } from '@fluvo/db';
import {
  AddClosureInputSchema,
  ClosureKindSchema,
  OPEN_STATES,
  OrderTypeSchema,
  RemoveClosureInputSchema,
  SetOpeningDayInputSchema,
  type AddClosureInput,
  type AffectedPreorder,
  type ClosureEventPayload,
  type OpeningWindowInput,
  type OpeningWindowIssue,
  type RemoveClosureInput,
  type SetOpeningDayInput,
  type UserRole,
} from '@fluvo/schemas';
import { businessDateFor } from './business-date.js';
import type { Clock, IdSource } from './deps.js';
import {
  openingWindowIssues,
  preordersClosedBy,
  specialHoursIssue,
  type OpeningRulesSnapshot,
} from './opening-hours-maintenance-rule.js';
import type { DatedClosure, OpeningWindow } from './opening-hours-rule.js';
import { toIso } from './order-list-rows.js';
import { assertAffected, TENANT } from './sql-helpers.js';
import { clockOfMinutes, minutesOfDay } from './time-of-day.js';

// Pflege der Oeffnungszeiten und der datierten Ausnahmen (FA-18, Q47). Die Wochenregel setzt nur der Inhaber; datierte
// Ausnahmen darf auch die Annahme eintragen und entfernen (FA-18 2a), das Protokoll nennt die Person. Gespeichert wird
// nur, was die reine Regel zulaesst (Tagesgrenze in keinem Fenster, keine Ueberschneidung). Trifft eine Aenderung
// angenommene Vorbestellungen, lehnt der Befehl mit der Liste ab; erst eine Eingabe, die jede davon bestaetigt,
// speichert. Storniert wird nichts, und niemand wird informiert (FA-18 4a). Ersetzen und Entfernen heisst archivieren:
// fluvo_app loescht nie, und jeder Leseweg liest nur nicht archivierte Zeilen. Alle Pflegebefehle eines Restaurants
// laufen nacheinander (Sperre auf seiner Zeile in `tenants`), damit Pruefung und Schreiben denselben Stand sehen.

type Rejection<E extends string> = { readonly ok: false; readonly error: E };
type PreordersAffected = {
  readonly ok: false;
  readonly error: 'preorders_affected';
  readonly orders: readonly AffectedPreorder[];
};
type InvalidWindows = {
  readonly ok: false;
  readonly error: 'invalid_windows';
  readonly windows: readonly OpeningWindowIssue[];
};
type ClosureOverlap = {
  readonly ok: false;
  readonly error: 'closure_overlap';
  readonly closure_id: string;
};

// `changed:false`: Der Zielzustand bestand schon, es wurde kein Ereignis geschrieben.
export type SetOpeningDayResult =
  | { readonly ok: true; readonly changed: boolean }
  | Rejection<'forbidden' | 'invalid_input'>
  | InvalidWindows
  | PreordersAffected;

export type AddClosureResult =
  | { readonly ok: true; readonly closureId: string }
  | Rejection<'forbidden' | 'invalid_input' | 'in_past'>
  | InvalidWindows
  | ClosureOverlap
  | PreordersAffected;

export type RemoveClosureResult =
  | { readonly ok: true; readonly changed: true }
  | Rejection<'forbidden' | 'invalid_input' | 'not_found'>
  | PreordersAffected;

const MS_PER_DAY = 86_400_000;

function mayMaintainWeek(role: UserRole): boolean {
  return role === 'owner';
}

// Datierte Ausnahmen pflegt auch die Annahme (FA-18 2a); heute ist das jede angemeldete Rolle.
function mayMaintainClosures(role: UserRole): boolean {
  return role === 'owner' || role === 'annahme';
}

interface TenantClock {
  readonly timezone: string;
  readonly cutoff: string;
}

// Sperrt die Zeile des Restaurants fuer die Dauer der Pflege und liefert Zeitzone und Tagesgrenze.
// `for update` braucht UPDATE auf eine Spalte von `tenants` (Migration 0024, siehe Kommentar in 0025).
async function lockTenant(tx: Tx): Promise<TenantClock> {
  const res = await tx.execute<{ timezone: string; business_day_cutoff: string }>(sql`
    select timezone, business_day_cutoff::text as business_day_cutoff
      from tenants where id = ${TENANT}
       for update
  `);
  const row = res.rows[0];
  // Der Tenant der Sitzung existiert immer; fehlt er, ist der Kontext kaputt.
  if (row === undefined)
    throw new Error('Oeffnungszeiten: Restaurant im Tenant-Kontext nicht lesbar');
  return { timezone: row.timezone, cutoff: clockOf(row.business_day_cutoff) };
}

// `HH:MM` aus einer `time`-Spalte, die `HH:MM:SS` liefert.
function clockOf(time: string): string {
  return clockOfMinutes(minutesOfDay(time));
}

// Kalenderdatum im Restaurant (Tagesgrenze 00:00) und der Tag davor.
function localDate(now: Date, timezone: string): string {
  return businessDateFor(now, timezone, '00:00');
}

function dayBefore(date: string): string {
  return new Date(Date.parse(`${date}T00:00:00.000Z`) - MS_PER_DAY).toISOString().slice(0, 10);
}

type StoredWindow = OpeningWindow & { readonly id: string };
type StoredClosure = DatedClosure & { readonly id: string };

interface StoredRules {
  readonly windows: readonly StoredWindow[];
  // Ausnahmen, die ab gestern zaehlen: Ein Fenster ueber Mitternacht gehoert zum Vortag.
  readonly closures: readonly StoredClosure[];
}

async function readStoredRules(tx: Tx, now: Date, timezone: string): Promise<StoredRules> {
  const windows = await tx.execute<{
    id: string;
    weekday: string | number;
    open_time: string;
    close_time: string;
  }>(sql`
    select id, weekday, open_time::text as open_time, close_time::text as close_time
      from opening_hours
     where tenant_id = ${TENANT} and archived_at is null
  `);
  const closures = await tx.execute<{
    id: string;
    kind: string;
    date_from: string;
    date_to: string;
    special_open: string | null;
    special_close: string | null;
  }>(sql`
    select id, kind, date_from::text as date_from, date_to::text as date_to,
           special_open::text as special_open, special_close::text as special_close
      from closures
     where tenant_id = ${TENANT} and archived_at is null
       and date_to >= ${dayBefore(localDate(now, timezone))}::date
  `);
  return {
    windows: windows.rows.map((r) => ({
      id: r.id,
      weekday: Number(r.weekday),
      open_time: clockOf(r.open_time),
      close_time: clockOf(r.close_time),
    })),
    closures: closures.rows.map((r) => ({
      id: r.id,
      kind: r.kind,
      date_from: r.date_from,
      date_to: r.date_to,
      special_open: r.special_open === null ? null : clockOf(r.special_open),
      special_close: r.special_close === null ? null : clockOf(r.special_close),
    })),
  };
}

// Offene Vorbestellungen ab jetzt, nach Wunschzeit. Der Name steht in der Liste wie in der Bestelluebersicht; die
// Rufnummer wird nicht gelesen.
async function upcomingPreorders(
  tx: Tx,
  now: Date,
  clock: TenantClock,
): Promise<AffectedPreorder[]> {
  const openStates = sql.join(
    OPEN_STATES.map((s) => sql`${s}`),
    sql`, `,
  );
  // Eine Vorbestellung ab jetzt liegt im heutigen Geschaeftstag oder spaeter; das grenzt ueber den Index ein.
  const today = businessDateFor(now, clock.timezone, clock.cutoff);
  const res = await tx.execute<{
    id: string;
    order_number: string;
    requested_time: Date | string;
    order_type: string;
    total_cents: string | number;
    contact_name: string | null;
  }>(sql`
    select o.id, o.order_number, o.requested_time, o.order_type, o.total_cents, d.contact_name
      from orders o
      left join order_customer_details d on d.order_id = o.id and d.tenant_id = o.tenant_id
     where o.tenant_id = ${TENANT}
       and o.business_date >= ${today}::date
       and o.requested_time is not null
       and o.requested_time >= ${now}
       and o.status in (${openStates})
     order by o.requested_time, o.id
  `);
  return res.rows.map((r) => ({
    id: r.id,
    order_number: r.order_number,
    requested_time: toIso(r.requested_time),
    order_type: OrderTypeSchema.parse(r.order_type),
    total_cents: Number(r.total_cents),
    contact_name: r.contact_name,
  }));
}

// Welche Vorbestellungen die Aenderung trifft; leer, wenn jede davon bestaetigt ist. Sonst die ganze Liste, damit der
// Mensch sieht, was dazugekommen ist.
async function unconfirmedPreorders(
  tx: Tx,
  now: Date,
  clock: TenantClock,
  before: OpeningRulesSnapshot,
  after: OpeningRulesSnapshot,
  confirmed: readonly string[] | undefined,
): Promise<{ readonly affected: readonly AffectedPreorder[]; readonly open: boolean }> {
  const affected = preordersClosedBy(
    await upcomingPreorders(tx, now, clock),
    clock.timezone,
    before,
    after,
  );
  const seen = new Set((confirmed ?? []).map((id) => id.toLowerCase()));
  return { affected, open: affected.some((order) => !seen.has(order.id.toLowerCase())) };
}

function sameWindows(a: readonly OpeningWindowInput[], b: readonly OpeningWindowInput[]): boolean {
  return (
    a.length === b.length && a.every((w, i) => w.open === b[i]?.open && w.close === b[i]?.close)
  );
}

function byOpen(a: OpeningWindowInput, b: OpeningWindowInput): number {
  return minutesOfDay(a.open) - minutesOfDay(b.open);
}

// Die Person hinter einem Akteur `user:<uuid>`; andere Akteure tragen keine.
function userIdOf(actor: string): string | null {
  return actor.startsWith('user:') ? actor.slice('user:'.length) : null;
}

export async function setOpeningDay(
  tx: Tx,
  input: SetOpeningDayInput,
  deps: Clock & IdSource,
): Promise<SetOpeningDayResult> {
  const parsed = SetOpeningDayInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintainWeek(data.role)) return { ok: false, error: 'forbidden' };

  const clock = await lockTenant(tx);
  const now = deps.now();
  const stored = await readStoredRules(tx, now, clock.timezone);
  const issues = openingWindowIssues(data.weekday, data.windows, stored.windows, clock.cutoff);
  if (issues.length > 0) return { ok: false, error: 'invalid_windows', windows: issues };

  const from = stored.windows
    .filter((w) => w.weekday === data.weekday)
    .map((w) => ({ open: w.open_time, close: w.close_time }))
    .sort(byOpen);
  const to = [...data.windows].sort(byOpen);
  if (sameWindows(from, to)) return { ok: true, changed: false };

  const after: OpeningRulesSnapshot = {
    windows: [
      ...stored.windows.filter((w) => w.weekday !== data.weekday),
      ...to.map((w) => ({ weekday: data.weekday, open_time: w.open, close_time: w.close })),
    ],
    closures: stored.closures,
  };
  const check = await unconfirmedPreorders(tx, now, clock, stored, after, data.confirmed_order_ids);
  if (check.open) return { ok: false, error: 'preorders_affected', orders: check.affected };

  if (from.length > 0) {
    const upd = await tx.execute(sql`
      update opening_hours set archived_at = ${now}
       where tenant_id = ${TENANT} and weekday = ${data.weekday} and archived_at is null
    `);
    assertAffected(upd, 'Oeffnungszeiten trotz Sperre ohne Wirkung (Invariante verletzt)');
  }
  for (const window of to) {
    await tx.execute(sql`
      insert into opening_hours (id, tenant_id, weekday, open_time, close_time)
      values (${deps.newId()}, ${TENANT}, ${data.weekday}, ${window.open}::time, ${window.close}::time)
    `);
  }
  await appendOrderEvent(tx, {
    type: 'opening_hours.changed',
    actor: data.actor,
    payload: {
      weekday: data.weekday,
      from,
      to,
      confirmed_order_ids: check.affected.map((order) => order.id),
    },
  });
  return { ok: true, changed: true };
}

function closurePayload(
  id: string,
  closure: Omit<StoredClosure, 'id'>,
  confirmed: readonly AffectedPreorder[],
): ClosureEventPayload {
  return {
    closure_id: id,
    // Die DB haelt `kind` per CHECK in der Liste; ein fremder Wert ist eine verletzte Invariante.
    kind: ClosureKindSchema.parse(closure.kind),
    date_from: closure.date_from,
    date_to: closure.date_to,
    special_open: closure.special_open,
    special_close: closure.special_close,
    confirmed_order_ids: confirmed.map((order) => order.id),
  };
}

export async function addClosure(
  tx: Tx,
  input: AddClosureInput,
  deps: Clock & IdSource,
): Promise<AddClosureResult> {
  const parsed = AddClosureInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintainClosures(data.role)) return { ok: false, error: 'forbidden' };

  const clock = await lockTenant(tx);
  const now = deps.now();
  if (data.date_to < localDate(now, clock.timezone)) return { ok: false, error: 'in_past' };
  const special =
    data.kind === 'sonderzeit'
      ? { open: data.special_open, close: data.special_close }
      : { open: null, close: null };
  if (special.open !== null && special.close !== null) {
    const problem = specialHoursIssue(special.open, special.close, clock.cutoff);
    if (problem !== null) {
      return { ok: false, error: 'invalid_windows', windows: [{ index: 0, problem }] };
    }
  }

  const overlapping = await tx.execute<{ id: string }>(sql`
    select id from closures
     where tenant_id = ${TENANT} and archived_at is null
       and date_from <= ${data.date_to}::date and date_to >= ${data.date_from}::date
     order by date_from, id
     limit 1
  `);
  const clash = overlapping.rows[0];
  if (clash !== undefined) return { ok: false, error: 'closure_overlap', closure_id: clash.id };

  const closure = {
    kind: data.kind,
    date_from: data.date_from,
    date_to: data.date_to,
    special_open: special.open,
    special_close: special.close,
  };
  const stored = await readStoredRules(tx, now, clock.timezone);
  const check = await unconfirmedPreorders(
    tx,
    now,
    clock,
    stored,
    { windows: stored.windows, closures: [...stored.closures, closure] },
    data.confirmed_order_ids,
  );
  if (check.open) return { ok: false, error: 'preorders_affected', orders: check.affected };

  const closureId = deps.newId();
  await tx.execute(sql`
    insert into closures
      (id, tenant_id, kind, date_from, date_to, special_open, special_close, created_by)
    values (${closureId}, ${TENANT}, ${closure.kind}, ${closure.date_from}::date,
            ${closure.date_to}::date, ${closure.special_open}::time, ${closure.special_close}::time,
            ${userIdOf(data.actor)}::uuid)
  `);
  await appendOrderEvent(tx, {
    type: 'closure.added',
    actor: data.actor,
    payload: closurePayload(closureId, closure, check.affected),
  });
  return { ok: true, closureId };
}

// Entfernen archiviert die Ausnahme; ab sofort gilt an ihren Tagen wieder die Wochenregel. Ein zweites Entfernen
// findet nichts mehr (`not_found`).
export async function removeClosure(
  tx: Tx,
  input: RemoveClosureInput,
  deps: Clock,
): Promise<RemoveClosureResult> {
  const parsed = RemoveClosureInputSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: 'invalid_input' };
  const data = parsed.data;
  if (!mayMaintainClosures(data.role)) return { ok: false, error: 'forbidden' };

  const clock = await lockTenant(tx);
  const now = deps.now();
  const res = await tx.execute<{
    kind: string;
    date_from: string;
    date_to: string;
    special_open: string | null;
    special_close: string | null;
  }>(sql`
    select kind, date_from::text as date_from, date_to::text as date_to,
           special_open::text as special_open, special_close::text as special_close
      from closures
     where id = ${data.closure_id} and tenant_id = ${TENANT} and archived_at is null
  `);
  const row = res.rows[0];
  if (row === undefined) return { ok: false, error: 'not_found' };

  const stored = await readStoredRules(tx, now, clock.timezone);
  const check = await unconfirmedPreorders(
    tx,
    now,
    clock,
    stored,
    {
      windows: stored.windows,
      closures: stored.closures.filter((c) => c.id !== data.closure_id.toLowerCase()),
    },
    data.confirmed_order_ids,
  );
  if (check.open) return { ok: false, error: 'preorders_affected', orders: check.affected };

  const upd = await tx.execute(sql`
    update closures set archived_at = ${now}
     where id = ${data.closure_id} and tenant_id = ${TENANT} and archived_at is null
  `);
  assertAffected(upd, 'Ausnahme trotz Sperre ohne Wirkung (Invariante verletzt)');
  await appendOrderEvent(tx, {
    type: 'closure.removed',
    actor: data.actor,
    payload: closurePayload(
      data.closure_id,
      {
        kind: row.kind,
        date_from: row.date_from,
        date_to: row.date_to,
        special_open: row.special_open === null ? null : clockOf(row.special_open),
        special_close: row.special_close === null ? null : clockOf(row.special_close),
      },
      check.affected,
    ),
  });
  return { ok: true, changed: true };
}
