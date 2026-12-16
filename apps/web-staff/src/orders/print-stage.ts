import {
  OPEN_STATES,
  type NotPrintedReason,
  type OrderDetail,
  type PrintCopyLabel,
  type PrinterState,
  type PrintingStatusResponse,
} from '@fluvo/schemas';
import type { OrderPrintCopiesApi } from '../api/printing';
import { usePrintCopies, type PrintCopies } from '../printing/use-print-copies';
import { formatClock } from './format';
import { needsAcknowledgement } from './needs-ack';

// Stand des Bons in der zweiten Wellen-Stufe des Detailblatts (Prototyp annahme-uebersicht `stages()`): aus dem
// Zustand der angeforderten Exemplare — eines nicht gedruckt, eines wartet, sonst gedruckt mit der Uhrzeit des
// spätesten. Ohne Auftrag und ohne Drucker „Kein Drucker eingerichtet“. `null`, solange nichts geladen ist oder es
// nichts zu sagen gibt: dann behauptet die Stufe nichts zum Druck.
export function printStageText(
  copies: PrintCopies | null,
  printer: PrinterState | null,
  timezone: string,
): string | null {
  if (copies === null) return null;
  const states = copies.map((copy) => copy.state).filter((s) => s.state !== 'not_requested');
  if (states.length === 0) return printer?.state === 'none' ? 'Kein Drucker eingerichtet' : null;
  if (states.some((s) => s.state === 'not_printed')) return 'Bon nicht gedruckt';
  let latest: string | null = null;
  for (const s of states) {
    if (s.state !== 'printed') return 'Bon wird gedruckt';
    if (latest === null || Date.parse(s.at) > Date.parse(latest)) latest = s.at;
  }
  return latest === null ? null : `Bon gedruckt ${formatClock(latest, timezone)}`;
}

export interface NotPrintedCopy {
  readonly copy: PrintCopyLabel;
  readonly reason: NotPrintedReason;
}

export interface SheetPrintStage {
  readonly text: string | null;
  // Nicht gedruckte Exemplare, je mit dem Handgriff unter den Stufen.
  readonly notPrinted: readonly NotPrintedCopy[];
}

function notPrintedOf(copies: PrintCopies | null): readonly NotPrintedCopy[] {
  const out: NotPrintedCopy[] = [];
  for (const copy of copies ?? []) {
    if (copy.state.state === 'not_printed') {
      out.push({ copy: copy.copy_label, reason: copy.state.reason });
    }
  }
  return out;
}

// Lädt die Exemplare der Bestellung nur, solange ihr Stand zu sehen ist — das gezeigte Detail (`shown`, `null` bei
// verdecktem oder noch nicht geladenem Blatt) ist nicht abgeschlossen —, neu bei einem neuen Stand der Seite, und nennt
// den Stand des Bons. Ohne Quittieren gibt es ihn nur, wenn der Bon schon von selbst angefordert wurde (FA-06 2a).
export function useSheetPrintStage(
  api: OrderPrintCopiesApi | undefined,
  orderId: string,
  status: PrintingStatusResponse | null,
  timezone: string,
  onSessionExpired: () => void,
  shown: OrderDetail | null,
): SheetPrintStage {
  const visible = shown !== null && OPEN_STATES.includes(shown.status);
  const { copies } = usePrintCopies(
    api,
    orderId,
    // Mit dem Quittieren kann der Bon entstehen: Dann wird neu gefragt.
    `${status?.checked_at ?? ''}:${shown !== null && needsAcknowledgement(shown)}`,
    onSessionExpired,
    visible,
  );
  return {
    text: printStageText(copies, status?.printer ?? null, timezone),
    notPrinted: notPrintedOf(copies),
  };
}
