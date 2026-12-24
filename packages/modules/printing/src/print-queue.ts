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
  PrintCopyLabelSchema,
  type PrintCopyLabel,
  type PrintJobStatus,
  type PrinterCondition,
  type TenantProfile,
} from '@fluvo/schemas';
import type { PrintConfirmation, PrintProvider } from './print-provider.js';
import { CONDITION_VALID_FOR_MS } from './printer-health.js';
import { holdsCopy, onPaper, orderWantsBon, wantedByOrder } from './paper-rule.js';
import type { PreviousRevision } from './receipt-diff.js';
import { receiptCopies, renderReceipt, type ChangedBon, type HandedOut } from './receipt-layout.js';
import { BON_TEXT_EVENTS } from './reprint-copies.js';

// Warteschlange eines Druckers (ADR 0056 Punkt 6, ADR 0058). Jede Funktion laeuft in der Tenant-Transaktion des
// Aufrufers; jede Abfrage bindet zusaetzlich an `tenant_id` UND `device_id` (Regel 6), damit ein Drucker nur die
// Auftraege sieht, die auf ihn warten. Nur was ein Exemplar ueber alle Drucker betrifft (offener Auftrag, erster Druck),
// bindet an `tenant_id`, Bestellung und Exemplar. Gedruckt zaehlt erst nach der Bestaetigung; der Bon entsteht beim
// Abholen aus dem heutigen Stand von Bestellung und Restaurant.

type SqlFragment = ReturnType<typeof sql>;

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

// Ein Auftrag, den das Abholen zurückgezogen hat: Seine Bestellung ist storniert oder beendet, oder das Exemplar passt
// nach einem Wechsel der Bestellart nicht mehr zu ihr.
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
  | ({ readonly kind: 'withdrawn' } & WithdrawnJob)
  | { readonly kind: 'none' };

// Die Aufträge, die für diesen Drucker offen sind.
function openForPrinter(printer: ResolvedPrinter): SqlFragment {
  return sql`(j.tenant_id = ${printer.tenant_id} and j.device_id = ${printer.device_id}
    and j.status in ('queued', 'fetched'))`;
}

// Zuerst ein schon abgeholter, unbestaetigter Auftrag (der Drucker hat ihn nach Stromausfall nie gedruckt), sonst
// der aelteste wartende; bei gleicher Zeit Station vor Fahrer/Kunde, dann die ID, damit die Wahl stabil bleibt.
const NEXT_FIRST = sql`(j.status = 'fetched') desc, j.created_at,
  case j.copy_label when 'station' then 0 when 'fahrer_kunde' then 1 else 2 end, j.id`;

// Der Auftrag, den dieser Drucker als Nächstes bekommt; `null`: keiner. Wird je Drucker alle paar Sekunden gefragt, ohne
// Sperre. Ein Auftrag, den seine Bestellung nicht mehr will, zählt nicht, auch bevor der Verteiler ihn zurückgezogen hat
// (`wantedByOrder`); das Abholen zieht ihn zurück.
export async function nextOpenPrintJob(tx: Tx, printer: ResolvedPrinter): Promise<string | null> {
  const res = await tx.execute<{ id: string }>(sql`
    select j.id
      from print_jobs j
     where ${openForPrinter(printer)} and ${wantedByOrder(sql`j`)}
     order by ${NEXT_FIRST}
     limit 1
  `);
  return res.rows[0]?.id ?? null;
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

// Zeiten als ISO-Text aus `to_json`, damit sie nicht an der Darstellung des Treibers haengen.
type OpenJobRow = {
  id: string;
  order_id: string;
  copy_label: string;
  bon_type: string;
  status: string;
  created_at: string;
  fetched_at: string | null;
};

// Mit `jobId` genau dieser Auftrag, wenn er fuer den Drucker noch offen ist, sonst der naechste (`NEXT_FIRST`). Die
// Zeilensperre haelt eine zweite, gleichzeitige Abholung desselben Druckers an.
async function lockOpenJob(
  tx: Tx,
  printer: ResolvedPrinter,
  jobId: string | undefined,
): Promise<OpenJobRow | undefined> {
  const res = await tx.execute<OpenJobRow>(sql`
    select j.id, j.order_id, j.copy_label, j.bon_type, j.status,
           to_json(j.created_at) #>> '{}' as created_at, to_json(j.fetched_at) #>> '{}' as fetched_at
      from print_jobs j
     where ${openForPrinter(printer)} and ${isJob(jobId)}
     order by ${NEXT_FIRST}
     limit 1
       for update
  `);
  return res.rows[0];
}

// Ohne Kennung des Druckers kommt jeder Auftrag in Frage.
function isJob(jobId: string | undefined): SqlFragment {
  return jobId === undefined ? sql`true` : sql`j.id = ${jobId}`;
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
  const previous =
    revision === null ? null : await readPrintedRevision(tx, copy.orderId, Number(revision));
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

// Der Fremdschlüssel bindet die gemerkte Fassung an die Bestellung; fehlt sie oder ist sie nicht zu lesen, ist eine
// Invariante verletzt.
async function readPrintedRevision(
  tx: Tx,
  orderId: string,
  revision: number,
): Promise<PreviousRevision> {
  const read = await readRevisionPositions(tx, orderId, revision);
  if (!read.ok) throw new Error(`printing: printed revision ${read.reason}`);
  return read.revision;
}

// Was sich an der Bestellung geändert hat, wenn der Drucker denselben Auftrag erneut holt; `null`: nichts. Gezählt wird
// ab dem Anlegen des Auftrags, nicht ab dem letzten Abholen: Wer nur den ersten von drei Bons hat, darf den dritten nicht
// für denselben halten. Eine neue Fassung zählt, und jedes Ereignis, das den Bon ohne neue Fassung ändert
// (`BON_TEXT_EVENTS`); beim Vergleich der Ereignisse deckt die gemerkte Folgenummer den Fall ab, dass eine Änderung vor
// dem Auftrag begann und erst nach dem Abholen fertig wurde. Markiert wird gegen die Fassung, die zuletzt an den Drucker
// ging.
async function changedSinceQueued(
  tx: Tx,
  copy: OrderCopy,
  jobId: string,
  currentRevision: number,
): Promise<ChangedBon | null> {
  const res = await tx.execute<{ handed_out_revision: number; changed_at: string | null }>(sql`
    select coalesce(j.rendered_revision, j.revision) as handed_out_revision,
           to_json(greatest(
             (select r.created_at from order_revisions r
               where r.tenant_id = j.tenant_id and r.order_id = j.order_id
                 and r.revision = ${currentRevision} and r.revision > j.revision),
             (select max(e.occurred_at) from order_events e
               where e.tenant_id = j.tenant_id and e.order_id = j.order_id
                 and e.type in ${[...BON_TEXT_EVENTS]}
                 and (e.occurred_at > j.created_at or e.seq > j.rendered_event_seq))
           )) #>> '{}' as changed_at
      from print_jobs j
     where j.tenant_id = ${copy.tenantId} and j.order_id = ${copy.orderId} and j.id = ${jobId}
  `);
  const row = res.rows[0];
  if (row === undefined) throw new Error('printing: refetched job not found');
  if (row.changed_at === null) return null;
  const handedOut = Number(row.handed_out_revision);
  return {
    changed_at: row.changed_at,
    previous:
      handedOut === currentRevision ? null : await readPrintedRevision(tx, copy.orderId, handedOut),
  };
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
  let handedOut: HandedOut | null = null;
  try {
    detail = await readOrderDetail(tx, job.order_id);
    if (detail.ok) {
      const currentRevision = detail.detail.current_revision;
      if (bonType.data === 'changed') {
        changed = await changedBonOf(tx, orderCopy, job.id, currentRevision);
      }
      // Schon einmal abgeholt und nie bestätigt: Vielleicht liegt der Bon schon in der Küche, dieser hier sagt es.
      if (job.status === 'fetched') {
        handedOut = {
          at: job.fetched_at ?? job.created_at,
          changed: await changedSinceQueued(tx, orderCopy, job.id, currentRevision),
        };
      }
    }
  } catch (error) {
    if (isDatabaseError(error)) throw error;
    return { reason: 'order_unreadable', error };
  }
  if (!detail.ok) return { reason: 'order_unreadable', error: undefined };
  const common = {
    order: detail.detail,
    restaurant,
    copy: copy.data,
    ...(handedOut === null ? {} : { handed_out: handedOut }),
  };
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

async function stillWanted(
  tx: Tx,
  printer: ResolvedPrinter,
  job: Pick<OpenJobRow, 'order_id' | 'bon_type' | 'copy_label'>,
): Promise<Wanted> {
  const res = await tx.execute<{
    status: string;
    order_type: string;
    current_revision: number;
  }>(sql`
    select status, order_type, current_revision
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
  if (!orderWantsBon(status.data, job.bon_type)) return { wanted: false };
  const wanted = { wanted: true, revision: Number(order.current_revision) } as const;
  const copy = PrintCopyLabelSchema.safeParse(job.copy_label);
  // Ein unlesbares Exemplar macht der Renderweg zu `job_unreadable`.
  if (!copy.success) return wanted;
  const fits = receiptCopies(orderType.data).includes(copy.data);
  return fits ? wanted : { wanted: false };
}

// Mit `jobId` (die Kennung, die der Drucker zurückgibt) genau dieser Auftrag oder keiner: Ein anderer Bon unter dieser
// Kennung würde beim Bestätigen dem falschen Auftrag zugerechnet. Ohne sie der nächste.
export async function fetchNextPrintJob(
  tx: Tx,
  printer: ResolvedPrinter,
  provider: Pick<PrintProvider, 'encode'>,
  now: Date,
  jobId?: string,
): Promise<FetchPrintJobResult> {
  const withdrawn: WithdrawnJob[] = [];
  let job: OpenJobRow | undefined;
  let renderedRevision: number | null;
  for (;;) {
    job = await lockOpenJob(tx, printer, jobId);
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
// worauf sich die Bestaetigung bezieht. Mit `jobId` (die Kennung, die der Drucker zurueckgibt) nur genau dieser: Eine
// verspaetete Bestaetigung hakt so nie den Bon einer anderen Bestellung ab. Ohne sie der am laengsten abgeholte.
export async function confirmPrintJob(
  tx: Tx,
  printer: ResolvedPrinter,
  confirmation: PrintConfirmation,
  now: Date,
  jobId?: string,
): Promise<ConfirmPrintJobResult> {
  const res = await tx.execute<{
    id: string;
    order_id: string;
    bon_type: string;
    copy_label: string;
  }>(sql`
    select j.id, j.order_id, j.bon_type, j.copy_label
      from print_jobs j
     where j.tenant_id = ${printer.tenant_id} and j.device_id = ${printer.device_id}
       and j.status = 'fetched' and ${isJob(jobId)}
     order by j.fetched_at, j.created_at, j.id
     limit 1
       for update
  `);
  const job = res.rows[0];
  if (job === undefined) return { kind: 'none' };
  // Nicht gedruckt, und die Bestellung will den Bon nicht mehr: Er wartet nicht noch einmal. Der Rückzug beim Ende ist
  // schon vorbei, und die Abfrage böte ihn nie wieder an.
  if (confirmation === 'retry' && !(await stillWanted(tx, printer, job)).wanted) {
    await setJobStatus(tx, printer, job.id, 'withdrawn', now);
    return { kind: 'withdrawn', jobId: job.id, orderId: job.order_id };
  }
  await setJobStatus(tx, printer, job.id, STATUS_AFTER[confirmation], now);
  return { kind: 'confirmed', jobId: job.id, orderId: job.order_id, confirmation };
}
