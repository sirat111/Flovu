import type { OrderDetail, PrintCopyLabel } from '@fluvo/schemas';
import type { ReprintRefusalCode } from '../api/order-reprint';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { needsAcknowledgement } from '../orders/needs-ack';

// Wortlaute des Abschnitts „Ausdrucken“ im Detailblatt (FA-06 4d, Prototyp annahme-heute `copiesOf`/`printBlocked`).
// Erfolg heißt nur „angefordert“: Den Druckzustand kennt die App hier nicht, also nie „gedruckt“.

export interface CopyText {
  // Name des Exemplars in Notiz und Ansage.
  readonly label: string;
  // Beschriftung des Knopfs in Ruhe.
  readonly action: string;
  // Beschriftung, solange die Anforderung läuft.
  readonly busy: string;
}

export const COPY_TEXT: Readonly<Record<PrintCopyLabel, CopyText>> = {
  station: { label: 'Station', action: 'Station drucken', busy: 'Station wird angefordert' },
  fahrer_kunde: {
    label: 'Fahrer/Kunde',
    action: 'Fahrer/Kunde drucken',
    busy: 'Fahrer/Kunde wird angefordert',
  },
  single: { label: 'Bon', action: 'Bon drucken', busy: 'Bon wird angefordert' },
};

export const ONE_COPY_HINT = 'Nur das getippte Exemplar kommt aus dem Drucker.';
export const REQUESTED_HINT = 'Kommt gleich aus dem Drucker.';

export const PRINT_OFFLINE_TEXT =
  'Keine Verbindung. Drucken geht wieder, sobald die Verbindung zurück ist.';
const CANCELLED_TEXT =
  'Storniert, deshalb kein Bon. Die Küche könnte ihn für eine offene Bestellung halten.';
const NOT_ACKNOWLEDGED_TEXT =
  'Noch nicht quittiert. Der Bon druckt von selbst, sobald die Bestellung in der Übersicht quittiert ist.';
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
// Verbindung zuerst, weil dann auch der Stand der Bestellung veraltet sein kann. Eine Bestellung ohne Quittierung hat
// noch keinen Erstdruck (FA-06), eine stornierte keinen Bon mehr (ADR 0009).
export function printBlockedReason(
  order: OrderDetail,
  connection: ConnectionStatus,
): string | null {
  if (isOffline(connection)) return PRINT_OFFLINE_TEXT;
  if (order.status === 'cancelled') return CANCELLED_TEXT;
  if (needsAcknowledgement(order)) return NOT_ACKNOWLEDGED_TEXT;
  return null;
}
