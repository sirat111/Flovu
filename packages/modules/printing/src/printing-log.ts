import type { PrintCopyLabel, RecordUnacknowledgedPrintError } from '@fluvo/schemas';

// Logzeilen des Druck-Moduls: nur ein fester Code und Kennungen, nie Name, Rufnummer, Adresse oder Bon-Inhalt
// (Regel 8). Das Modul kennt den Logger des Servers nicht; die Zeile geht wie die Meldungen des Datenbank-Pools als
// JSON auf stderr.

// Warum ein Nachdruck-Wunsch ohne Auftrag blieb:
//  - open_copy_job: fuer das Exemplar war schon ein Auftrag offen, es entsteht kein zweiter.
//  - no_printer: das Restaurant hat keinen aktiven Drucker.
//  - order_cancelled: die Bestellung wurde nach dem Wunsch storniert; ein Storno bekommt keinen Bon (ADR 0009).
export type ReprintSkipReason = 'open_copy_job' | 'no_printer' | 'order_cancelled';
// Ein geänderter Bon entfällt zusätzlich für eine übergebene oder zugestellte Bestellung (nur offene, FA-11).
export type ChangedBonSkipReason = ReprintSkipReason | 'order_ended';

export interface ReprintSkippedLogEntry {
  readonly level: 'warn';
  readonly event: 'print_reprint_skipped';
  readonly reason: ReprintSkipReason;
  readonly tenant_id: string;
  readonly order_id: string;
  readonly event_id: string;
  readonly copy_label: PrintCopyLabel;
}

export function warnReprintSkipped(
  reason: ReprintSkipReason,
  ids: Pick<ReprintSkippedLogEntry, 'tenant_id' | 'order_id' | 'event_id' | 'copy_label'>,
): void {
  const entry: ReprintSkippedLogEntry = {
    level: 'warn',
    event: 'print_reprint_skipped',
    reason,
    tenant_id: ids.tenant_id,
    order_id: ids.order_id,
    event_id: ids.event_id,
    copy_label: ids.copy_label,
  };
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

// Ein geänderter Bon, der für ein Exemplar entfiel (FA-06 4e), aus denselben Gründen wie ein Nachdruck.
export interface ChangedBonSkippedLogEntry extends Omit<
  ReprintSkippedLogEntry,
  'event' | 'reason'
> {
  readonly event: 'print_changed_bon_skipped';
  readonly reason: ChangedBonSkipReason;
}

export function warnChangedBonSkipped(
  reason: ChangedBonSkipReason,
  ids: Pick<ChangedBonSkippedLogEntry, 'tenant_id' | 'order_id' | 'event_id' | 'copy_label'>,
): void {
  const entry: ChangedBonSkippedLogEntry = {
    level: 'warn',
    event: 'print_changed_bon_skipped',
    reason,
    tenant_id: ids.tenant_id,
    order_id: ids.order_id,
    event_id: ids.event_id,
    copy_label: ids.copy_label,
  };
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

// Eine Fassung, die das Druck-Modul für den Vergleich mit dem Papier der Küche lesen wollte, ist nicht zu lesen. Der
// geänderte Bon geht dann vorsichtshalber an beide Exemplare; nur Kennungen und die Nummer der Fassung.
export interface RevisionUnreadableLogEntry {
  readonly level: 'warn';
  readonly event: 'print_revision_unreadable';
  readonly tenant_id: string;
  readonly order_id: string;
  readonly revision: number;
}

export function warnRevisionUnreadable(
  ids: Pick<RevisionUnreadableLogEntry, 'tenant_id' | 'order_id' | 'revision'>,
): void {
  const entry: RevisionUnreadableLogEntry = {
    level: 'warn',
    event: 'print_revision_unreadable',
    tenant_id: ids.tenant_id,
    order_id: ids.order_id,
    revision: ids.revision,
  };
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

// Warum der erste Bon einer Bestellung entfiel:
//  - no_printer: sie wurde quittiert oder der Notdruck war faellig, aber das Restaurant hat keinen aktiven Drucker
//    (Warnung, dazu eine Meldung).
//  - order_ended: sie war beim Zustellen schon storniert oder beendet (Ende-Regel, ADR 0009); nur eine Info-Zeile.
export type FirstBonSkipReason = 'no_printer' | 'order_ended';

export interface FirstBonSkippedLogEntry {
  readonly level: 'warn' | 'info';
  readonly event: 'print_first_bon_skipped';
  readonly reason: FirstBonSkipReason;
  readonly tenant_id: string;
  readonly order_id: string;
  readonly event_id: string;
}

export function logFirstBonSkipped(
  reason: FirstBonSkipReason,
  ids: Pick<FirstBonSkippedLogEntry, 'tenant_id' | 'order_id' | 'event_id'>,
): void {
  const entry: FirstBonSkippedLogEntry = {
    level: reason === 'no_printer' ? 'warn' : 'info',
    event: 'print_first_bon_skipped',
    reason,
    tenant_id: ids.tenant_id,
    order_id: ids.order_id,
    event_id: ids.event_id,
  };
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

// Das Ende einer Bestellung zog wartende Bons zurück: Nichts ist kaputt, aber „Warum kam kein Bon?“ findet hier die
// Antwort.
export interface PrintJobsWithdrawnLogEntry {
  readonly level: 'info';
  readonly event: 'print_jobs_withdrawn';
  readonly tenant_id: string;
  readonly order_id: string;
  readonly event_id: string;
  readonly job_ids: readonly string[];
}

export function logPrintJobsWithdrawn(
  ids: Pick<PrintJobsWithdrawnLogEntry, 'tenant_id' | 'order_id' | 'event_id' | 'job_ids'>,
): void {
  const entry: PrintJobsWithdrawnLogEntry = {
    level: 'info',
    event: 'print_jobs_withdrawn',
    tenant_id: ids.tenant_id,
    order_id: ids.order_id,
    event_id: ids.event_id,
    job_ids: ids.job_ids,
  };
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}

// Der Notdruck einer Bestellung liess sich nicht festhalten (FA-06 2a). Der Durchlauf meldet nur das Restaurant; welche
// Bestellung es war, steht hier. `reason`: warum der Kern ablehnte; `sqlstate`, wenn es die Datenbank war.
export interface UnacknowledgedPrintFailure {
  readonly reason?: RecordUnacknowledgedPrintError;
  readonly sqlstate?: string;
}

export interface UnacknowledgedPrintFailedLogEntry extends UnacknowledgedPrintFailure {
  readonly level: 'error';
  readonly event: 'unacknowledged_print_failed';
  readonly tenant_id: string;
  readonly order_id: string;
}

export function logUnacknowledgedPrintFailed(
  ids: Pick<UnacknowledgedPrintFailedLogEntry, 'tenant_id' | 'order_id'>,
  cause: UnacknowledgedPrintFailure,
): void {
  const entry: UnacknowledgedPrintFailedLogEntry = {
    level: 'error',
    event: 'unacknowledged_print_failed',
    tenant_id: ids.tenant_id,
    order_id: ids.order_id,
    ...cause,
  };
  process.stderr.write(`${JSON.stringify(entry)}\n`);
}
