import { useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import {
  isTerminalStatus,
  type OrderStatus,
  type ReprintCopies,
  type ReprintDecision,
  type ReprintNotice,
} from '@fluvo/schemas';
import type { OrderChangedBonApi, ReprintDecisionOutcome } from '../api/order-changed-bon';
import { keepFocusInside } from '../focus-trap';
import { PrinterIcon } from '../icons';
import { useHeldBackSignal } from '../new-order/use-sheet-history';
import { formatCents } from '../orders/format';
import { SheetAccessEnd } from '../operator/SheetAccessEnd';
import { SheetLiveNote } from '../live/SheetLiveNote';
import {
  BlockedLine,
  useBlockedReasonId,
  useInOperatorAccess,
  WRITE_LOCK_REASON,
} from '../operator/write-lock';
import { noPrinterText } from './ChangedBonOffer';

// Pflicht-Hinweis (FA-11 3d, ADR 0022 Punkt 9, Prototyp annahme-bestellung `reprintSheet`): Von einer Lieferung liegt
// schon ein Bon auf Papier, und Betrag oder Adresse haben sich geändert — der Fahrer kassiert bar nach dem Bon und
// braucht die Adresse. Ob der Hinweis offen ist, sagt der Server; er kommt deshalb nach Neuladen wieder. Der Dialog
// lässt sich nicht wegklicken: keine Schließen-Taste, Escape wird abgefangen, der Schleier reagiert nicht, Tab
// kreist in ihm; die Zurück-Geste schließt ihn nicht, er sagt dann, dass erst gewählt wird. Er schließt nur mit einer
// protokollierten Wahl oder wenn sicher keine mehr möglich ist. Beim Öffnen hat die Frage den Fokus, nicht „Drucken“
// (bewusst anders als der Prototyp: Ein versehentliches Enter darf nicht drucken); was sich geändert hat, beschreibt den
// Dialog. Die neue Adresse gehört bewusst zur Beschreibung: Wer vorlesen lässt, hört sie beim Öffnen wie jeder andere
// sie sieht. Je Stand und Wahl ein Schlüssel; nach einer
// unklaren Antwort wird nur die zuerst gesendete Wahl wieder angeboten, mit demselben Schlüssel — der Server nimmt je
// Hinweis nur eine. Eine eindeutige Ablehnung (auch die Bremse, 429) hat nichts protokolliert, danach steht wieder jede
// Wahl offen. Die Wahl nennt den gezeigten Hinweis (`notice_seq`); kam seitdem eine Änderung dazu — als Antwort oder
// vom Aufrufer —, zeigt der Dialog den neuen Stand, sagt Titel und Betrag an und fragt neu. Die Adresse zeigt er nur,
// wenn sie zum gezeigten Stand gelesen ist (`addressSeq`); kommt sie später, beschreibt sie den Dialog ab dann und wird
// in seiner Status-Region angesagt, nie außerhalb des Dialogs. Der Fokus springt dabei nicht: Ein Wechsel schnitte die
// Ansage ab. Bleibt die Antwort unklar, bietet er den Ausweg an, den Fahrer selbst zu informieren: „Weiter“
// schließt ohne Protokoll, der Hinweis bleibt beim Server offen und kommt beim nächsten Öffnen wieder.

// Ohne Wahl hier geschlossen, weil es nichts mehr zu wählen gibt: anderswo entschieden, storniert oder sonst beendet.
export type SettledClosing = 'nothing_to_decide' | 'order_cancelled' | 'order_ended';
// Wie der Dialog endet: eine Wahl, nichts mehr zu wählen (`SettledClosing`, nichts protokolliert), `unconfirmed` — die
// Antwort blieb unklar, die Wahl kann angekommen sein oder nicht — oder `null`: sicher nicht protokolliert.
export type ReprintClosing = ReprintDecision | SettledClosing | 'unconfirmed' | null;
// `said`: Der Dialog hat das Ergebnis schon angesagt; wer ihn öffnete, sagt es nicht noch einmal.
export interface ReprintClosedInfo {
  readonly said: boolean;
  // Bei `unconfirmed`: die Wahl, deren Antwort unklar blieb. War es „Drucken“, druckt der geänderte Bon vielleicht schon.
  readonly unclear?: ReprintDecision;
  // Bei „Drucken“: welche Exemplare der Server anfordert, abgeleitet aus dem Grund des Hinweises.
  readonly copies?: ReprintCopies;
}

export interface ReprintNoticeDialogProps {
  readonly api: OrderChangedBonApi;
  readonly orderId: string;
  readonly orderNumber: string;
  readonly notice: ReprintNotice;
  // Straße, Hausnummer und Ortsteil, wie der Server sie hält; `null`, solange sie nicht gelesen ist.
  readonly newAddress: string | null;
  // Zu welchem Stand des Hinweises die Adresse gelesen ist; ohne Angabe zum Stand von `notice`.
  readonly addressSeq?: number;
  readonly onDecided: (closing: ReprintClosing, info?: ReprintClosedInfo) => void;
  readonly onSessionExpired: () => void;
  // Der Server meldete einen neueren Stand: Wer den Dialog öffnete, liest die Adresse dazu.
  readonly onNoticeChanged?: (notice: ReprintNotice) => void;
  // Was der Öffnende eben erledigt hat („… nachgetragen.“): Unter dem Dialog ginge die Ansage verloren, er sagt sie.
  readonly intro?: string;
  // Die eigene Wahl ist unterwegs (`true`) oder beantwortet (`false`): Bis dahin schließt kein neu gelesenes Detail ohne
  // Hinweis den Dialog, die eigene Antwort gewinnt.
  readonly onSending?: (sending: boolean) => void;
  // Die Sitzung ist abgelaufen (`true`) oder wieder gewählt wird (`false`): Solange gehört die Zurück-Geste der Anmeldung,
  // wie Escape; der Aufrufer hält sie dann nicht fest.
  readonly onExpiredChange?: ((expired: boolean) => void) | undefined;
  // Dritte Wahl „Bestellung stornieren“: übergibt an den bestehenden Storno-Weg des Aufrufers (Grund, Befehl, Schlüssel).
  // Ohne ihn fehlt die Wahl. Ist storniert, leitet der Server keinen Hinweis mehr ab. Die Antwort sagt, ob das
  // Storno-Blatt aufging; sonst bleibt der Dialog und sagt, warum.
  readonly onCancelOrder?: (trigger: HTMLElement) => CancelOpening;
  // Sperrt die Verbindung Befehle, ist „Bestellung stornieren“ gesperrt und nennt den Grund, wie auf anderen Ebenen.
  readonly cancelBlockedReason?: string | null;
  // Ein Tipp darauf: Der Aufrufer sagt den Grund an (`blockedSaid`), der Dialog in seiner Status-Region.
  readonly onBlockedTap?: () => void;
  readonly blockedSaid?: { readonly id: number; readonly text: string } | null;
}

// Wie der Storno-Weg antwortete: aufgegangen, gerade ein Befehl unterwegs, oder die Verbindung sperrt.
export type CancelOpening = 'opened' | 'busy' | 'blocked';
// Dieselben Worte wie die Übersicht, wenn ein Befehl läuft.
const CANCEL_BUSY_TEXT = 'Bitte warten, ein Befehl läuft.';
const CANCEL_NAME = 'Bestellung stornieren';

// `close`: Eine Wahl ist sicher nicht mehr möglich, nur „Weiter“ bleibt. `tone`: Ein neuer Stand oder „schon
// entschieden“ ist kein Fehler und steht neutral da.
interface SaidPhase {
  readonly kind: 'said';
  readonly text: string;
  readonly close: ReprintClosing | false;
  readonly tone?: 'note';
}
type UnclearCause = 'connection' | 'server';
type Phase =
  | { readonly kind: 'asking' }
  | { readonly kind: 'sending'; readonly decision: ReprintDecision }
  | SaidPhase;

const CANNOT_RECORD =
  'Die Wahl konnte nicht protokolliert werden. Den Fahrer bitte selbst informieren.';
export const DRIVER_INFORMED_TEXT = 'Fahrer anders informiert, protokolliert.';
// Angefordert, nicht gedruckt: Ob der Drucker druckt, sagt erst sein Zustand.
const REPRINT_REQUESTED_TEXT: Record<ReprintCopies, string> = {
  both: 'Geänderter Bon ist angefordert, zwei Exemplare: Küche und Fahrer.',
  driver_only: 'Geänderter Bon ist angefordert, ein Exemplar: Fahrer.',
};
const SETTLED_TEXT = 'Für diese Bestellung ist schon entschieden.';
// Inzwischen storniert, etwa an einem anderen Gerät: Zu wählen gibt es nichts mehr.
const CANCELLED_TEXT = 'Bestellung ist storniert.';
// Anderswo übergeben oder zugestellt: kein „schon entschieden“, zu wählen gab es dort nichts.
const ENDED_TEXT = 'Bestellung ist abgeschlossen.';
// Beim Neulesen war die Bestellung fort: nicht „schon entschieden“, das wäre falsch.
export const ORDER_GONE_TEXT = 'Bestellung nicht mehr gefunden.';
// Die Zurück-Geste schließt den Hinweis nicht (Prototyp annahme-bestellung `closeCurrentSheet`).
// Nennt die Wahl, die gerade dasteht.
// Nennt genau die Knöpfe, die gerade bedienbar sind; ist es nur „Weiter“, heißt es so. Nach einer unklaren Antwort
// (`again`) steht dieselbe Wahl noch einmal da: „Noch einmal … tippen“. Ist keiner bedienbar (eine Wahl ist unterwegs
// oder der Server lässt warten), steht kein Knopf im Satz; bleibt beim Warten nur das Stornieren, wird es genannt.
// `wait`: Der Satz bittet zu warten und gilt nur, bis wieder gewählt werden kann. `unseen`: „Noch einmal … tippen“
// steht nach der unklaren Antwort schon sichtbar da; der Satz wird nur gehört, nicht zweimal gezeigt.
interface HoldChoices {
  readonly usable: readonly string[];
  readonly again: boolean;
}
interface HoldText {
  readonly text: string;
  readonly wait: boolean;
  readonly unseen: boolean;
}
function holdText({ usable, again }: HoldChoices): HoldText {
  const shown = (text: string, wait = false): HoldText => ({ text, wait, unseen: false });
  const last = usable[usable.length - 1];
  if (last === undefined) return shown('Bitte kurz warten.', true);
  if (usable.length === 1 && last === CANCEL_NAME) {
    return shown(`Bitte kurz warten oder ${CANCEL_NAME}.`, true);
  }
  if (usable.length === 1 && last === 'Weiter') return shown('Erst „Weiter“ wählen.');
  const head = usable.slice(0, -1).join(', ');
  if (again && usable.length === 2 && last === 'Weiter') {
    return { text: `Noch einmal „${head}“ tippen oder „Weiter“.`, wait: false, unseen: true };
  }
  return shown(head === '' ? `Erst wählen: ${last}.` : `Erst wählen: ${head} oder ${last}.`);
}
// Meldet der Server den Pflicht-Hinweis, die Ansicht kann die Wahl aber nicht protokollieren: nicht still verschwinden.
export const NOTICE_UNRECORDABLE_TEXT =
  'Der Bon des Fahrers ist schon gedruckt und stimmt nicht mehr. Den Fahrer bitte selbst informieren.';
// Der Bon kam ohne Quittieren (FA-06 2a) und stimmt nicht mehr: Neu gedruckt wird erst nach dem Quittieren. Bis dahin
// öffnet keine Ansicht den Hinweis, sie zeigt diesen Satz; der Hinweis bleibt beim Server offen und kommt danach.
export const NOTICE_AFTER_ACKNOWLEDGING_TEXT =
  'Der gedruckte Bon stimmt nicht mehr. Erst in der Übersicht quittieren, dann die Bestellung öffnen und neu drucken.';
// Im Betreiber-Zugriff ohne die Befugnis für Bons (ADR 0075) öffnet keine Ansicht den Hinweis: Jede Wahl ändert etwas. Das Blatt zeigt still
// diesen Satz; der Hinweis bleibt beim Server offen, bis das Restaurant wählt.
export const NOTICE_WRITE_LOCKED_TEXT = `Der gedruckte Bon stimmt nicht mehr. ${WRITE_LOCK_REASON}`;
const BUSY_TEXT =
  'Der Drucker druckt gerade einen Bon dieser Bestellung. Gleich noch einmal tippen.';
// Der Ausweg nennt die Ursache: „Keine Verbindung“ nur, wenn die App den Server wirklich nicht erreichte.
const WAY_OUT_TEXT: Record<UnclearCause, string> = {
  connection: 'Keine Verbindung, Fahrer bitte selbst informieren.',
  server: 'Keine sichere Antwort vom Server, Fahrer bitte selbst informieren.',
};
const UNCONFIRMED_TEXT =
  'Nicht sicher, ob die Wahl angekommen ist. Fahrer bitte selbst informieren.';
const CHANGED_TEXT =
  'Die Bestellung wurde inzwischen noch einmal geändert. Bitte den neuen Stand prüfen und neu wählen.';

// Schließt der Hinweis, weil das neu gelesene Detail keinen mehr trägt, ist anderswo entschieden — oder storniert: Das
// sagt der Status des gelesenen Details.
export function settledElsewhereClosing(status: OrderStatus | undefined): SettledClosing {
  if (status === 'cancelled') return 'order_cancelled';
  return status !== undefined && isTerminalStatus(status) ? 'order_ended' : 'nothing_to_decide';
}

// Was nach dem Schließen dasteht und angesagt wird; dieselben Worte an beiden Stellen.
export function reprintDoneText(closing: ReprintClosing, copies: ReprintCopies = 'both'): string {
  if (closing === 'printed') return REPRINT_REQUESTED_TEXT[copies];
  if (closing === 'driver_informed') return DRIVER_INFORMED_TEXT;
  if (closing === 'unconfirmed') return UNCONFIRMED_TEXT;
  if (closing === 'order_cancelled') return CANCELLED_TEXT;
  if (closing === 'order_ended') return ENDED_TEXT;
  return closing === 'nothing_to_decide' ? SETTLED_TEXT : CANNOT_RECORD;
}

const SENDING_TEXT: Record<ReprintDecision, string> = {
  printed: 'Wird angefordert …',
  driver_informed: 'Wird protokolliert …',
};

// Unklar heißt: Die Wahl kann angekommen sein. Deshalb nur dieselbe Wahl noch einmal, mit demselben Schlüssel. Die
// Ursache nennt der Ausweg davor (`WAY_OUT_TEXT`).
const UNCLEAR_TEXT: Record<ReprintDecision, string> = {
  printed: 'Noch einmal „Drucken“ tippen; der Bon druckt nur einmal.',
  driver_informed: 'Noch einmal „Fahrer anders informiert“ tippen; protokolliert wird nur einmal.',
};

// Aus einer gedruckten Abholung wurde eine Lieferung: Der Fahrer hat gar keinen Bon.
function isTypeSwitch(notice: ReprintNotice): boolean {
  return notice.reason === 'order_type' || notice.reason === 'order_type_and_amount';
}

// Nur der Titel ohne Betrag; `Betrag geändert` bekommt ihn in `Title` dazu.
function titleOf(notice: ReprintNotice): string {
  if (notice.reason === 'amount_and_address') return 'Betrag und Adresse geändert';
  if (notice.reason === 'address') return 'Adresse geändert';
  if (notice.reason === 'order_type') return 'Bestellart geändert';
  if (notice.reason === 'order_type_and_amount') return 'Bestellart und Betrag geändert';
  return `Betrag geändert: ${spokenTotals(notice)}`;
}

// Was angesagt oder als Beschreibung gelesen wird: nie ein Pfeil, der hieße beim Vorlesen „Pfeil nach rechts“.
function spokenTotals(notice: ReprintNotice): string {
  return `von ${formatCents(notice.from_total_cents)} auf ${formatCents(notice.to_total_cents)}`;
}

// Sichtbar der Pfeil, vorgelesen „von … auf …“: Ein Pfeil hieße beim Vorlesen „Pfeil nach rechts“.
function Totals({ notice }: { readonly notice: ReprintNotice }) {
  const from = formatCents(notice.from_total_cents);
  const to = formatCents(notice.to_total_cents);
  return (
    <>
      <span aria-hidden="true">
        {from} → {to}
      </span>
      <span className="visually-hidden">
        von {from} auf {to}
      </span>
    </>
  );
}

function Title({ id, notice }: { readonly id: string; readonly notice: ReprintNotice }) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  return (
    <>
      <h2 id={id} ref={headingRef} tabIndex={-1}>
        {notice.reason === 'amount' ? (
          <>
            Betrag geändert: <Totals notice={notice} />
          </>
        ) : (
          titleOf(notice)
        )}
      </h2>
      <SheetLiveNote headingRef={headingRef} />
      <SheetAccessEnd />
    </>
  );
}

// Die Ansage nach einer Änderung nennt Titel und Betrag; die Adresse sagt der Dialog, sobald sie zum Stand gelesen ist.
function changedText(notice: ReprintNotice): string {
  const amount =
    notice.reason === 'amount_and_address' || notice.reason === 'order_type_and_amount'
      ? ` Betrag: ${spokenTotals(notice)}.`
      : '';
  return `${CHANGED_TEXT} ${titleOf(notice)}.${amount}`;
}

function changedPhase(notice: ReprintNotice): SaidPhase {
  return { kind: 'said', text: changedText(notice), close: false, tone: 'note' };
}

// Dieselben Worte wie anderswo in der App, wenn der Server bremst.
function tooManyText(waitSeconds: number): string {
  return `Gerade zu viele Anfragen. In ${waitSeconds} Sekunden noch einmal.`;
}

// Die Frage nennt die Bons, die „Drucken“ anfordert — wie der Server sie im Hinweis angibt (`copies`).
function questionOf(notice: ReprintNotice, orderNumber: string): string {
  const bons = notice.copies === 'both' ? 'Küchen- und Fahrer-Bon' : 'Fahrer-Bon';
  if (isTypeSwitch(notice)) {
    return `Der Bon für Bestellung ${orderNumber} ist schon gedruckt, der Fahrer hat noch keinen Bon. ${bons} drucken?`;
  }
  const why = [
    notice.reason === 'address' ? '' : 'der Fahrer kassiert bar nach dem Bon',
    notice.reason === 'amount' ? '' : 'auf dem Bon steht noch die alte Adresse',
  ]
    .filter((part) => part !== '')
    .join(', und ');
  return `Der Bon für Bestellung ${orderNumber} ist schon gedruckt, ${why}. ${bons} neu drucken?`;
}

type After =
  | SaidPhase
  | { readonly kind: 'decided'; readonly copies: ReprintCopies | undefined }
  | { readonly kind: 'changed'; readonly notice: ReprintNotice }
  | { readonly kind: 'expired' }
  | { readonly kind: 'unclear'; readonly waitSeconds: number; readonly cause: UnclearCause }
  | { readonly kind: 'no_printer' }
  | { readonly kind: 'slow'; readonly waitSeconds: number };

function afterOutcome(outcome: ReprintDecisionOutcome): After {
  switch (outcome.status) {
    case 'recorded':
      return { kind: 'decided', copies: outcome.copies };
    case 'notice_changed':
      return { kind: 'changed', notice: outcome.notice };
    case 'session_expired':
      return { kind: 'expired' };
    case 'in_progress':
      return { kind: 'unclear', waitSeconds: outcome.retryAfterSeconds, cause: 'server' };
    // Gebremst (429): Der Server hat die Wahl nicht angenommen — keine unklare Antwort, jede Wahl bleibt.
    case 'rate_limited':
      return { kind: 'slow', waitSeconds: outcome.retryAfterSeconds };
    case 'unclear':
      return { kind: 'unclear', waitSeconds: 0, cause: outcome.cause };
    case 'refused':
      if (outcome.error === 'changed_bon_copy_busy') {
        return { kind: 'said', text: BUSY_TEXT, close: false };
      }
      if (outcome.error === 'no_printer') return { kind: 'no_printer' };
      if (outcome.error === 'not_acknowledged') {
        return { kind: 'said', text: NOTICE_AFTER_ACKNOWLEDGING_TEXT, close: null };
      }
      if (outcome.error === 'nothing_to_decide') {
        return { kind: 'said', text: SETTLED_TEXT, close: 'nothing_to_decide', tone: 'note' };
      }
      if (outcome.error === 'order_cancelled') {
        return { kind: 'said', text: CANCELLED_TEXT, close: 'order_cancelled', tone: 'note' };
      }
      if (outcome.error === 'order_ended') {
        return { kind: 'said', text: ENDED_TEXT, close: 'order_ended', tone: 'note' };
      }
      return { kind: 'said', text: CANNOT_RECORD, close: null };
    case 'not_found':
    case 'rejected':
      return { kind: 'said', text: CANNOT_RECORD, close: null };
  }
}

// Gesperrt nennt der Text die Wartezeit, damit ein Tipp nicht ins Leere geht.
function unclearText(decision: ReprintDecision, waitSeconds: number): string {
  if (waitSeconds <= 0) return UNCLEAR_TEXT[decision];
  return `${UNCLEAR_TEXT[decision]} Erneut tippen geht in ${waitSeconds} Sekunden.`;
}

// Steht über der Frage nur, was es zu sagen gibt; sonst nichts, und dann beschreibt es den Dialog auch nicht. Die Frage
// selbst beschreibt ihn nie: Sie hat den Fokus und wird dabei gelesen, als Beschreibung käme sie ein zweites Mal.
function hasWhatChanged(notice: ReprintNotice, newAddress: string | null): boolean {
  return (
    notice.reason === 'amount_and_address' ||
    isTypeSwitch(notice) ||
    (notice.reason === 'address' && newAddress !== null)
  );
}

// Die Zeile zur Adresse, wie sie unter dem Titel steht.
function addressLine(notice: ReprintNotice, newAddress: string): string {
  return notice.reason === 'address' ? `neu ${newAddress}` : `Adresse: neu ${newAddress}`;
}

function WhatChanged({
  id,
  notice,
  newAddress,
}: {
  readonly id: string;
  readonly notice: ReprintNotice;
  readonly newAddress: string | null;
}) {
  if (!hasWhatChanged(notice, newAddress)) return null;
  const address = newAddress === null ? null : `neu ${newAddress}`;
  if (notice.reason !== 'address') {
    const amount = notice.reason !== 'order_type';
    return (
      <ul id={id} className="reprint__what">
        {isTypeSwitch(notice) ? <li>Art: jetzt Lieferung</li> : null}
        {amount ? (
          <li>
            Betrag: <Totals notice={notice} />
          </li>
        ) : null}
        {address === null ? null : <li>Adresse: {address}</li>}
      </ul>
    );
  }
  return (
    <p id={id} className="reprint__what">
      {address}
    </p>
  );
}

// Hält Escape ab, solange der Dialog steht und die Sitzung gilt: Nach dem Ablauf gehört die Taste der Anmeldung.
// Nach abgelaufener Sitzung gehören Escape und Zurück-Geste der Anmeldung, die über dem Hinweis liegt.
function useSessionGestures(
  expired: boolean,
  onExpiredChange: ((expired: boolean) => void) | undefined,
): void {
  useSwallowEscape(!expired);
  useEffect(() => {
    onExpiredChange?.(expired);
  }, [expired, onExpiredChange]);
}

function useSwallowEscape(active: boolean): void {
  useEffect(() => {
    if (!active) return undefined;
    const swallow = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      event.preventDefault();
      event.stopImmediatePropagation();
    };
    window.addEventListener('keydown', swallow, true);
    return () => window.removeEventListener('keydown', swallow, true);
  }, [active]);
}

function useMounted() {
  const mountedRef = useRef(false);
  useEffect(() => {
    // Auch nach dem zweiten Einhängen im StrictMode wieder wahr.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  return mountedRef;
}

// Der Server nennt, wann ein neuer Versuch Sinn hat; bis dahin bleiben die Knöpfe gesperrt.
function useRetryHold() {
  const [waiting, setWaiting] = useState(false);
  const holdRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (holdRef.current !== null) clearTimeout(holdRef.current);
    },
    [],
  );
  const holdFor = (seconds: number) => {
    setWaiting(true);
    if (holdRef.current !== null) clearTimeout(holdRef.current);
    holdRef.current = setTimeout(() => {
      holdRef.current = null;
      setWaiting(false);
    }, seconds * 1000);
  };
  return { waiting, holdFor };
}

// Der Stand, den der Dialog zeigt: anfangs der übergebene, nach einer Antwort `notice_changed` der neuere. Reicht der
// Aufrufer einen neueren Stand herein als den gezeigten, gilt dieser, und `onNewer` setzt Wahl und Meldung zurück.
// Kommt zum gezeigten Stand die Adresse dazu, sagt der Dialog sie in seiner Status-Region an (`say`); der Fokus bleibt,
// ein Wechsel schnitte die Ansage ab.
function useShownNotice(
  given: ReprintNotice,
  givenAddress: string | null,
  addressSeq: number | undefined,
  onNewer: (notice: ReprintNotice) => void,
  say: (text: string, unseen: boolean) => void,
) {
  const [notice, setNotice] = useState(given);
  const [givenSeq, setGivenSeq] = useState(given.notice_seq);
  if (given.notice_seq !== givenSeq) {
    setGivenSeq(given.notice_seq);
    if (given.notice_seq !== notice.notice_seq) {
      setNotice(given);
      onNewer(given);
    }
  }
  const newAddress = (addressSeq ?? given.notice_seq) === notice.notice_seq ? givenAddress : null;
  const [heard, setHeard] = useState({ seq: notice.notice_seq, address: newAddress });
  if (heard.seq !== notice.notice_seq || heard.address !== newAddress) {
    setHeard({ seq: notice.notice_seq, address: newAddress });
    // Angesagt wird nur, was der Dialog auch zeigt: Bei reinem Betrag hat sich die Adresse nicht geändert.
    if (newAddress !== null && heard.address !== newAddress && hasWhatChanged(notice, newAddress))
      say(addressLine(notice, newAddress), true);
  }
  return { notice, setNotice, newAddress };
}

// Der Fokus beginnt auf der Frage: Titel und Geändertes sagt der Dialog über Namen und Beschreibung, die Frage mit dem
// Fokus — einmal.
// Verschwindet der Knopf, der den Fokus hatte: auf „Weiter“, sonst auf die Wahl, die bleibt. Nie auf die Meldung
// selbst: Die Status-Region sagt sie ohnehin, ein Fokus darauf läse sie ein zweites Mal.
function useChoiceFocus(phase: Phase, printOff: boolean, pending: ReprintDecision | null) {
  const dialogRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLParagraphElement>(null);
  const actsRef = useRef<HTMLDivElement>(null);
  const onwardRef = useRef<HTMLButtonElement>(null);
  // Bewusst nicht auf „Drucken“ (Abweichung vom Prototyp): Ein versehentliches Enter darf nicht drucken.
  useEffect(() => {
    textRef.current?.focus();
  }, []);
  const rescue = () => {
    if (phase.kind !== 'said') return;
    const active = document.activeElement;
    if (active !== null && dialogRef.current?.contains(active)) return;
    (onwardRef.current ?? actsRef.current?.querySelector('button') ?? textRef.current)?.focus();
  };
  // Vor dem Zeichnen: Verschwindet der Knopf mit dem Fokus, steht der Fokus nie auf dem Seitenkörper. Noch einmal nach
  // den Effekten desselben Zugs, falls einer davon den Fokus aus dem Dialog nahm (etwa auf eine inerte Überschrift).
  useLayoutEffect(rescue, [phase, printOff, pending]);
  useEffect(rescue, [phase, printOff, pending]);
  return { dialogRef, textRef, actsRef, onwardRef };
}

// Kann wieder gewählt werden — die Wartezeit ist vorbei oder die Antwort auf die gesendete Wahl ist da —, steht
// „Bitte kurz warten …“ nicht mehr sichtbar da; angesagt wird dabei nichts Neues.
function useWaitHintEnds(
  locked: boolean,
  setHint: React.Dispatch<React.SetStateAction<Hint | null>>,
): void {
  const [lockedBefore, setLockedBefore] = useState(locked);
  if (lockedBefore !== locked) {
    setLockedBefore(locked);
    if (!locked) setHint((last) => (last?.wait === true ? null : last));
  }
}

// Die Ansage des Öffnenden kommt nach dem Einhängen in die Region: Was beim Einhängen schon dasteht, sagt ein
// Vorleseprogramm nicht an. Nach der ersten Wahl ist sie vorbei.
function useIntro(intro: string | undefined) {
  const [text, setText] = useState<string | null>(null);
  useEffect(() => {
    if (intro === undefined) return;
    queueMicrotask(() => setText(intro));
  }, [intro]);
  return { text, drop: () => setText(null) };
}

interface CancelChoiceProps {
  readonly onCancel: (trigger: HTMLElement) => void;
  readonly blockedReason: string | null;
  readonly onBlockedTap: () => void;
}

// „Bestellung stornieren“. Sperrt die Verbindung Befehle, ist der Knopf gesperrt und nennt sichtbar den Grund; ein Tipp
// lässt ihn ansagen, wie auf anderen Ebenen.
function CancelChoice({
  onCancel,
  blockedReason,
  onBlockedTap,
  locked,
}: CancelChoiceProps & { readonly locked: boolean }) {
  const whyId = useId();
  const blockedBy = useBlockedReasonId(blockedReason, whyId);
  return (
    <>
      <BlockedLine why={blockedReason} id={whyId} />
      <button
        type="button"
        className="btn"
        aria-disabled={locked || blockedReason !== null || undefined}
        aria-describedby={blockedBy}
        onClick={(event) => {
          if (blockedReason !== null) onBlockedTap();
          else if (!locked) onCancel(event.currentTarget);
        }}
      >
        {CANCEL_NAME}
      </button>
    </>
  );
}

// Die Wahl und, sobald der Dialog gesagt hat, wie es endet, „Weiter“. „Drucken“ führt (Prototyp), die andere Wahl
// steht leiser daneben.
function Choices({
  actsRef,
  onwardRef,
  busy,
  locked,
  offers,
  onDecide,
  onOnward,
  onCancel,
}: {
  readonly actsRef: React.RefObject<HTMLDivElement | null>;
  readonly onwardRef: React.RefObject<HTMLButtonElement | null>;
  readonly busy: boolean;
  readonly locked: boolean;
  readonly offers: (decision: ReprintDecision) => boolean;
  readonly onDecide: (decision: ReprintDecision) => void;
  readonly onOnward: (() => void) | null;
  readonly onCancel: CancelChoiceProps | null;
}) {
  return (
    <div ref={actsRef} className="confirm__acts" aria-busy={busy || undefined}>
      {offers('printed') ? (
        <button
          type="button"
          className="btn btn--primary btn--big"
          aria-disabled={locked || undefined}
          onClick={() => onDecide('printed')}
        >
          <PrinterIcon />
          Drucken
        </button>
      ) : null}
      {offers('driver_informed') ? (
        <button
          type="button"
          className="btn"
          aria-disabled={locked || undefined}
          onClick={() => onDecide('driver_informed')}
        >
          Fahrer anders informiert
        </button>
      ) : null}
      {/* Stornieren ist ein eigener Befehl: Nur eine Wahl unterwegs sperrt es, nicht die Wartezeit des Hinweises. */}
      {onCancel === null ? null : <CancelChoice {...onCancel} locked={busy} />}
      {onOnward === null ? null : (
        <button ref={onwardRef} type="button" className="btn btn--big" onClick={onOnward}>
          Weiter
        </button>
      )}
    </div>
  );
}

// Ein Doppeltipp auf „Weiter“ schließt einmal. „Weiter“ steht nur nach einer Meldung des Dialogs da: Wie es endet, hat
// er dann schon gesagt, auch „schon entschieden“.
function useCloseOnce(onDecided: ReprintNoticeDialogProps['onDecided']) {
  const closedRef = useRef(false);
  return (closing: ReprintClosing, unclear: ReprintDecision | null) => {
    if (closedRef.current) return;
    closedRef.current = true;
    onDecided(closing, unclear === null ? { said: true } : { said: true, unclear });
  };
}

// Ergebnis und Fehler; der Dialog liegt nie unter einer inerten Fläche. Fortschritt, neuer Stand und „schon
// entschieden“ stehen neutral, Fehler und der Ausweg in Fehlerfarbe — beides mit Worten.
// `hint`: eine Ansage ohne Wahl, etwa nach der Zurück-Geste; je Ansage eine neue Kennung, damit sie auch wiederholt
// gehört wird.
interface Hint {
  readonly id: number;
  readonly text: string;
  // Nur für Vorleseprogramme: Was schon sichtbar im Dialog steht, etwa die nachgeladene Adresse, steht nicht zweimal da.
  readonly unseen?: boolean;
  // „Bitte kurz warten …“: geht still weg, sobald die Wartezeit vorbei ist.
  readonly wait?: boolean;
}

function SaidRegion({
  phase,
  wayOut,
  intro,
  hint,
}: {
  readonly phase: Phase;
  readonly wayOut: UnclearCause | null;
  readonly intro: string | null;
  readonly hint: Hint | null;
}) {
  // Fehlerfarbe nur für echte Fehler und den Ausweg; Ansage, Adresse und „Erst wählen“ beim Fragen stehen neutral.
  const neutral = phase.kind !== 'said' || phase.tone === 'note';
  // Nicht atomar: Kommt ein Teil dazu, liest ein Vorleseprogramm nur ihn, nicht die ganze Region noch einmal.
  return (
    <p
      role="status"
      aria-atomic="false"
      className={neutral && wayOut === null ? 'confirm__note' : 'confirm__error'}
    >
      {intro === null ? null : <span>{intro} </span>}
      {wayOut === null ? null : <span>{WAY_OUT_TEXT[wayOut]} </span>}
      {phase.kind === 'said' ? <span key={phase.text}>{phase.text}</span> : null}
      {phase.kind === 'sending' ? <span>{SENDING_TEXT[phase.decision]}</span> : null}
      {hint === null ? null : (
        <span key={hint.id} className={hint.unseen === true ? 'visually-hidden' : undefined}>
          {' '}
          {hint.text}
        </span>
      )}
    </p>
  );
}

// Protokolliert: Bei „Drucken“ erfährt der Aufrufer, welche Exemplare der Server angefordert hat — aus der Antwort,
// sonst (ältere Antwort) wie der Hinweis sie nannte.
function reportDecided(
  onDecided: ReprintNoticeDialogProps['onDecided'],
  decision: ReprintDecision,
  copies: ReprintCopies,
): void {
  if (decision === 'printed') {
    onDecided(decision, { said: false, copies });
    return;
  }
  onDecided(decision);
}

// Welche Wahl steht: keine, sobald der Dialog endet; nach einer unklaren Antwort nur die gesendete (`pending`), sie
// wird wieder angeboten; „Drucken“ nicht ohne Drucker.
function offersOf(
  closing: ReprintClosing | false,
  pending: ReprintDecision | null,
  printOff: boolean,
): (decision: ReprintDecision) => boolean {
  return (decision) =>
    closing === false &&
    (pending === null || pending === decision) &&
    (decision !== 'printed' || !printOff);
}

// Ansage des Öffnenden und Hinweise ohne Wahl. Nach der Zurück-Geste ist die Ansage des Öffnenden längst gehört; sie
// bleibt nicht vor „Erst wählen“ stehen. Eine spät gelesene Adresse kommt dagegen kurz nach ihr und hängt sich nur an:
// Die Region ist nicht atomar, gelesen wird nur, was dazukam.
function useHints(intro: string | undefined, blockedSaid: Hint | null | undefined) {
  // Die Wahl, die gerade dasteht; „Erst wählen“ nach der Zurück-Geste nennt genau sie (`useShownChoices`). `null`: Die
  // Sitzung ist abgelaufen, gewählt wird gerade nicht; die Geste sagt dann nichts.
  const choicesRef = useRef<HoldChoices | null>({ usable: [], again: false });
  const [hint, setHint] = useState<Hint | null>(null);
  const introSaid = useIntro(intro);
  const sayHint = (text: string, unseen = false) =>
    setHint((last) => ({ id: (last?.id ?? 0) + 1, text, ...(unseen ? { unseen } : {}) }));
  // Was der Aufrufer zu einem gesperrten Tipp sagt, sagt der Dialog in seiner Region: Außerhalb ginge es unter ihm unter.
  const [seenBlocked, setSeenBlocked] = useState(blockedSaid?.id ?? null);
  if ((blockedSaid?.id ?? null) !== seenBlocked) {
    setSeenBlocked(blockedSaid?.id ?? null);
    if (blockedSaid !== undefined && blockedSaid !== null) sayHint(blockedSaid.text);
  }
  useHeldBackSignal(() => {
    introSaid.drop();
    const choices = choicesRef.current;
    if (choices === null) return;
    const { text, wait, unseen } = holdText(choices);
    setHint((last) => ({
      id: (last?.id ?? 0) + 1,
      text,
      ...(unseen ? { unseen } : {}),
      ...(wait ? { wait } : {}),
    }));
  });
  return { introSaid, hint, sayHint, setHint, choicesRef };
}

// Was „Erst wählen“ nennt: nur bedienbare Knöpfe — kein gesperrter, kein gerade gesperrtes Stornieren, „Weiter“ dann,
// wenn es dasteht. Vor dem Zeichnen nachgetragen: Eine Zurück-Geste gleich danach liest schon den neuen Stand.
function useShownChoices(
  choicesRef: React.RefObject<HoldChoices | null>,
  shown: {
    readonly offers: (decision: ReprintDecision) => boolean;
    readonly locked: boolean;
    readonly sending: boolean;
    readonly expired: boolean;
    readonly cancel: CancelChoiceProps | null;
    readonly leave: ReprintClosing | false;
    // Die Antwort war unklar: Die gesendete Wahl steht noch einmal da.
    readonly again: boolean;
  },
): void {
  const { offers, locked, sending, expired, cancel, leave, again } = shown;
  const usable = [
    ...(offers('printed') && !locked ? ['Drucken'] : []),
    ...(offers('driver_informed') && !locked ? ['Fahrer anders informiert'] : []),
    ...(cancel !== null && cancel.blockedReason === null && !sending ? [CANCEL_NAME] : []),
    ...(leave === false ? [] : ['Weiter']),
  ];
  useLayoutEffect(() => {
    choicesRef.current = expired ? null : { usable, again };
  });
}

// Ein Doppeltipp auf „Bestellung stornieren“ übergibt einmal, und nie, während eine Wahl unterwegs ist; der Aufrufer
// ersetzt den Dialog durch sein Storno-Blatt. Nach einer unklaren Antwort steht nur dieselbe Wahl oder „Weiter“: Das
// Stornieren fehlt dann, wie die andere Wahl.
function cancelShown(
  cancelOnce: CancelChoiceProps | null,
  closing: ReprintClosing | false,
  pending: ReprintDecision | null,
): CancelChoiceProps | null {
  return closing === false && pending === null ? cancelOnce : null;
}

// Gesperrt wird erst, wenn das Blatt wirklich aufging; sonst sagt der Dialog, warum nicht.
function useCancelOnce(
  props: Pick<ReprintNoticeDialogProps, 'onCancelOrder' | 'cancelBlockedReason' | 'onBlockedTap'>,
  sendingRef: React.RefObject<boolean>,
  sayHint: (text: string) => void,
): CancelChoiceProps | null {
  const cancelledRef = useRef(false);
  const { onCancelOrder } = props;
  if (onCancelOrder === undefined) return null;
  return {
    blockedReason: props.cancelBlockedReason ?? null,
    onBlockedTap: props.onBlockedTap ?? (() => undefined),
    onCancel: (trigger) => {
      if (cancelledRef.current || sendingRef.current) return;
      const opening = onCancelOrder(trigger);
      if (opening === 'opened') cancelledRef.current = true;
      else if (opening === 'busy') sayHint(CANCEL_BUSY_TEXT);
    },
  };
}

export function ReprintNoticeDialog({
  api,
  orderId,
  orderNumber,
  notice: given,
  newAddress: givenAddress,
  addressSeq,
  onDecided,
  onSessionExpired,
  onNoticeChanged,
  intro,
  onSending,
  ...rest
}: ReprintNoticeDialogProps) {
  const titleId = useId();
  const whatId = useId();
  const inAccess = useInOperatorAccess();
  const [phase, setPhase] = useState<Phase>({ kind: 'asking' });
  const [pending, setPending] = useState<ReprintDecision | null>(null);
  const [cause, setCause] = useState<UnclearCause>('connection');
  const [printOff, setPrintOff] = useState(false);
  const [expired, setExpired] = useState(false);
  const { introSaid, hint, sayHint, setHint, choicesRef } = useHints(intro, rest.blockedSaid);
  const { notice, setNotice, newAddress } = useShownNotice(
    given,
    givenAddress,
    addressSeq,
    (newer) => {
      // Wie nach `notice_changed`: neu fragen, eine Wahl zum alten Stand gilt nicht mehr. Läuft eine Anfrage, sagt ihr
      // Ergebnis, wie es weitergeht.
      setPending(null);
      if (phase.kind !== 'sending') setPhase(changedPhase(newer));
    },
    sayHint,
  );
  // Je Stand und Wahl ein Schlüssel: Ein neuer Stand ist eine neue Frage.
  const keysRef = useRef<Partial<Record<string, string>>>({});
  const sendingRef = useRef(false);
  const { dialogRef, textRef, actsRef, onwardRef } = useChoiceFocus(phase, printOff, pending);
  const mountedRef = useMounted();
  useSessionGestures(expired, rest.onExpiredChange);
  const { waiting, holdFor } = useRetryHold();

  const settle = (decision: ReprintDecision, outcome: ReprintDecisionOutcome) => {
    const next = afterOutcome(outcome);
    if (next.kind === 'decided') {
      return reportDecided(onDecided, decision, next.copies ?? notice.copies);
    }
    // Nichts ist protokolliert: Jede Wahl steht wieder offen.
    if (next.kind !== 'unclear' && next.kind !== 'expired') setPending(null);
    if (next.kind === 'changed') {
      setNotice(next.notice);
      onNoticeChanged?.(next.notice);
      return setPhase(changedPhase(next.notice));
    }
    if (next.kind === 'slow') {
      holdFor(next.waitSeconds);
      return setPhase({ kind: 'said', text: tooManyText(next.waitSeconds), close: false });
    }
    if (next.kind === 'expired') {
      setExpired(true);
      setPhase({ kind: 'asking' });
      return onSessionExpired();
    }
    if (next.kind === 'no_printer') {
      setPrintOff(true);
      return setPhase({ kind: 'said', text: noPrinterText(inAccess), close: false });
    }
    if (next.kind === 'unclear') {
      setPending(decision);
      setCause(next.cause);
      if (next.waitSeconds > 0) holdFor(next.waitSeconds);
      return setPhase({
        kind: 'said',
        text: unclearText(decision, next.waitSeconds),
        close: false,
      });
    }
    setPhase(next);
  };

  const decide = (decision: ReprintDecision) => {
    // Ein Doppeltipp, auch auf die andere Wahl, sendet einmal: Die Sperre greift vor dem nächsten Zeichnen.
    if (sendingRef.current || waiting) return;
    sendingRef.current = true;
    onSending?.(true);
    setExpired(false);
    setHint(null);
    introSaid.drop();
    const key = (keysRef.current[`${notice.notice_seq}:${decision}`] ??= crypto.randomUUID());
    setPhase({ kind: 'sending', decision });
    const answered = (outcome: ReprintDecisionOutcome) => {
      sendingRef.current = false;
      onSending?.(false);
      if (mountedRef.current) settle(decision, outcome);
    };
    void api
      .recordReprintDecision(orderId, {
        decision,
        idempotency_key: key,
        notice_seq: notice.notice_seq,
      })
      .catch((): ReprintDecisionOutcome => ({ status: 'unclear', cause: 'connection' }))
      .then(answered)
      // Scheitert das Verarbeiten der Antwort (etwa beim Aufrufer), bleibt der Dialog nicht beim Senden stehen: Ob die
      // Wahl ankam, ist dann unklar, und der Ausweg steht da.
      .catch(() => answered({ status: 'unclear', cause: 'server' }));
  };

  const locked = phase.kind === 'sending' || waiting;
  useWaitHintEnds(locked, setHint);
  const closing = phase.kind === 'said' ? phase.close : false;
  // Bleibt die Antwort unklar, steht der Ausweg daneben: Fahrer selbst informieren und ohne Protokoll weiter.
  const wayOut = pending !== null && phase.kind !== 'sending';
  const offers = offersOf(closing, pending, printOff);
  const describedBy = hasWhatChanged(notice, newAddress) ? whatId : undefined;
  const close = useCloseOnce(onDecided);
  const cancel = cancelShown(useCancelOnce(rest, sendingRef, sayHint), closing, pending);
  const leave: ReprintClosing | false = wayOut ? 'unconfirmed' : closing;
  const sending = phase.kind === 'sending';
  useShownChoices(choicesRef, { offers, locked, sending, expired, cancel, leave, again: wayOut });
  return (
    <>
      {/* Ein Tipp auf den Schleier tut nichts: Der Hinweis schließt nur mit einer Wahl. */}
      <div className="scrim scrim--confirm" aria-hidden="true" />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab), keine eigene Bedienung */}
      <div
        ref={dialogRef}
        className="confirm"
        role="alertdialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        onKeyDown={keepFocusInside}
      >
        <Title id={titleId} notice={notice} />
        <WhatChanged id={whatId} notice={notice} newAddress={newAddress} />
        <p ref={textRef} tabIndex={-1}>
          {questionOf(notice, orderNumber)}
        </p>
        <p className="form__hint">Die Wahl wird protokolliert.</p>
        <SaidRegion
          phase={phase}
          wayOut={wayOut ? cause : null}
          intro={introSaid.text}
          hint={hint}
        />
        <Choices
          actsRef={actsRef}
          onwardRef={onwardRef}
          busy={sending}
          locked={locked}
          offers={offers}
          onDecide={decide}
          onOnward={leave === false ? null : () => close(leave, wayOut ? pending : null)}
          onCancel={cancel}
        />
      </div>
    </>
  );
}
