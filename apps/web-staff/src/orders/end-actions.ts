import type { OrderType } from '@fluvo/schemas';

// Wie eine offene Bestellung endet, je Bestellart (K3, Piloten-Schnitt: die Annahme löst die Enden
// aus). Abholung und Mitnehmen enden mit der Übergabe; bezahlt wird an der Kasse des Restaurants
// (ADR 0033). `Record` über die Schema-Union: kommt eine Art dazu, meldet es der Typprüfer.

export interface AdvanceAction {
  readonly label: string;
  // Für „als … beenden?" und „als … beendet."
  readonly past: string;
  readonly to: 'delivered' | 'handed_over';
}

export const ADVANCE_ACTION: Readonly<Record<OrderType, AdvanceAction>> = {
  delivery: { label: 'Geliefert', past: 'geliefert', to: 'delivered' },
  pickup: { label: 'Abgeholt', past: 'abgeholt', to: 'handed_over' },
  takeaway: { label: 'Übergeben', past: 'übergeben', to: 'handed_over' },
};

// Ziel eines Befehls: nur, was Rückfrage und Meldung brauchen — keine Personendaten.
export interface OrderTarget {
  readonly id: string;
  readonly orderNumber: string;
  readonly orderType: OrderType;
}

export type EndKind = 'cancel' | 'unpaid';

export const UNPAID_ACTION_LABEL: Readonly<Record<OrderType, string>> = {
  delivery: 'Nicht zugestellt',
  pickup: 'Nie abgeholt',
  takeaway: 'Nie abgeholt',
};

// Fehler, bei denen die Rückfrage bzw. das Grund-Blatt offen bleibt. Bei `forbidden` hilft ein neuer
// Versuch nicht (die Rolle darf das nicht), deshalb bietet ihn keine Fläche an. `bad_request` hat der
// Server sicher abgelehnt; bei `error` (auch eine unlesbare Antwort) ist offen, was er getan hat.
export type CommandFailure = 'network' | 'timeout' | 'error' | 'bad_request' | 'forbidden';

// Ob ein Befehl angekommen ist, weiss die App bei diesen Fehlern nicht: die Anfrage kann den Server
// erreicht haben, nur die Antwort fehlt oder ist unlesbar.
export type UnclearFailure = 'network' | 'timeout' | 'error';

export function isUnclearFailure(failure: CommandFailure): failure is UnclearFailure {
  return failure === 'network' || failure === 'timeout' || failure === 'error';
}

const UNCLEAR_TEXT = 'Unklar, ob die Änderung angekommen ist — die Liste wird neu geladen.';

// Nach einem unklaren Ausgang laedt die Uebersicht neu und zeigt den echten Stand, statt „Nichts wurde
// geändert" zu behaupten. Nur was der Server sicher abgelehnt hat, sagt das.
export const COMMAND_FAILURE_TEXT: Readonly<Record<CommandFailure, string>> = {
  network: `Keine Verbindung. ${UNCLEAR_TEXT}`,
  timeout: `Das hat zu lange gedauert. ${UNCLEAR_TEXT}`,
  error: `Etwas ist schiefgelaufen. ${UNCLEAR_TEXT}`,
  bad_request: 'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
  forbidden: 'Das darfst du nicht. Nichts wurde geändert.',
};

// Laeuft ein Befehl, sind alle Befehlsknoepfe `aria-disabled` (nicht `disabled`): der Fokus bleibt
// stehen, und ein Tipp darf sagen, warum nichts geschieht. Der getippte Quittieren-Knopf sagt „läuft“.
export interface CommandLock {
  readonly locked: boolean;
  readonly acknowledgingId: string | null;
}

export const UNLOCKED: CommandLock = { locked: false, acknowledgingId: null };

export const BUSY_TEXT = 'Bitte warten, ein Befehl läuft.';
