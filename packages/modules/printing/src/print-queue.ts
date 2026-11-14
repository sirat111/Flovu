import { readOrderDetail, readTenantProfile, type OrderDetailResult } from '@fluvo/core';
import { isDatabaseError, sql, type ResolvedPrinter, type Tx } from '@fluvo/db';
import {
  PrintBonTypeSchema,
  PrintCopyLabelSchema,
  type PrintJobStatus,
  type TenantProfile,
} from '@fluvo/schemas';
import type { PrintConfirmation, PrintProvider } from './print-provider.js';
import { renderReceipt } from './receipt-layout.js';

// Warteschlange eines Druckers (ADR 0056 Punkt 6, ADR 0058). Jede Funktion laeuft in der Tenant-Transaktion des
// Aufrufers; jede Abfrage bindet zusaetzlich an `tenant_id` UND `device_id` (Regel 6), damit ein Drucker nur die
// Auftraege sieht, die auf ihn warten. Gedruckt zaehlt erst nach der Bestaetigung; der Bon entsteht beim Abholen aus
// dem heutigen Stand von Bestellung und Restaurant.

// Warum ein Auftrag nicht druckbar war; nur Codes, nie Inhalt (Regel 8).
export type UnprintableReason =
  'job_unreadable' | 'bon_type_not_supported' | 'order_unreadable' | 'render_failed';

// Zustaende, die das Abholen und Bestaetigen setzt; `withdrawn` setzt nur der Rueckzug.
type SettableStatus = Exclude<PrintJobStatus, 'withdrawn'>;

// `refetched`: Der Auftrag war schon abgeholt und unbestaetigt (z. B. Stromausfall am Drucker); moeglicher
// Doppeldruck. `error` traegt bei geworfenem Lesen oder Rendern den Fehler, damit der Aufrufer ihn loggen kann.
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
      readonly reason: UnprintableReason;
      readonly error: unknown;
    };

export type ConfirmPrintJobResult =
  | { readonly kind: 'confirmed'; readonly jobId: string; readonly confirmation: PrintConfirmation }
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

type OpenJobRow = {
  id: string;
  order_id: string;
  copy_label: string;
  bon_type: string;
  status: string;
};

// Zuerst ein schon abgeholter, unbestaetigter Auftrag (der Drucker hat ihn nach Stromausfall nie gedruckt), sonst
// der aelteste wartende; bei gleicher Zeit Station vor Fahrer/Kunde, dann die ID, damit die Wahl stabil bleibt.
// Die Zeilensperre haelt eine zweite, gleichzeitige Abholung desselben Druckers an.
async function lockNextOpenJob(tx: Tx, printer: ResolvedPrinter): Promise<OpenJobRow | undefined> {
  const res = await tx.execute<OpenJobRow>(sql`
    select id, order_id, copy_label, bon_type, status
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
  job: OpenJobRow,
  restaurant: TenantProfile,
  provider: Pick<PrintProvider, 'encode'>,
): Promise<Rendered> {
  const bonType = PrintBonTypeSchema.safeParse(job.bon_type);
  const copy = PrintCopyLabelSchema.safeParse(job.copy_label);
  if (!bonType.success || !copy.success) return { reason: 'job_unreadable', error: undefined };
  // Geaenderter Bon und Nachdruck haben noch kein Layout.
  if (bonType.data !== 'initial') return { reason: 'bon_type_not_supported', error: undefined };
  let detail: OrderDetailResult;
  try {
    detail = await readOrderDetail(tx, job.order_id);
  } catch (error) {
    if (isDatabaseError(error)) throw error;
    return { reason: 'order_unreadable', error };
  }
  if (!detail.ok) return { reason: 'order_unreadable', error: undefined };
  try {
    const lines = renderReceipt({
      order: detail.detail,
      restaurant,
      bon_type: bonType.data,
      copy: copy.data,
    });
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
  const rendered = await renderJob(tx, job, restaurant, provider);
  if ('reason' in rendered) {
    // Ein nicht druckbarer Auftrag blockiert sonst die Warteschlange dieses Druckers.
    await setJobStatus(tx, printer, job.id, 'failed', now);
    return { kind: 'unprintable', jobId: job.id, reason: rendered.reason, error: rendered.error };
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
  const res = await tx.execute<{ id: string }>(sql`
    select id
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
  return { kind: 'confirmed', jobId: job.id, confirmation };
}
