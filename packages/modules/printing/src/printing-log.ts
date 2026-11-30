import type { PrintCopyLabel } from '@fluvo/schemas';

// Warnzeilen des Druck-Moduls: nur ein fester Code und Kennungen, nie Name, Rufnummer, Adresse oder Bon-Inhalt
// (Regel 8). Das Modul kennt den Logger des Servers nicht; die Zeile geht wie die Meldungen des Datenbank-Pools als
// JSON auf stderr.

// Warum ein Nachdruck-Wunsch ohne Auftrag blieb:
//  - open_copy_job: fuer das Exemplar war schon ein Auftrag offen, es entsteht kein zweiter.
//  - no_printer: das Restaurant hat keinen aktiven Drucker.
//  - order_cancelled: die Bestellung wurde nach dem Wunsch storniert; ein Storno bekommt keinen Bon (ADR 0009).
export type ReprintSkipReason = 'open_copy_job' | 'no_printer' | 'order_cancelled';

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
