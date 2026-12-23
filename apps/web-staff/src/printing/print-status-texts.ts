import type {
  NotPrintedReason,
  PrintCopyLabel,
  PrinterState,
  WaitingPrintJob,
} from '@fluvo/schemas';
import { formatClock } from '../orders/format';
import type { ShellView } from '../view-url';

// Wortlaute zum Druckzustand (Prototyp annahme-heute `printAlertsHtml`/`printNotesHtml`), die eine Stelle für Hinweis
// oben, Detailblätter und Bestätigung: Name des Exemplars, Ursache eines nicht gedruckten Bons mit Handgriff und der
// Hinweis zum gestörten Drucker. Nur Nummer und Exemplar, keine Personendaten (Regel 8).

export const COPY_NAME: Readonly<Record<PrintCopyLabel, string>> = {
  station: 'Station',
  fahrer_kunde: 'Fahrer/Kunde',
  single: 'Bon',
};

// Die Meldung eines gestörten Druckers in wenigen Worten; `null`, wenn er läuft oder keiner da ist.
export function printerFaultCause(printer: PrinterState): string | null {
  switch (printer.state) {
    case 'silent':
      return 'Drucker antwortet nicht';
    case 'fault':
      if (printer.cause === 'paper_out') return 'Papier leer';
      if (printer.cause === 'cover_open') return 'Deckel offen';
      return 'Drucker meldet eine Störung';
    case 'ok':
    case 'none':
      return null;
  }
}

export interface PrintNoteText {
  readonly title: string;
  readonly detail: string;
}

const PRINTS_THEN = 'der Bon druckt dann von selbst.';
const REVOKED = 'Drucker ist abgemeldet und druckt nicht mehr.';

// Warum ein Exemplar nicht gedruckt ist, mit dem Handgriff. „Druckt dann von selbst“ nur, wo der Bon nach dem
// Handgriff wirklich von selbst kommt: Ein abgemeldeter Drucker holt nie mehr ab, ein unbestätigt geholter Bon kann
// schon auf dem Tresen liegen, ein abgelehnter muss noch einmal gedruckt werden. `Record` über alle Gründe: ein neuer
// Grund des Servers muss hier einen Text bekommen.
export const NOT_PRINTED_TEXT: Readonly<Record<NotPrintedReason, string>> = {
  paper_out: `Papier leer. Papier einlegen, ${PRINTS_THEN}`,
  cover_open: `Deckel offen. Deckel schließen, ${PRINTS_THEN}`,
  printer_silent: `Drucker antwortet nicht. Strom und Netzkabel prüfen, ${PRINTS_THEN}`,
  printer_fault: `Drucker meldet eine Störung. Aus- und wieder einschalten, ${PRINTS_THEN}`,
  still_waiting: `Drucker holt den Bon nicht ab. Drucker prüfen, ${PRINTS_THEN}`,
  printer_revoked: `${REVOKED} Bon von Hand schreiben und den Inhaber ansprechen.`,
  fetched_unconfirmed:
    'Drucker hat den Bon geholt, aber nicht bestätigt. Am Drucker nachsehen; fehlt der Bon, noch einmal drucken.',
  failed: 'Drucken hat nicht geklappt. Bitte noch einmal drucken.',
};

// Dieselbe Störung als Ursache eines nicht gedruckten Bons; `null`, wenn der Drucker läuft oder keiner da ist.
export function printerFaultReason(printer: PrinterState): NotPrintedReason | null {
  switch (printer.state) {
    case 'silent':
      return 'printer_silent';
    case 'fault':
      if (printer.cause === 'paper_out' || printer.cause === 'cover_open') return printer.cause;
      return 'printer_fault';
    case 'ok':
    case 'none':
      return null;
  }
}

// Seite, auf der ein Hinweis steht: Den Druckknopf gibt es nur im Blatt auf „Heute“, also nennt die Übersicht den Weg
// dorthin, wo noch einmal gedruckt werden muss.
export type PrintNotePage = Extract<ShellView, 'orders' | 'today'>;

const REPRINT_IN_TODAY: Partial<Record<NotPrintedReason, string>> = {
  fetched_unconfirmed:
    'Drucker hat den Bon geholt, aber nicht bestätigt. Am Drucker nachsehen; fehlt der Bon, unter „Heute“ noch einmal drucken.',
  failed: 'Drucken hat nicht geklappt. Unter „Heute“ noch einmal drucken.',
};

// Vor dem Quittieren lehnt der Server einen Nachdruck ab; das Quittieren selbst druckt einen schon abgeholten oder
// gescheiterten Bon nicht noch einmal (FA-06 2a).
function reprintAfterAcknowledging(reason: NotPrintedReason, page: PrintNotePage): string | null {
  const where = page === 'orders' ? 'unter „Heute“' : 'hier';
  switch (reason) {
    case 'fetched_unconfirmed':
      return `Drucker hat den Bon geholt, aber nicht bestätigt. Am Drucker nachsehen; fehlt der Bon, erst quittieren, dann ${where} noch einmal drucken.`;
    case 'failed':
      return `Drucken hat nicht geklappt. Erst quittieren, dann ${where} noch einmal drucken.`;
    default:
      return null;
  }
}

// Im Betreiber-Zugriff (ADR 0075) ohne den Weg auf Papier: Der ist eine Anweisung an das Personal.
export function notPrintedText(
  reason: NotPrintedReason,
  page: PrintNotePage,
  {
    inAccess,
    waitsForAcknowledgement = false,
  }: { readonly inAccess: boolean; readonly waitsForAcknowledgement?: boolean },
): string {
  if (inAccess && reason === 'printer_revoked') return REVOKED;
  if (waitsForAcknowledgement) {
    return reprintAfterAcknowledging(reason, page) ?? NOT_PRINTED_TEXT[reason];
  }
  return (page === 'orders' ? REPRINT_IN_TODAY[reason] : undefined) ?? NOT_PRINTED_TEXT[reason];
}

// Ursachen, nach deren Handgriff ein wartender Bon von selbst druckt (siehe `NOT_PRINTED_TEXT`).
const PRINTS_BY_ITSELF: readonly NotPrintedReason[] = [
  'paper_out',
  'cover_open',
  'printer_silent',
  'printer_fault',
  'still_waiting',
];

// Hinweis zum gestörten Drucker mit dem Handgriff; `null`, wenn er läuft oder keiner da ist. „Wartende Bons drucken
// von selbst“ nur, wenn jede gezeigte Zeile (`shown`) eine Ursache nennt, die sich mit dem Handgriff löst; sonst nur
// für Bons mit derselben Ursache wie der Drucker.
export function printerNote(
  printer: PrinterState,
  timezone: string,
  shown: readonly WaitingPrintJob[] = [],
): PrintNoteText | null {
  const subject = shown.every((job) => PRINTS_BY_ITSELF.includes(job.cause))
    ? 'Wartende Bons'
    : 'Bons mit derselben Ursache';
  const after = `${subject} drucken danach von selbst.`;
  switch (printer.state) {
    case 'silent': {
      const since =
        printer.last_seen_at === null
          ? 'Noch nie verbunden.'
          : `Seit ${formatClock(printer.last_seen_at, timezone)} keine Verbindung.`;
      return {
        title: 'Drucker antwortet nicht.',
        detail: `${since} Strom und Netzkabel prüfen. ${subject} drucken von selbst, sobald er wieder läuft.`,
      };
    }
    case 'fault':
      if (printer.cause === 'paper_out') {
        return { title: 'Drucker: Papier leer.', detail: `Papier einlegen. ${after}` };
      }
      if (printer.cause === 'cover_open') {
        return { title: 'Drucker: Deckel offen.', detail: `Deckel schließen. ${after}` };
      }
      return {
        title: 'Drucker meldet eine Störung.',
        detail: `Aus- und wieder einschalten. ${after}`,
      };
    case 'ok':
    case 'none':
      return null;
  }
}

// Zeile zu einem Bon, der zu lange wartet oder nicht gedruckt wurde, mit der Ursache seines eigenen Druckers.
export function waitingNote(
  job: WaitingPrintJob,
  page: PrintNotePage,
  inAccess: boolean,
): PrintNoteText {
  return {
    title: `Bestellung ${job.order_number}: ${COPY_NAME[job.copy_label]} nicht gedruckt`,
    detail: notPrintedText(job.cause, page, { inAccess }),
  };
}

// Der Stand ist zu lange nicht abrufbar: lieber das sagen als einen alten Stand zeigen.
export function unknownNote(since: string, timezone: string): PrintNoteText {
  return {
    title: `Druckzustand unbekannt seit ${formatClock(since, timezone)}.`,
    detail: 'Ob Bons warten, lässt sich gerade nicht abrufen. Bons am Drucker prüfen.',
  };
}
