import {
  readOrderDetail,
  readRevisionPositions,
  readTenantProfile,
  type OrderDetailResult,
} from '@fluvo/core';
import {
  isDatabaseError,
  notifyTenantChanged,
  sql,
  type ResolvedPrinter,
  type Tx,
} from '@fluvo/db';
import {
  OrderStatusSchema,
  OrderTypeSchema,
  PrintBonTypeSchema,
  TERMINAL_STATES,
  isTerminalStatus,
  type OrderStatus,
  PrintCopyLabelSchema,
  type PrintCopyLabel,
  type PrintJobStatus,
  type PrinterCondition,
  type TenantProfile,
} from '@fluvo/schemas';
import type { PrintConfirmation, PrintProvider } from './print-provider.js';
import { CONDITION_VALID_FOR_MS } from './printer-health.js';
import { holdsCopy, onPaper } from './paper-rule.js';
import type { PreviousRevision } from './receipt-diff.js';
import { receiptCopies, renderReceipt, type ChangedBon } from './receipt-layout.js';

// Warteschlange eines Druckers (ADR 0056 Punkt 6, ADR 0058). Jede Funktion laeuft in der Tenant-Transaktion des
// Aufrufers; jede Abfrage bindet zusaetzlich an `tenant_id` UND `device_id` (Regel 6), damit ein Drucker nur die
// Auftraege sieht, die auf ihn warten. Nur was ein Exemplar ueber alle Drucker betrifft (offener Auftrag, erster Druck),
// bindet an `tenant_id`, Bestellung und Exemplar. Gedruckt zaehlt erst nach der Bestaetigung; der Bon entsteht beim
// Abholen aus dem heutigen Stand von Bestellung und Restaurant.

// Warum ein Auftrag nicht druckbar war; nur Codes, nie Inhalt (Regel 8).
export type UnprintableReason = 'job_unreadable' | 'order_unreadable' | 'render_failed';

// `refetched`: Der Auftrag war schon abgeholt und unbestaetigt (z. B. Stromausfall am Drucker); moeglicher
// Doppeldruck. `error` traegt bei geworfenem Lesen oder Rendern den Fehler, damit der Aufrufer ihn loggen kann; er
// kann Bon-Inhalt tragen und geht deshalb nie in eine Meldung. `orderId` nennt die Bestellung des gescheiterten
// Auftrags für die Meldung. `withdrawn` nennt die Aufträge, die dieses Abholen zurückgezogen hat, für die Logzeile.
export type FetchPrintJobResult = { readonly withdrawn: readonly WithdrawnJob[] } & (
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
    }
);

// Ein Auftrag, den das Abholen zurückgezogen hat: Seine Bestellung ist storniert, oder das Exemplar passt nach einem
// Wechsel der Bestellart nicht mehr zu ihr.
export interface WithdrawnJob {
  readonly jobId: string;
  readonly orderId: string;
}

// `orderId` nennt die Bestellung des bestaetigten Auftrags fuer die Meldung eines fehlgeschlagenen Drucks.
export type ConfirmPrintJobResult =
  | {
      readonly kind: 'confirmed';
      readonly jobId: string;
      readonly orderId: string;
      readonly confirmation: PrintConfirmation;
    }
  | { readonly kind: 'none' };

// Wird je Drucker alle paar Sekunden gefragt: nur ein `exists`, kein Lesen der Zeilen und keine Sperre. Ein Auftrag
// einer stornierten Bestellung zählt nicht, auch bevor der Verteiler ihn zurückgezogen hat (ADR 0009); ebenso ein
// geänderter Bon einer beendeten Bestellung und ein Erstdruck, deren Bestellung ohne Quittieren endete. Dieselben Regeln
// wie beim Abholen, das alle drei zurückzieht (`stillWanted`).
export async function hasOpenPrintJob(tx: Tx, printer: ResolvedPrinter): Promise<boolean> {
  const res = await tx.execute<{ ready: boolean }>(sql`
    select exists (
      select 1
        from print_jobs j
       where j.tenant_id = ${printer.tenant_id} and j.device_id = ${printer.device_id}
         and j.status in ('queued', 'fetched')
         and not exists (
           select 1 from orders o
            where o.tenant_id = j.tenant_id and o.id = j.order_id
              and (o.status = 'cancelled'
                or (o.status in ${[...TERMINAL_STATES]}
                  and (j.bon_type = 'changed' or (j.bon_type = 'initial' and not o.acknowledged))))
         )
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

// Vorab-Prüfung für einen Nachdruck: Hält ein Auftrag dieses Exemplar, gleich welcher Bon-Art — wartet er an einem
// aktiven Drucker oder ist er dort frisch abgeholt (`holdsCopy`)? Jeder andere offene Auftrag weicht im Handler, wie beim
// geänderten Bon.
export async function isCopyHeld(tx: Tx, copy: OrderCopy, now: Date): Promise<boolean> {
  const res = await tx.execute<{ held: boolean }>(sql`
    select exists (
      select 1
        from print_jobs j
       where j.tenant_id = ${copy.tenantId} and j.order_id = ${copy.orderId}
         and j.copy_label = ${copy.copyLabel}
         and j.status in ('queued', 'fetched')
         and ${holdsCopy(sql`j`, now)}
    ) as held
  `);
  return res.rows[0]?.held === true;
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

// Angaben des geänderten Bons (FA-06 4e): Markiert wird gegen das, was zuletzt auf Papier ging — die beim Abholen
// gemerkte Fassung des jüngsten Auftrags auf Papier (`onPaper`) desselben Exemplars, sonst der ganzen Bestellung (das
// Exemplar gab es vor einem Artwechsel nicht), wie beim Pflicht-Hinweis. Ein Auftrag
// von vor Migration 0052 kennt nur die Fassung beim Anlegen; die gilt dann. Der Auftrag selbst zählt nie: Holt der
// Drucker ihn nach einem Stromausfall erneut, bleibt die Vorlage dieselbe. Ohne Vorlage steht nur der Balken da. Die
// Zeit ist die der heutigen Fassung.
async function changedBonOf(
  tx: Tx,
  copy: OrderCopy,
  jobId: string,
  currentRevision: number,
): Promise<ChangedBon> {
  const base = await tx.execute<{ printed_revision: number }>(sql`
    select coalesce(rendered_revision, revision) as printed_revision
      from print_jobs p
     where tenant_id = ${copy.tenantId} and order_id = ${copy.orderId}
       and id <> ${jobId}
       and ${onPaper(sql`p`)}
     order by (copy_label = ${copy.copyLabel}) desc, fetched_at desc, created_at desc, id desc
     limit 1
  `);
  const revision = base.rows[0]?.printed_revision ?? null;
  let previous: PreviousRevision | null = null;
  if (revision !== null) {
    const read = await readRevisionPositions(tx, copy.orderId, Number(revision));
    // Der Fremdschlüssel bindet die gemerkte Fassung an die Bestellung; fehlt sie oder ist sie nicht zu lesen, ist eine
    // Invariante verletzt.
    if (!read.ok) throw new Error(`printing: printed revision ${read.reason}`);
    previous = read.revision;
  }
  const at = await tx.execute<{ created_at: string }>(sql`
    select to_json(created_at) #>> '{}' as created_at
      from order_revisions
     where tenant_id = ${copy.tenantId} and order_id = ${copy.orderId}
       and revision = ${currentRevision}
  `);
  const changedAt = at.rows[0]?.created_at;
  if (changedAt === undefined) throw new Error('printing: current revision not found');
  return { changed_at: changedAt, previous };
}

async function setJobStatus(
  tx: Tx,
  printer: ResolvedPrinter,
  jobId: string,
  status: Exclude<PrintJobStatus, 'fetched'>,
  now: Date,
): Promise<void> {
  const at = now.toISOString();
  // „Nochmal“ heißt: nicht gedruckt. Der Auftrag wartet wieder wie vor dem Abholen und zählt nirgends als Papier.
  const timestamps =
    status === 'printed'
      ? sql`, confirmed_at = ${at}::timestamptz`
      : status === 'queued'
        ? sql`, fetched_at = null, rendered_revision = null, rendered_event_seq = null`
        : sql``;
  const res = await tx.execute<{ triggered_by: string }>(sql`
    update print_jobs
       set status = ${status}${timestamps}
     where tenant_id = ${printer.tenant_id} and device_id = ${printer.device_id} and id = ${jobId}
    returning triggered_by
  `);
  // Erst die Bestätigung macht aus dem Notdruck „unquittiert gedruckt“ in der Übersicht. Im Protokoll steht sie nicht,
  // die Live-Meldung braucht deshalb ein eigenes Signal (ADR 0076).
  if (status === 'printed' && res.rows[0]?.triggered_by === 'timeout') {
    await notifyTenantChanged(tx);
  }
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
  const orderCopy: OrderCopy = {
    tenantId: printer.tenant_id,
    orderId: job.order_id,
    copyLabel: copy.data,
  };
  let detail: OrderDetailResult;
  let changed: ChangedBon | null = null;
  try {
    detail = await readOrderDetail(tx, job.order_id);
    if (detail.ok && bonType.data === 'changed') {
      changed = await changedBonOf(tx, orderCopy, job.id, detail.detail.current_revision);
    }
  } catch (error) {
    if (isDatabaseError(error)) throw error;
    return { reason: 'order_unreadable', error };
  }
  if (!detail.ok) return { reason: 'order_unreadable', error: undefined };
  const common = { order: detail.detail, restaurant, copy: copy.data };
  // Ausserhalb der Fehlerbehandlung des Auftrags: ein Datenbankfehler laeuft durch wie beim Lesen der Bestellung.
  const reprint =
    bonType.data === 'reprint'
      ? { reprinted_at: job.created_at, first_printed_at: await firstPrintedAt(tx, orderCopy) }
      : null;
  try {
    const lines = renderReceipt(
      changed !== null
        ? { ...common, bon_type: 'changed', changed }
        : reprint === null
          ? { ...common, bon_type: 'initial' }
          : { ...common, bon_type: 'reprint', reprint },
    );
    return { bytes: provider.encode(lines) };
  } catch (error) {
    // Die Meldung kann Bon-Inhalt tragen; geloggt wird nur Typ und Programmstelle (logger.ts).
    return { reason: 'render_failed', error };
  }
}

// Abgeholt, mit der Fassung, aus der der Bon jetzt entstand (Migration 0052): Ein geänderter Bon markiert später gegen
// das, was wirklich in der Küche liegt. Bei erneutem Abholen gilt die neue Fassung, denn auch der Bon ist neu. Dazu das
// letzte Ereignis der Bestellung: Ein Pflicht-Hinweis zählt nur Änderungen danach. Die geteilte Sperre auf der
// Bestellung (stillWanted) hält Änderungen bis hierher an, das Ereignis passt also zum gerenderten Stand.
async function markFetched(
  tx: Tx,
  printer: ResolvedPrinter,
  jobId: string,
  renderedRevision: number | null,
  now: Date,
): Promise<void> {
  await tx.execute(sql`
    update print_jobs
       set status = 'fetched', fetched_at = ${now.toISOString()}::timestamptz,
           rendered_revision = ${renderedRevision},
           rendered_event_seq = (select max(e.seq)
                                   from order_events e
                                  where e.tenant_id = print_jobs.tenant_id and e.order_id = print_jobs.order_id)
     where tenant_id = ${printer.tenant_id} and device_id = ${printer.device_id} and id = ${jobId}
  `);
}

// Höchstens so viele Aufträge zieht ein Abholen zurück, bevor es mit „nichts“ antwortet; die nächste Abholung
// macht weiter. So bleibt eine Anfrage des Druckers kurz, auch wenn viele Bestellungen auf einmal storniert wurden.
const MAX_WITHDRAWN_PER_FETCH = 20;

// Die Bestellung des gesperrten Auftrags, geteilt gesperrt: Ein Storno oder eine Änderung, die sie gerade hält, endet
// erst, dann wird entschieden. Reihenfolge hier erst der Auftrag, dann die Bestellung; Storno, Änderung und Wahl
// sperren nur Bestellungen, die Routen lesen Aufträge ohne Sperre, und die Handler überspringen gesperrte Aufträge
// (`skip locked`). Ein Zyklus bleibt möglich, wo ein Befehl mehrere Bestellungen nacheinander sperrt (das Löschen
// von Kundendaten) und ein Abholen dazwischen zwei Aufträge verschiedener dieser Bestellungen hält; dann bricht die
// Datenbank eine der beiden Transaktionen ab, und das Abholen kommt beim nächsten Mal wieder. Die Sperre hält auch
// die Fassung fest, bis der Bon gerendert ist: Eine Änderung wartet so lange.
type Wanted =
  { readonly wanted: false } | { readonly wanted: true; readonly revision: number | null };

async function stillWanted(tx: Tx, printer: ResolvedPrinter, job: OpenJobRow): Promise<Wanted> {
  const res = await tx.execute<{
    status: string;
    order_type: string;
    current_revision: number;
    acknowledged: boolean;
  }>(sql`
    select status, order_type, current_revision, acknowledged
      from orders
     where tenant_id = ${printer.tenant_id} and id = ${job.order_id}
       for share
  `);
  const order = res.rows[0];
  // Fehlt die Bestellung, bricht das eine Invariante; das Lesen beim Rendern macht den Auftrag dann nicht druckbar.
  if (order === undefined) return { wanted: true, revision: null };
  // Ein Wert, den die Datenbank nicht zulassen dürfte, lässt den Auftrag weiterlaufen: Das Lesen beim Rendern
  // scheitert dann an derselben Bestellung und macht ihn nicht druckbar, statt die Warteschlange anzuhalten.
  const status = OrderStatusSchema.safeParse(order.status);
  const orderType = OrderTypeSchema.safeParse(order.order_type);
  if (!status.success || !orderType.success) return { wanted: true, revision: null };
  // Ein Storno bekommt keinen Bon (ADR 0009).
  if (status.data === 'cancelled') return { wanted: false };
  // Ein geänderter Bon nur für offene Bestellungen (wie beim Anfordern): Ist sie inzwischen beendet, entfällt er.
  if (job.bon_type === 'changed' && isTerminalStatus(status.data)) return { wanted: false };
  // Ebenso der Notdruck einer Bestellung, die ohne Quittieren endete: Sein „bitte noch quittieren“ ginge ins Leere.
  if (job.bon_type === 'initial' && !order.acknowledged && isTerminalStatus(status.data)) {
    return { wanted: false };
  }
  const wanted = { wanted: true, revision: Number(order.current_revision) } as const;
  const copy = PrintCopyLabelSchema.safeParse(job.copy_label);
  // Ein unlesbares Exemplar macht der Renderweg zu `job_unreadable`.
  if (!copy.success) return wanted;
  const fits = receiptCopies(orderType.data).includes(copy.data);
  return fits ? wanted : { wanted: false };
}

export async function fetchNextPrintJob(
  tx: Tx,
  printer: ResolvedPrinter,
  provider: Pick<PrintProvider, 'encode'>,
  now: Date,
): Promise<FetchPrintJobResult> {
  const withdrawn: WithdrawnJob[] = [];
  let job: OpenJobRow | undefined;
  let renderedRevision: number | null;
  for (;;) {
    job = await lockNextOpenJob(tx, printer);
    if (job === undefined) return { kind: 'none', withdrawn };
    const verdict = await stillWanted(tx, printer, job);
    if (verdict.wanted) {
      renderedRevision = verdict.revision;
      break;
    }
    await setJobStatus(tx, printer, job.id, 'withdrawn', now);
    withdrawn.push({ jobId: job.id, orderId: job.order_id });
    if (withdrawn.length >= MAX_WITHDRAWN_PER_FETCH) return { kind: 'none', withdrawn };
  }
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
      withdrawn,
    };
  }
  await markFetched(tx, printer, job.id, renderedRevision, now);
  return {
    kind: 'job',
    jobId: job.id,
    bytes: rendered.bytes,
    refetched: job.status === 'fetched',
    withdrawn,
  };
}

const STATUS_AFTER: Record<PrintConfirmation, Exclude<PrintJobStatus, 'fetched' | 'withdrawn'>> = {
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
