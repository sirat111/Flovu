import { sql, type Tx } from '@fluvo/db';
import {
  OrderIdSchema,
  OrderTypeSchema,
  PrintCopyLabelSchema,
  PrintJobStatusSchema,
  PrinterConditionSchema,
  TERMINAL_STATES,
  printCopiesFor,
  type NotPrintedReason,
  type OrderPrintCopiesResponse,
  type PrintCopyState,
  type PrintJobStatus,
  type PrintJobWaitingType,
  type PrinterCondition,
  type PrinterState,
  type PrintingStatusResponse,
  type WaitingPrintJob,
} from '@fluvo/schemas';

// Druckzustand fuer Annahme, Inhaber und den Waechter-Takt. Abgeleitet wird aus Lebenszeichen und gemeldetem Zustand
// der Drucker und aus den Auftraegen; jede Abfrage laeuft in der Tenant-Transaktion des Aufrufers und bindet
// zusaetzlich an `tenant_id` (Regel 6). Fuer den Zustand des Restaurants zaehlen widerrufene Drucker nicht; die Ursache
// eines einzelnen Bons kommt immer von seinem eigenen Drucker, auch einem widerrufenen.

// Ab hier gilt ein offener Bon als wartend, ein abgeholter ohne Bestaetigung als unbestaetigt.
export const JOB_WAITING_AFTER_MS = 30_000;
// Ab hier gilt ein Drucker ohne Abfrage als stumm.
export const PRINTER_SILENT_AFTER_MS = 60_000;
// So lange gilt ein gemeldeter Zustand ohne neue Meldung. Der Drucker meldet ihn bei jeder Abfrage, geschrieben wird
// er mindestens alle zehn Sekunden (`recordPrinterPoll`); bleibt die Meldung eine Minute aus (unlesbarer Body), zaehlt
// der Drucker wieder nach seinem Lebenszeichen.
export const CONDITION_VALID_FOR_MS = 60_000;
// So lange nennt der Status einen fehlgeschlagenen Bon. Zwoelf Stunden decken einen Liefer-Abend mit Vorlauf ab, ohne
// dass der Abend von gestern am naechsten Mittag noch auftaucht; eine feste Spanne braucht weder Geschaeftstag noch
// Zeitzone des Restaurants und bleibt eine Indexabfrage.
export const FAILED_JOB_SHOWN_FOR_MS = 12 * 3_600_000;
// So viele wartende Bons nennt der Status hoechstens; die uebrigen nur als Anzahl.
export const WAITING_LIST_LIMIT = 20;
// Ab hier meldet der Waechter-Takt einen wartenden Bon.
export const JOB_OVERDUE_REPORT_MS = 120_000;

// Bons einer Bestellung im Endzustand (geliefert, uebergeben, nicht abgeholt, storniert) wartet niemand mehr ab: Sie
// stehen weder in der Liste noch beim Waechter, sonst verschwaende ein Rest nie. Die Endzustaende kommen aus dem Kern.
const ORDER_NOT_ENDED = sql`o.status not in ${[...TERMINAL_STATES]}`;

// Was ein aktiver Drucker ueber sich weiss.
export interface PrinterHealthInput {
  readonly last_seen_at: Date | null;
  readonly condition: PrinterCondition | null;
  readonly condition_at: Date | null;
  readonly condition_reported_at: Date | null;
}

// Was ein einzelner Drucker gerade hat: stumm vor gemeldetem Fehler, denn ein stummer Drucker meldet nichts Neues.
type PrinterTrouble = 'silent' | Exclude<PrinterCondition, 'ok'> | null;

function isSilent(lastSeenAt: Date | null, now: Date): boolean {
  return lastSeenAt === null || now.getTime() - lastSeenAt.getTime() >= PRINTER_SILENT_AFTER_MS;
}

// Ein Zustand ohne Meldung in der letzten Minute ist abgelaufen.
function currentCondition(
  printer: Pick<PrinterHealthInput, 'condition' | 'condition_reported_at'>,
  now: Date,
): PrinterCondition | null {
  const reportedAt = printer.condition_reported_at;
  if (reportedAt === null) return null;
  return now.getTime() - reportedAt.getTime() < CONDITION_VALID_FOR_MS ? printer.condition : null;
}

function troubleOf(
  printer: Pick<PrinterHealthInput, 'last_seen_at' | 'condition' | 'condition_reported_at'>,
  now: Date,
): PrinterTrouble {
  if (isSilent(printer.last_seen_at, now)) return 'silent';
  const condition = currentCondition(printer, now);
  if (condition === null || condition === 'ok') return null;
  return condition;
}

const FAULT_CAUSE = {
  paper_out: 'paper_out',
  cover_open: 'cover_open',
  fault: 'other',
} as const;

// Frueher zuerst; `null` (nie gesehen) vor jeder Zeit.
function earlier(a: Date | null, b: Date | null): Date | null {
  if (a === null || b === null) return null;
  return a.getTime() <= b.getTime() ? a : b;
}

// Der schlechteste Drucker zaehlt: stumm vor gestoert vor ok. Unter mehreren stummen nennt der Zustand den, der am
// laengsten schweigt; unter mehreren gestoerten den aeltesten Fehler — er wartet am laengsten auf einen Menschen.
export function derivePrinterState(input: {
  readonly printers: readonly PrinterHealthInput[];
  readonly now: Date;
}): PrinterState {
  const { printers, now } = input;
  if (printers.length === 0) return { state: 'none' };
  const silent = printers.filter((printer) => troubleOf(printer, now) === 'silent');
  const [firstSilent, ...otherSilent] = silent;
  if (firstSilent !== undefined) {
    const seen = otherSilent.reduce<Date | null>(
      (oldest, printer) => earlier(oldest, printer.last_seen_at),
      firstSilent.last_seen_at,
    );
    return { state: 'silent', last_seen_at: seen === null ? null : seen.toISOString() };
  }
  let fault: { readonly cause: Exclude<PrinterCondition, 'ok'>; readonly since: Date } | undefined;
  for (const printer of printers) {
    const trouble = troubleOf(printer, now);
    if (trouble === null || trouble === 'silent') continue;
    // Ohne Zeitpunkt des Wechsels gilt der Fehler seit der letzten Abfrage; nicht stumm heisst, sie gibt es.
    const since = printer.condition_at ?? printer.last_seen_at ?? now;
    if (fault === undefined || since.getTime() < fault.since.getTime()) {
      fault = { cause: trouble, since };
    }
  }
  if (fault !== undefined) {
    return { state: 'fault', cause: FAULT_CAUSE[fault.cause], since: fault.since.toISOString() };
  }
  return { state: 'ok' };
}

const NOT_PRINTED_BECAUSE: Record<Exclude<PrinterTrouble, null>, NotPrintedReason> = {
  silent: 'printer_silent',
  paper_out: 'paper_out',
  cover_open: 'cover_open',
  fault: 'printer_fault',
};

// Ein offener Bon wartet noch, solange er juenger als 30 Sekunden ist oder vor weniger als 30 Sekunden abgeholt wurde:
// Gerade abgeholt heisst, der Drucker arbeitet daran.
function isFreshlyOpen(
  job: {
    readonly status: PrintJobStatus;
    readonly created_at: Date;
    readonly fetched_at: Date | null;
  },
  now: Date,
): boolean {
  const recent = (at: Date) => now.getTime() - at.getTime() < JOB_WAITING_AFTER_MS;
  return (
    recent(job.created_at) ||
    (job.status === 'fetched' && job.fetched_at !== null && recent(job.fetched_at))
  );
}

// Warum ein Bon nicht gedruckt ist, allein aus ihm und seinem eigenen Drucker: endgueltig fehlgeschlagen; der Drucker
// widerrufen (er holt nie mehr ab), stumm oder mit einem gemeldeten Fehler; abgeholt und seit 30 Sekunden nicht
// bestaetigt; sonst wartet er noch. Ein Fehler des Druckers geht vor „unbestaetigt“: Ihn behebt ein Mensch am Geraet.
export function printJobCauseOf(input: {
  readonly job: { readonly status: PrintJobStatus; readonly fetched_at: Date | null };
  readonly printer: Pick<
    PrinterHealthInput,
    'last_seen_at' | 'condition' | 'condition_reported_at'
  > & { readonly revoked: boolean };
  readonly now: Date;
}): NotPrintedReason {
  const { job, printer, now } = input;
  if (job.status === 'failed') return 'failed';
  if (printer.revoked) return 'printer_revoked';
  const trouble = troubleOf(printer, now);
  if (trouble !== null) return NOT_PRINTED_BECAUSE[trouble];
  if (
    job.status === 'fetched' &&
    job.fetched_at !== null &&
    now.getTime() - job.fetched_at.getTime() >= JOB_WAITING_AFTER_MS
  ) {
    return 'fetched_unconfirmed';
  }
  return 'still_waiting';
}

// Zeiten als ISO-Text aus `to_json`, damit sie nicht an der Darstellung des Treibers haengen.
function dateOrNull(value: string | null): Date | null {
  return value === null ? null : new Date(value);
}

// Ein unbekannter Wert ist ein Fehler der Datenbank, nicht des Druckers: Der CHECK laesst nur die Zustandsarten zu.
function conditionOf(value: string | null): PrinterCondition | null {
  return value === null ? null : PrinterConditionSchema.parse(value);
}

function minusMs(now: Date, ms: number): string {
  return new Date(now.getTime() - ms).toISOString();
}

type PrinterRow = {
  last_seen_at: string | null;
  printer_condition: string | null;
  printer_condition_at: string | null;
  printer_condition_reported_at: string | null;
};

async function readActivePrinters(tx: Tx, tenantId: string): Promise<PrinterHealthInput[]> {
  const res = await tx.execute<PrinterRow>(sql`
    select to_json(last_seen_at) #>> '{}' as last_seen_at,
           printer_condition,
           to_json(printer_condition_at) #>> '{}' as printer_condition_at,
           to_json(printer_condition_reported_at) #>> '{}' as printer_condition_reported_at
      from devices
     where tenant_id = ${tenantId} and kind = 'printer' and revoked_at is null
  `);
  return res.rows.map((row) => ({
    last_seen_at: dateOrNull(row.last_seen_at),
    condition: conditionOf(row.printer_condition),
    condition_at: dateOrNull(row.printer_condition_at),
    condition_reported_at: dateOrNull(row.printer_condition_reported_at),
  }));
}

// Ein Auftrag mit dem Zustand seines Druckers, wie ihn `printJobCauseOf` braucht.
type JobWithPrinterRow = {
  status: string;
  fetched_at: string | null;
  printer_revoked: boolean;
  last_seen_at: string | null;
  printer_condition: string | null;
  printer_condition_reported_at: string | null;
};

function causeOfRow(row: JobWithPrinterRow, now: Date): NotPrintedReason {
  return printJobCauseOf({
    job: {
      status: PrintJobStatusSchema.parse(row.status),
      fetched_at: dateOrNull(row.fetched_at),
    },
    printer: {
      revoked: row.printer_revoked,
      last_seen_at: dateOrNull(row.last_seen_at),
      condition: conditionOf(row.printer_condition),
      condition_reported_at: dateOrNull(row.printer_condition_reported_at),
    },
    now,
  });
}

// Spalten des Druckers zu `pj`/`d` fuer `causeOfRow`.
const JOB_WITH_PRINTER_COLUMNS = sql`
  pj.status,
  to_json(pj.fetched_at) #>> '{}' as fetched_at,
  d.revoked_at is not null as printer_revoked,
  to_json(d.last_seen_at) #>> '{}' as last_seen_at,
  d.printer_condition,
  to_json(d.printer_condition_reported_at) #>> '{}' as printer_condition_reported_at
`;

type WaitingRow = JobWithPrinterRow & {
  order_id: string;
  order_number: string;
  copy_label: string;
  created_at: string;
  total: string;
};

// Offene Bons ab 30 Sekunden (ein abgeholter erst 30 Sekunden nach dem Abholen) und fehlgeschlagene der letzten zwoelf
// Stunden, aelteste zuerst und gedeckelt; die Gesamtzahl kommt in derselben Abfrage mit. Nur Bestellungen, die nicht in
// einem Endzustand sind. Ein fehlgeschlagener Bon faellt heraus, sobald fuer dasselbe Exemplar ein neuerer Auftrag offen,
// gedruckt oder ebenfalls fehlgeschlagen ist: Der neuere steht dann selbst in der Liste (oder wartet noch keine 30
// Sekunden), und je Exemplar steht hoechstens ein Eintrag da. Ein neuerer zurueckgezogener Auftrag verdeckt ihn nicht.
//
// Offene und fehlgeschlagene Bons sind zwei getrennte Zweige: So liest jeder nur seinen Teil-Index
// (`print_jobs_open_copy_uq`, `print_jobs_failed_recent_idx`); ein gemeinsames `or` liesse die Datenbank jeden Auftrag
// des Restaurants lesen.
async function readWaitingJobs(
  tx: Tx,
  tenantId: string,
  now: Date,
): Promise<{ readonly waiting: WaitingPrintJob[]; readonly total: number }> {
  const waitingSince = minusMs(now, JOB_WAITING_AFTER_MS);
  const res = await tx.execute<WaitingRow>(sql`
    select pj.order_id,
           o.order_number,
           pj.copy_label,
           to_json(pj.created_at) #>> '{}' as created_at,
           ${JOB_WITH_PRINTER_COLUMNS},
           count(*) over () as total
      from (
        select id, tenant_id, order_id, device_id, copy_label, status, created_at, fetched_at
          from print_jobs
         where tenant_id = ${tenantId}
           and status in ('queued', 'fetched')
           and created_at <= ${waitingSince}::timestamptz
           and (status <> 'fetched' or fetched_at is null or fetched_at <= ${waitingSince}::timestamptz)
        union all
        select failed.id, failed.tenant_id, failed.order_id, failed.device_id, failed.copy_label, failed.status,
               failed.created_at, failed.fetched_at
          from print_jobs failed
         where failed.tenant_id = ${tenantId}
           and failed.status = 'failed'
           and failed.created_at > ${minusMs(now, FAILED_JOB_SHOWN_FOR_MS)}::timestamptz
           and not exists (
             select 1
               from print_jobs newer
              where newer.tenant_id = failed.tenant_id and newer.order_id = failed.order_id
                and newer.copy_label = failed.copy_label
                and newer.status in ('queued', 'fetched', 'printed', 'failed')
                and (newer.created_at, newer.id) > (failed.created_at, failed.id)
           )
      ) pj
      join orders o on o.tenant_id = pj.tenant_id and o.id = pj.order_id
      join devices d on d.tenant_id = pj.tenant_id and d.id = pj.device_id
     where ${ORDER_NOT_ENDED}
     order by pj.created_at, pj.id
     limit ${WAITING_LIST_LIMIT}
  `);
  const waiting = res.rows.map((row) => ({
    order_id: row.order_id,
    order_number: row.order_number,
    copy_label: PrintCopyLabelSchema.parse(row.copy_label),
    cause: causeOfRow(row, now),
    waiting_since: new Date(row.created_at).toISOString(),
  }));
  return { waiting, total: Number(res.rows[0]?.total ?? 0) };
}

export async function readPrintingStatus(
  tx: Tx,
  tenantId: string,
  now: Date,
): Promise<PrintingStatusResponse> {
  const printers = await readActivePrinters(tx, tenantId);
  const { waiting, total } = await readWaitingJobs(tx, tenantId, now);
  return {
    printer: derivePrinterState({ printers, now }),
    waiting,
    waiting_more: Math.max(0, total - waiting.length),
    checked_at: now.toISOString(),
  };
}

// Der neueste Auftrag eines Exemplars mit dem Zustand seines Druckers.
type CopyJobRow = JobWithPrinterRow & {
  copy_label: string;
  created_at: string;
  confirmed_at: string | null;
};

function copyStateOf(job: CopyJobRow | undefined, now: Date): PrintCopyState {
  if (job === undefined) return { state: 'not_requested' };
  const status = PrintJobStatusSchema.parse(job.status);
  switch (status) {
    case 'withdrawn':
      return { state: 'not_requested' };
    case 'printed': {
      // Gedruckt zaehlt erst mit Bestaetigung; ohne Zeit waere die Zeile in sich kaputt.
      if (job.confirmed_at === null) throw new Error('printed print job without confirmed_at');
      return { state: 'printed', at: new Date(job.confirmed_at).toISOString() };
    }
    case 'failed':
      return { state: 'not_printed', reason: 'failed' };
    case 'queued':
    case 'fetched': {
      const open = {
        status,
        created_at: new Date(job.created_at),
        fetched_at: dateOrNull(job.fetched_at),
      };
      if (isFreshlyOpen(open, now)) return { state: 'waiting' };
      return { state: 'not_printed', reason: causeOfRow(job, now) };
    }
  }
}

// `null`: Die Bestellung gibt es in diesem Restaurant nicht. Eine ungueltige ID ist ebenso unbekannt.
export async function readOrderPrintCopies(
  tx: Tx,
  tenantId: string,
  orderId: string,
  now: Date,
): Promise<OrderPrintCopiesResponse | null> {
  const id = OrderIdSchema.safeParse(orderId);
  if (!id.success) return null;
  const orders = await tx.execute<{ order_type: string }>(sql`
    select order_type from orders where tenant_id = ${tenantId} and id = ${id.data}
  `);
  const order = orders.rows[0];
  if (order === undefined) return null;
  const copies = printCopiesFor(OrderTypeSchema.parse(order.order_type));
  const res = await tx.execute<CopyJobRow>(sql`
    select distinct on (pj.copy_label)
           pj.copy_label,
           to_json(pj.created_at) #>> '{}' as created_at,
           to_json(pj.confirmed_at) #>> '{}' as confirmed_at,
           ${JOB_WITH_PRINTER_COLUMNS}
      from print_jobs pj
      join devices d on d.tenant_id = pj.tenant_id and d.id = pj.device_id
     where pj.tenant_id = ${tenantId} and pj.order_id = ${id.data}
     order by pj.copy_label, pj.created_at desc, pj.id desc
  `);
  const newest = new Map(res.rows.map((row) => [row.copy_label, row]));
  return {
    copies: copies.map((copyLabel) => ({
      copy_label: copyLabel,
      state: copyStateOf(newest.get(copyLabel), now),
    })),
  };
}

// Ein offener Auftrag, der laenger als `JOB_OVERDUE_REPORT_MS` wartet, mit der vermutlichen Ursache.
export interface OverduePrintJob {
  readonly jobId: string;
  readonly tenantId: string;
  readonly orderId: string;
  readonly errorType: PrintJobWaitingType;
}

type OverdueRow = JobWithPrinterRow & {
  id: string;
  order_id: string;
};

// Fuer die Meldung ist „wartet noch“ und „abgeholt, unbestaetigt“ dasselbe: kein Fehler am Drucker erkennbar.
function waitingTypeOf(cause: NotPrintedReason): PrintJobWaitingType {
  switch (cause) {
    case 'printer_silent':
    case 'paper_out':
    case 'cover_open':
    case 'printer_fault':
    case 'printer_revoked':
      return cause;
    case 'still_waiting':
    case 'fetched_unconfirmed':
      return 'job_waiting';
    case 'failed':
      // Die Abfrage liest nur offene Auftraege; ein fehlgeschlagener waere ein Programmierfehler.
      throw new Error('overdue print job with status failed');
  }
}

// Die Ursache kommt vom Drucker des Auftrags, nicht vom Zustand des Restaurants: Bei zwei Druckern wartet ein Bon nur
// auf seinen. Nur Bestellungen, die nicht in einem Endzustand sind; die am laengsten wartenden zuerst, hoechstens
// `limit` (der Aufrufer nennt, wie viele er sich merken kann).
export async function findOverduePrintJobs(
  tx: Tx,
  tenantId: string,
  now: Date,
  limit: number,
): Promise<readonly OverduePrintJob[]> {
  const res = await tx.execute<OverdueRow>(sql`
    select pj.id,
           pj.order_id,
           ${JOB_WITH_PRINTER_COLUMNS}
      from print_jobs pj
      join orders o on o.tenant_id = pj.tenant_id and o.id = pj.order_id
      join devices d on d.tenant_id = pj.tenant_id and d.id = pj.device_id
     where pj.tenant_id = ${tenantId}
       and ${ORDER_NOT_ENDED}
       and pj.status in ('queued', 'fetched')
       and pj.created_at <= ${minusMs(now, JOB_OVERDUE_REPORT_MS)}::timestamptz
     order by pj.created_at, pj.id
     limit ${limit}
  `);
  return res.rows.map((row) => ({
    jobId: row.id,
    tenantId,
    orderId: row.order_id,
    errorType: waitingTypeOf(causeOfRow(row, now)),
  }));
}
