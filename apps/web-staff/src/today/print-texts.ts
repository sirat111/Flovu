import {
  isTerminalStatus,
  type OrderDetail,
  type PrintCopyLabel,
  type PrinterState,
} from '@fluvo/schemas';
import type { ReprintRefusalCode } from '../api/order-reprint';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { needsAcknowledgement } from '../orders/needs-ack';
import { COPY_NAME, printerFaultCause } from '../printing/print-status-texts';

// Wortlaute des Abschnitts „Ausdrucken“ im Detailblatt (FA-06 4d, Prototyp annahme-heute `copiesOf`/`printBlocked`/
// `printNotesHtml`). Ein Tipp heißt nur „angefordert“; ob ein Exemplar gedruckt ist, sagt allein sein Zustand vom
// Server (gedruckt erst mit der Bestätigung des Druckers). Was nach dem Anfordern dasteht, richtet sich nach dem
// Druckerzustand der Seite.

export interface CopyText {
  // Name des Exemplars in Notiz und Ansage.
  readonly label: string;
  // Beschriftung des Knopfs in Ruhe.
  readonly action: string;
  // Beschriftung, solange die Anforderung läuft.
  readonly busy: string;
}

export const COPY_TEXT: Readonly<Record<PrintCopyLabel, CopyText>> = {
  station: {
    label: COPY_NAME.station,
    action: 'Station drucken',
    busy: 'Station wird angefordert',
  },
  fahrer_kunde: {
    label: COPY_NAME.fahrer_kunde,
    action: 'Fahrer/Kunde drucken',
    busy: 'Fahrer/Kunde wird angefordert',
  },
  single: { label: COPY_NAME.single, action: 'Bon drucken', busy: 'Bon wird angefordert' },
};

export const ONE_COPY_HINT = 'Nur das getippte Exemplar kommt aus dem Drucker.';

// Hinweis nach dem Anfordern: „kommt gleich“ nur bei einem laufenden Drucker. Meldet er eine Störung, steht sie da; ein
// schweigender meldet nichts, dann heißt es, dass er nicht antwortet. Ohne bekannten Zustand wird nichts versprochen.
export function requestedHint(printer: PrinterState | null): string {
  if (printer?.state === 'ok') return 'Kommt gleich aus dem Drucker.';
  if (printer?.state === 'silent') {
    return 'Angefordert. Der Drucker antwortet gerade nicht. Der Bon druckt, sobald er wieder läuft.';
  }
  const cause = printer === null ? null : printerFaultCause(printer);
  return cause === null
    ? 'Der Bon druckt, sobald der Drucker ihn abholt.'
    : `Angefordert. Der Drucker meldet gerade: ${cause}. Der Bon druckt, sobald das behoben ist.`;
}

export const PRINT_OFFLINE_TEXT =
  'Keine Verbindung. Drucken geht wieder, sobald die Verbindung zurück ist.';
const PRINT_DEGRADED_TEXT = 'Server gestört. Drucken geht wieder, sobald der Server antwortet.';
const CANCELLED_TEXT =
  'Storniert, deshalb kein Bon. Die Küche könnte ihn für eine offene Bestellung halten.';
const NOT_ACKNOWLEDGED_TEXT =
  'Noch nicht quittiert. Erst in der Übersicht quittieren. Kommt dann kein Bon, hier noch einmal drucken.';
const ENDED_UNACKNOWLEDGED_TEXT = 'Ohne Quittieren beendet, deshalb kein Nachdruck.';
export const PRINT_FAILED_TEXT = 'Drucken hat nicht geklappt. Bitte noch einmal versuchen.';
// Der Server hat keinen sicheren Ausgang genannt (5xx, fremde Antwort, „läuft gerade“ bis zuletzt): ein Auftrag kann
// entstanden sein, also kein Scheitern behaupten. Ein neuer Tipp nimmt denselben Schlüssel und legt keinen zweiten an.
export const PRINT_UNCLEAR_TEXT =
  'Unklar, ob der Druckauftrag angekommen ist. Kommt kein Bon, bitte noch einmal tippen.';
export const PRINT_RATE_LIMITED_TEXT =
  'Zu viele Druckaufträge kurz hintereinander. Bitte einen Moment warten.';

// `Record` über alle Codes: ein neuer Code des Servers muss hier einen Text bekommen. Was das Personal nicht selbst
// lösen kann (falsches Exemplar, Schlüssel-Fehler), heißt „noch einmal versuchen“ — ein neuer Tipp nimmt einen neuen
// Schlüssel.
export const REFUSAL_TEXT: Readonly<Record<ReprintRefusalCode, string>> = {
  no_printer: 'Kein Drucker eingerichtet. Bitte den Inhaber ansprechen.',
  reprint_copy_busy: 'Dieses Exemplar wartet schon auf den Drucker.',
  order_cancelled: CANCELLED_TEXT,
  not_acknowledged: NOT_ACKNOWLEDGED_TEXT,
  copy_not_for_order_type: PRINT_FAILED_TEXT,
  replay_mismatch: PRINT_FAILED_TEXT,
  idempotency_key_reused: PRINT_FAILED_TEXT,
};

// Warum gerade nichts angefordert werden kann, aus dem, was das geladene Detail schon hergibt; `null`: es geht. Ohne
// Verbindung zuerst, weil dann auch der Stand der Bestellung veraltet sein kann. Nachgedruckt wird erst nach dem
// Quittieren, auch wenn der Bon schon von selbst kam (FA-06 2a); eine stornierte bekommt keinen Bon mehr (ADR 0009).
export function printBlockedReason(
  order: OrderDetail,
  connection: ConnectionStatus,
): string | null {
  if (connection === 'degraded') return PRINT_DEGRADED_TEXT;
  if (isOffline(connection)) return PRINT_OFFLINE_TEXT;
  if (order.status === 'cancelled') return CANCELLED_TEXT;
  if (needsAcknowledgement(order)) {
    return isTerminalStatus(order.status) ? ENDED_UNACKNOWLEDGED_TEXT : NOT_ACKNOWLEDGED_TEXT;
  }
  return null;
}
