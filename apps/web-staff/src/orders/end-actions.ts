import type { OrderDetail, OrderType, ReprintNotice } from '@fluvo/schemas';
import type { OrderCommandResult } from '../api/orders';
import { COMMANDS_BLOCKED_ID } from '../connectivity/outage-notice';
import { ACCESS_REASON_ID, WRITE_LOCK_REASON } from '../operator/write-lock';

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

// Was das Grund-Blatt aus dem Detail des Servers nennt. Es enthält Personendaten und gehört deshalb nicht
// in `OrderTarget`, aus dem die Ansagen entstehen.
export type EndSheetDetail = Pick<OrderDetail, 'customer' | 'total_cents' | 'manual_total'>;

// Was das Blatt „Adresse nachtragen“ aus dem Detail nennt und vorbelegt; Personendaten wie oben.
export type AddressSheetDetail = Pick<OrderDetail, 'customer' | 'total_cents' | 'acknowledged'>;

// Was das Blatt „Notiz ändern“ nennt und vorbelegt; Personendaten wie oben.
export type NoteSheetDetail = Pick<OrderDetail, 'customer' | 'total_cents'>;

// Was das Blatt nach dem Speichern noch tun muss. `done`: nichts, die Übersicht hat es erledigt.
export type NoteSaveOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'fields' }
  | { readonly kind: 'mismatch' }
  | { readonly kind: 'failed'; readonly failure: CommandFailure };

// Was das Blatt nach dem Speichern noch tun muss. `done`: nichts, die Übersicht hat es erledigt (zu,
// gesperrt, Sitzung vorbei).
export type AddressSaveOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'fields'; readonly paths: readonly string[] }
  | {
      readonly kind: 'conflict';
      readonly current: NonNullable<OrderDetail['customer']>['address'];
    }
  | { readonly kind: 'unclear_conflict' }
  | { readonly kind: 'failed'; readonly failure: CommandFailure };

export type EndKind = 'cancel' | 'unpaid';

export const UNPAID_ACTION_LABEL: Readonly<Record<OrderType, string>> = {
  delivery: 'Nicht zugestellt',
  pickup: 'Nie abgeholt',
  takeaway: 'Nie abgeholt',
};

// Fehler, bei denen die Rückfrage bzw. das Grund-Blatt offen bleibt. Bei `forbidden` hilft ein neuer
// Versuch nicht (die Rolle darf das nicht), deshalb bietet ihn keine Fläche an. `bad_request` hat der
// Server sicher abgelehnt; bei `error` (auch eine unlesbare Antwort) ist offen, was er getan hat. `key_reused`:
// Der Schlüssel der Anfrage gehört schon zu einer anderen Aktion; nichts wurde geändert, ein neuer Versuch mit
// demselben Schlüssel hilft nicht, erst ein neues Laden.
export type CommandFailure =
  'network' | 'timeout' | 'error' | 'bad_request' | 'forbidden' | 'key_reused';

// Ob ein Befehl angekommen ist, weiss die App bei diesen Fehlern nicht: die Anfrage kann den Server
// erreicht haben, nur die Antwort fehlt oder ist unlesbar.
export type UnclearFailure = 'network' | 'timeout' | 'error';

export function isUnclearFailure(failure: CommandFailure): failure is UnclearFailure {
  return failure === 'network' || failure === 'timeout' || failure === 'error';
}

export const KEY_REUSED_TEXT =
  'Diese Änderung passt nicht zur Bestellung. Seite neu laden und erneut versuchen.';

const UNCLEAR_TEXT = 'Unklar, ob die Änderung angekommen ist — die Liste wird neu geladen.';

// Nach einem unklaren Ausgang laedt die Uebersicht neu und zeigt den echten Stand, statt „Nichts wurde
// geändert" zu behaupten. Nur was der Server sicher abgelehnt hat, sagt das.
export const COMMAND_FAILURE_TEXT: Readonly<Record<CommandFailure, string>> = {
  network: `Keine Verbindung. ${UNCLEAR_TEXT}`,
  timeout: `Das hat zu lange gedauert. ${UNCLEAR_TEXT}`,
  error: `Etwas ist schiefgelaufen. ${UNCLEAR_TEXT}`,
  bad_request: 'Etwas ist schiefgelaufen. Nichts wurde geändert. Bitte erneut versuchen.',
  forbidden: 'Das darfst du nicht. Nichts wurde geändert.',
  key_reused: KEY_REUSED_TEXT,
};

// Laeuft ein Befehl oder fehlt die Verbindung, sind alle Befehlsknoepfe `aria-disabled` (nicht
// `disabled`): der Fokus bleibt stehen, und ein Tipp darf sagen, warum nichts geschieht. Der getippte
// Quittieren-Knopf sagt „läuft“. `blockedReason` steht nur bei Ausfall oder im Betreiber-Zugriff da.
export interface CommandLock {
  readonly locked: boolean;
  readonly acknowledgingId: string | null;
  readonly blockedReason?: string;
}

export const UNLOCKED: CommandLock = { locked: false, acknowledgingId: null };

// Wo der Grund einer Sperre der Befehlsknöpfe steht: bei Ausfall in der Papier-Meldung über der Liste, im
// Betreiber-Zugriff im Balken (ADR 0075); nie an jeder Zeile.
export function blockedReasonIdOf(lock: CommandLock): string | undefined {
  if (lock.blockedReason === undefined) return undefined;
  return lock.blockedReason === WRITE_LOCK_REASON ? ACCESS_REASON_ID : COMMANDS_BLOCKED_ID;
}

// Ein Knopf, der ein Blatt öffnet, kündigt es an (`aria-haspopup`). Sperrt ihn ein Grund (Ausfall, Betreiber-Zugriff),
// öffnet er keins und kündigt deshalb keins an; den Grund nennt er über `aria-describedby`. Ein laufender Befehl sperrt
// nur kurz (Doppeltipp): Die Ankündigung bleibt, sonst wechselte die Rolle bei jedem Befehl.
export function sheetPopupOf(lock: CommandLock): 'dialog' | undefined {
  return lock.blockedReason === undefined ? 'dialog' : undefined;
}

export const BUSY_TEXT = 'Bitte warten, ein Befehl läuft.';

// Ansage des Sperr-Grunds in einem offenen Dialog: die Hülle spricht außerhalb von `aria-modal`, und ein
// Toast könnte dort Knöpfe verdecken. `where` ist die Ebene, die beim Ansagen oben lag; nur sie spricht,
// sonst wiederholte das Blatt den Grund, sobald die Ebene darüber schließt. Die ID macht einen gleichen
// Text erneut hörbar.
export interface BlockedSaid {
  readonly text: string;
  readonly id: number;
  readonly where: 'sheet' | 'layer';
}

// Welcher Befehl auf einen veralteten Stand traf; der Hinweis nennt nur, was wirklich versucht wurde.
export type StaleCommand = 'end' | 'acknowledge' | 'address' | 'amend' | 'note' | 'time';

export interface StaleNotice {
  readonly command: StaleCommand;
  readonly orderNumber: string;
}

export interface AcknowledgeFailure {
  readonly orderId: string;
  readonly orderNumber: string;
  readonly failure: CommandFailure;
  // Blatt, das beim Fehler offen war: dort wurde er angesagt, ein zweiter Alarm danach waere doppelt.
  readonly sheetId: string | null;
}

// Wo der Befehl ausgelöst wurde; danach richtet sich, wohin der Fokus geht.
export type CommandOrigin = 'row' | 'bar' | 'sheet' | 'layer';

export function alreadyEnded(target: OrderTarget): string {
  return `Bestellung ${target.orderNumber} war bereits beendet.`;
}

export const STALE_TEXT: Readonly<
  Record<StaleCommand, { readonly title: string; readonly detail: string }>
> = {
  time: {
    title: 'ließ sich nicht mehr umstellen.',
    detail:
      'Sie ist nicht mehr offen oder gehört zu einem anderen Tag. Die Zeit ist nicht geändert, die Liste ist neu geladen.',
  },
  end: {
    title: 'ließ sich nicht beenden.',
    detail: 'Sie wurde inzwischen geändert oder ist nicht mehr offen. Die Liste ist neu geladen.',
  },
  acknowledge: {
    title: 'wurde inzwischen geändert.',
    detail: 'Sie ist nicht mehr offen oder steht anders im System. Die Liste ist neu geladen.',
  },
  address: {
    title: 'ließ sich nicht mehr ergänzen.',
    detail:
      'Sie ist nicht mehr offen. Die Adresse ist nicht gespeichert, die Liste ist neu geladen.',
  },
  amend: {
    title: 'ließ sich nicht mehr ändern.',
    detail: 'Sie ist nicht mehr offen. Es wurde nichts geändert, die Liste ist neu geladen.',
  },
  note: {
    title: 'ließ sich nicht mehr ändern.',
    detail: 'Sie ist nicht mehr offen. Die Notiz ist nicht gespeichert, die Liste ist neu geladen.',
  },
};

// Ausgänge, die eine Fläche als Fehler zeigt; Erfolg, veralteter Stand und abgelaufene Sitzung haben
// eigene Wege. Kommt ein Status dazu, meldet es der Typprüfer hier.
type FailedStatus = Exclude<
  OrderCommandResult['status'],
  'ok' | 'conflict' | 'not_found' | 'session_expired'
>;

export function commandFailureOf(status: FailedStatus): CommandFailure {
  switch (status) {
    case 'network':
    case 'timeout':
    case 'forbidden':
    case 'bad_request':
    case 'error':
    case 'key_reused':
      return status;
  }
}

interface LayerBase {
  readonly target: OrderTarget;
  // Wohin der Fokus nach „Abbrechen" / „Zurück" geht.
  readonly trigger: HTMLElement;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  // Je Ebene ein Schlüssel: ein neuer Versuch nach einem Verbindungsfehler wirkt nicht doppelt.
  readonly idempotencyKey: string;
}

// Ebene über Liste und Blatt: Rückfrage (Beenden) oder Grund-Blatt (Stornieren, ohne Übergabe beenden).
export type Layer =
  | (LayerBase & { readonly kind: 'confirm' })
  | (LayerBase & {
      readonly kind: 'end';
      readonly endKind: EndKind;
      readonly detail: EndSheetDetail | null;
    })
  | (LayerBase & { readonly kind: 'address'; readonly detail: AddressSheetDetail })
  | (LayerBase & { readonly kind: 'note'; readonly detail: NoteSheetDetail })
  | (LayerBase & { readonly kind: 'time' })
  // Die ganze Ansicht „Bestellung ändern“: braucht Positionen, Kontakt und Adresse aus dem Detail.
  | (LayerBase & { readonly kind: 'amend'; readonly detail: OrderDetail })
  // Offener Pflicht-Hinweis aus dem Detail (ADR 0022 Punkt 9): nicht wegklickbar, schließt nur mit einer Wahl.
  // `address`: die Adresse, wie der Server sie hält; nur zum Lesen im Dialog, nie in einer Ansage.
  | (LayerBase & {
      readonly kind: 'reprint';
      readonly notice: ReprintNotice;
      readonly address: string | null;
      // Was der Befehl davor erledigt hat; der Dialog sagt es an, unter ihm ginge der Toast verloren.
      readonly intro?: string;
    });

// Ausgang beim Umstellen der Zeit: Ist die Eingabe beanstandet, bleibt das Blatt offen und nennt den Grund.
export type TimeSaveOutcome =
  | { readonly kind: 'done' }
  | { readonly kind: 'failed'; readonly failure: CommandFailure }
  | { readonly kind: 'rejected'; readonly error: 'closed' | 'time_past' | 'invalid' };

export function newLayer(target: OrderTarget, trigger: HTMLElement): LayerBase {
  return { target, trigger, busy: false, failure: null, idempotencyKey: crypto.randomUUID() };
}
