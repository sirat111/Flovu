import type { PrintCopyLabel, PrintCopyState } from '@fluvo/schemas';
import { AlertIcon, ClockIcon, TickIcon } from '../icons';
import { useInOperatorAccess } from '../operator/write-lock';
import { formatClock } from '../orders/format';
import { notPrintedText, type PrintNotePage } from '../printing/print-status-texts';
import { COPY_TEXT } from './print-texts';

// Zustand eines Bon-Exemplars vom Server (Prototyp annahme-heute `printNotesHtml`): wartet („wird gedruckt“),
// gedruckt mit Uhrzeit und Bestätigung des Druckers, nicht gedruckt mit Ursache und Handgriff. Ein nicht
// angefordertes Exemplar nennt nichts.

export function CopyStateNote({
  copy,
  state,
  timezone,
  page = 'today',
  waitsForAcknowledgement = false,
}: {
  readonly copy: PrintCopyLabel;
  readonly state: PrintCopyState;
  readonly timezone: string;
  // Seite des Blatts; in der Übersicht führt „noch einmal drucken“ nach „Heute“.
  readonly page?: PrintNotePage | undefined;
  // Noch nicht quittiert: „noch einmal drucken“ geht erst danach.
  readonly waitsForAcknowledgement?: boolean;
}) {
  const inAccess = useInOperatorAccess();
  const label = COPY_TEXT[copy].label;
  switch (state.state) {
    case 'not_requested':
      return null;
    case 'waiting':
      return (
        <div className="note note--info">
          <ClockIcon />
          <div>
            <b>{label} wird gedruckt</b>
          </div>
        </div>
      );
    case 'printed':
      return (
        <div className="note note--info">
          <TickIcon />
          <div>
            <b>{label} gedruckt</b>
            <span>{formatClock(state.at, timezone)}, vom Drucker bestätigt.</span>
          </div>
        </div>
      );
    case 'not_printed':
      return (
        <div className="note note--error">
          <AlertIcon />
          <div>
            <b>{label} nicht gedruckt</b>
            <span>{notPrintedText(state.reason, page, { inAccess, waitsForAcknowledgement })}</span>
          </div>
        </div>
      );
  }
}
