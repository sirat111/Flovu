import { readOrderDetail, readTenantProfile, type OrderDetailResult } from '@fluvo/core';
import { isDatabaseError, sql, type ResolvedPrinter, type Tx } from '@fluvo/db';
import {
  PrintBonTypeSchema,
  PrintCopyLabelSchema,
  type PrintCopyLabel,
  type PrintJobStatus,
  type PrinterCondition,
  type TenantProfile,
} from '@fluvo/schemas';
import type { PrintConfirmation, PrintProvider } from './print-provider.js';
import { CONDITION_VALID_FOR_MS } from './printer-health.js';
import { renderReceipt } from './receipt-layout.js';

// Warteschlange eines Druckers (ADR 0056 Punkt 6, ADR 0058). Jede Funktion laeuft in der Tenant-Transaktion des
// Aufrufers; jede Abfrage bindet zusaetzlich an `tenant_id` UND `device_id` (Regel 6), damit ein Drucker nur die
// Auftraege sieht, die auf ihn warten. Nur was ein Exemplar ueber alle Drucker betrifft (offener Auftrag, erster Druck),
// bindet an `tenant_id`, Bestellung und Exemplar. Gedruckt zaehlt erst nach der Bestaetigung; der Bon entsteht beim
// Abholen aus dem heutigen Stand von Bestellung und Restaurant.

// Warum ein Auftrag nicht druckbar war; nur Codes, nie Inhalt (Regel 8).
export type UnprintableReason =
  'job_unreadable' | 'bon_type_not_supported' | 'order_unreadable' | 'render_failed';

// Zustaende, die das Abholen und Bestaetigen setzt; `withdrawn` setzt nur der Rueckzug.
type SettableStatus = Exclude<PrintJobStatus, 'withdrawn'>;

// `refetched`: Der Auftrag war schon abgeholt und unbestaetigt (z. B. Stromausfall am Drucker); moeglicher
// Doppeldruck. `error` traegt bei geworfenem Lesen oder Rendern den Fehler, damit der Aufrufer ihn loggen kann; er
// kann Bon-Inhalt tragen und geht deshalb nie in eine Meldung. `orderId` nennt die Bestellung des gescheiterten
// Auftrags fuer die Meldung.
export type FetchPrintJobResult =
  | {
      readonly kind: 'job';
      readonly jobId: string;
      readonly bytes: Uint8Array;
      readonly refetched: boolean;
    }
  | { readonly kind: 'none' }
  | {
      readonly kind: 'unprintable';
      readonly jobId: string;
      readonly orderId: string;
      readonly reason: UnprintableReason;
      readonly error: unknown;
    };

// `orderId` nennt die Bestellung des bestaetigten Auftrags fuer die Meldung eines fehlgeschlagenen Drucks.
export type ConfirmPrintJobResult =
  | {
      readonly kind: 'confirmed';
      readonly jobId: string;
      readonly orderId: string;
      readonly confirmation: PrintConfirmation;
    }
  | { readonly kind: 'none' };

// Wird je Drucker alle paar Sekunden gefragt: nur ein `exists`, kein Lesen der Zeilen.
export async function hasOpenPrintJob(tx: Tx, printer: ResolvedPrinter): Promise<boolean> {
  const res = await tx.execute<{ ready: boolean }>(sql`
    select exists (
      select 1
        from print_jobs
       where tenant_id = ${printer.tenant_id} and device_id = ${printer.device_id}
         and status in ('queued', 'fetched')
    ) as ready
  `);
  return res.rows[0]?.ready === true;
}

// Seltener muss das Lebenszeichen nicht erneuert werden: Stumm ist ein Drucker erst nach einer Minute.
const SIGN_OF_LIFE_EVERY = '10 seconds';

// Lebenszeichen und Zustand des Druckers aus seiner Abfrage; `null` laesst den gemerkten Zustand samt Meldezeit stehen.
// Der Drucker fragt alle paar Sekunden: Ein einziges bedingtes UPDATE ohne Lesen vorher schreibt nur, wenn das
// Lebenszeichen fehlt oder aelter als zehn Sekunden ist oder ein Zustand neu beginnt — ein Wechsel ist sofort
// sichtbar. `printer_condition_at` folgt nur dem Wechsel oder einem Zustand, der nach Ablauf des gemerkten wieder
// gemeldet wird, damit es sagt, seit wann der Zustand gilt;
// `printer_condition_reported_at` folgt jedem Schreiben mit lesbarem Zustand, damit ein nicht mehr gemeldeter Zustand
// beim Lesen ablaeuft (`CONDITION_VALID_FOR_MS`). Ein widerrufener Drucker kommt durch den Ausweis nicht bis hier; die
// Bedingung haelt ihn trotzdem aus der Zeile, falls der Widerruf zwischen Ausweis und Schreiben faellt.
export async function recordPrinterPoll(
  tx: Tx,
  printer: ResolvedPrinter,
  condition: PrinterCondition | null,
  now: Date,
): Promise<void> {
  const at = now.toISOString();
  const expiredBefore = new Date(now.getTime() - CONDITION_VALID_FOR_MS).toISOString();
  // Neu gilt der Zustand auch, wenn der gemerkte schon abgelaufen ist: Sonst nennte ein wiederkehrender Fehler die Zeit
  // seines laengst behobenen Vorgaengers.
  const conditionStarts = sql`(${condition}::text is not null and (
    printer_condition is distinct from ${condition}::text
    or printer_condition_reported_at is null
    or printer_condition_reported_at <= ${expiredBefore}::timestamptz
  ))`;
  await tx.execute(sql`
    update devices
       set last_seen_at = ${at}::timestamptz,
           printer_condition = coalesce(${condition}::text, printer_condition),
           printer_condition_at = case
             when ${conditionStarts} then ${at}::timestamptz
             else printer_condition_at
           end,
           printer_condition_reported_at = case
             when ${condition}::text is not null then ${at}::timestamptz
             else printer_condition_reported_at
           end
     where tenant_id = ${printer.tenant_id} and id = ${printer.device_id}
       and revoked_at is null
       and (
         last_seen_at is null
         or last_seen_at < ${at}::timestamptz - ${SIGN_OF_LIFE_EVERY}::interval
         or ${conditionStarts}
       )
  `);
}

// Ein Exemplar einer Bestellung, ueber alle Drucker des Restaurants.
export interface OrderCopy {
  readonly tenantId: string;
  readonly orderId: string;
  readonly copyLabel: PrintCopyLabel;
}

// Vorab-Pruefung fuer einen Nachdruck: Ist fuer dieses Exemplar schon ein Auftrag offen, gleich welcher Bon-Art und auf
// welchem Drucker? Dieselbe Bedingung wie der partielle Index `print_jobs_open_copy_uq`.
export async function hasOpenCopyJob(tx: Tx, copy: OrderCopy): Promise<boolean> {
  const res = await tx.execute<{ open: boolean }>(sql`
    select exists (
      select 1
        from print_jobs
       where tenant_id = ${copy.tenantId} and order_id = ${copy.orderId}
         and copy_label = ${copy.copyLabel}
         and status in ('queued', 'fetched')
    ) as open
  `);
  return res.rows[0]?.open === true;
}

// `created_at` als ISO-Text aus `to_json`, damit die Zeit nicht an der Darstellung des Treibers haengt.
type OpenJobRow = {
  id: string;
  order_id: string;
  copy_label: string;
  bon_type: string;
  status: string;
  created_at: string;
};

// Zuerst ein schon abgeholter, unbestaetigter Auftrag (der Drucker hat ihn nach Stromausfall nie gedruckt), sonst
// der aelteste wartende; bei gleicher Zeit Station vor Fahrer/Kunde, dann die ID, damit die Wahl stabil bleibt.
// Die Zeilensperre haelt eine zweite, gleichzeitige Abholung desselben Druckers an.
async function lockNextOpenJob(tx: Tx, printer: ResolvedPrinter): Promise<OpenJobRow | undefined> {
  const res = await tx.execute<OpenJobRow>(sql`
    select id, order_id, copy_label, bon_type, status, to_json(created_at) #>> '{}' as created_at
      from print_jobs
     where tenant_id = ${printer.tenant_id} and device_id = ${printer.device_id}
       and status in ('queued', 'fetched')
     order by (status = 'fetched') desc, created_at,
              case copy_label when 'station' then 0 when 'fahrer_kunde' then 1 else 2 end, id
     limit 1
       for update
  `);
  return res.rows[0];
}

// Wann dasselbe Exemplar zuerst als gedruckt bestaetigt wurde, auf welchem Drucker auch immer; `null`: nie.
async function firstPrintedAt(tx: Tx, copy: OrderCopy): Promise<string | null> {
  const res = await tx.execute<{ first_printed_at: string | null }>(sql`
    select to_json(min(confirmed_at)) #>> '{}' as first_printed_at
      from print_jobs
     where tenant_id = ${copy.tenantId} and order_id = ${copy.orderId}
       and copy_label = ${copy.copyLabel}
       and status = 'printed'
  `);
  return res.rows[0]?.first_printed_at ?? null;
}

async function setJobStatus(
  tx: Tx,
  printer: ResolvedPrinter,
  jobId: string,
  status: SettableStatus,
  now: Date,
): Promise<void> {
  const at = now.toISOString();
  const timestamps =
    status === 'fetched'
      ? sql`, fetched_at = ${at}::timestamptz`
      : status === 'printed'
        ? sql`, confirmed_at = ${at}::timestamptz`
        : sql``;
  await tx.execute(sql`
    update print_jobs
       set status = ${status}${timestamps}
     where tenant_id = ${printer.tenant_id} and device_id = ${printer.device_id} and id = ${jobId}
  `);
}

type Rendered =
  { readonly bytes: Uint8Array } | { readonly reason: UnprintableReason; readonly error: unknown };

// Fehler dieses einen Auftrags machen ihn nicht druckbar, damit er die Warteschlange nicht blockiert: ein Wert, den
// die Datenbank nicht zulassen duerfte, eine Bestellung, deren Lesen eine Invariante bricht (der Kern wirft dann
// laut), ein Fehler beim Rendern oder Kodieren. Ein Datenbankfehler laeuft dagegen durch (500), damit der Auftrag offen
// bleibt und beim naechsten Abholen wieder kommt.
async function renderJob(
  tx: Tx,
  printer: ResolvedPrinter,
  job: OpenJobRow,
  restaurant: TenantProfile,
  provider: Pick<PrintProvider, 'encode'>,
): Promise<Rendered> {
  const bonType = PrintBonTypeSchema.safeParse(job.bon_type);
  const copy = PrintCopyLabelSchema.safeParse(job.copy_label);
  if (!bonType.success || !copy.success) return { reason: 'job_unreadable', error: undefined };
  // Der geaenderte Bon hat noch kein Layout (FA-06 4e).
  if (bonType.data === 'changed') return { reason: 'bon_type_not_supported', error: undefined };
  let detail: OrderDetailResult;
  try {
    detail = await readOrderDetail(tx, job.order_id);
  } catch (error) {
    if (isDatabaseError(error)) throw error;
    return { reason: 'order_unreadable', error };
  }
  if (!detail.ok) return { reason: 'order_unreadable', error: undefined };
  const common = { order: detail.detail, restaurant, copy: copy.data };
  // Ausserhalb der Fehlerbehandlung des Auftrags: ein Datenbankfehler laeuft durch wie beim Lesen der Bestellung.
  const reprint =
    bonType.data === 'reprint'
      ? {
          reprinted_at: job.created_at,
          first_printed_at: await firstPrintedAt(tx, {
            tenantId: printer.tenant_id,
            orderId: job.order_id,
            copyLabel: copy.data,
          }),
        }
      : null;
  try {
    const lines = renderReceipt(
      reprint === null
        ? { ...common, bon_type: 'initial' }
        : { ...common, bon_type: 'reprint', reprint },
    );
    return { bytes: provider.encode(lines) };
  } catch (error) {
    // Die Meldung kann Bon-Inhalt tragen; geloggt wird nur Typ und Programmstelle (logger.ts).
    return { reason: 'render_failed', error };
  }
}

export async function fetchNextPrintJob(
  tx: Tx,
  printer: ResolvedPrinter,
  provider: Pick<PrintProvider, 'encode'>,
  now: Date,
): Promise<FetchPrintJobResult> {
  const job = await lockNextOpenJob(tx, printer);
  if (job === undefined) return { kind: 'none' };
  // Ausserhalb der Fehlerbehandlung des Auftrags: Ein unlesbares Profil betrifft das ganze Restaurant und laeuft als
  // Fehler durch; kein Auftrag wird dafuer als fehlgeschlagen markiert.
  const restaurant = await readTenantProfile(tx);
  const rendered = await renderJob(tx, printer, job, restaurant, provider);
  if ('reason' in rendered) {
    // Ein nicht druckbarer Auftrag blockiert sonst die Warteschlange dieses Druckers.
    await setJobStatus(tx, printer, job.id, 'failed', now);
    return {
      kind: 'unprintable',
      jobId: job.id,
      orderId: job.order_id,
      reason: rendered.reason,
      error: rendered.error,
    };
  }
  await setJobStatus(tx, printer, job.id, 'fetched', now);
  return {
    kind: 'job',
    jobId: job.id,
    bytes: rendered.bytes,
    refetched: job.status === 'fetched',
  };
}

const STATUS_AFTER: Record<PrintConfirmation, Exclude<SettableStatus, 'fetched'>> = {
  printed: 'printed',
  retry: 'queued',
  failed: 'failed',
};

// Bestaetigt wird nur ein abgeholter Auftrag dieses Druckers, nie ein nur wartender: Ohne Abholen gibt es nichts,
// worauf sich die Bestaetigung bezieht.
export async function confirmPrintJob(
  tx: Tx,
  printer: ResolvedPrinter,
  confirmation: PrintConfirmation,
  now: Date,
): Promise<ConfirmPrintJobResult> {
  const res = await tx.execute<{ id: string; order_id: string }>(sql`
    select id, order_id
      from print_jobs
     where tenant_id = ${printer.tenant_id} and device_id = ${printer.device_id}
       and status = 'fetched'
     order by fetched_at, created_at, id
     limit 1
       for update
  `);
  const job = res.rows[0];
  if (job === undefined) return { kind: 'none' };
  await setJobStatus(tx, printer, job.id, STATUS_AFTER[confirmation], now);
  return { kind: 'confirmed', jobId: job.id, orderId: job.order_id, confirmation };
}
