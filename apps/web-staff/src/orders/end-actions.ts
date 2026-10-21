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

// Fehler, bei denen die Rückfrage bzw. das Grund-Blatt offen bleibt und ein neuer Versuch sinnvoll ist.
export type CommandFailure = 'network' | 'timeout' | 'error';

export const COMMAND_FAILURE_TEXT: Readonly<Record<CommandFailure, string>> = {
  network:
    'Keine Verbindung. Nichts wurde geändert. Sobald wieder Internet da ist, erneut versuchen.',
  timeout: 'Das hat zu lange gedauert. Bitte die Liste prüfen und erneut versuchen.',
  error: 'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
};
