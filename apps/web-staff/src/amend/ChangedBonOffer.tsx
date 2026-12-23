import { useEffect, useId, useRef, useState } from 'react';
import type { OnlyCopy, OrderType } from '@fluvo/schemas';
import type { ChangedBonOutcome, OrderChangedBonApi } from '../api/order-changed-bon';
import {
  describedByOf,
  LockedHere,
  useBlockedReasonId,
  useInOperatorAccess,
  useWriteLock,
} from '../operator/write-lock';

// Angebot nach dem Speichern, wenn der alte Bon schon in der Küche liegt (FA-11, Prototyp annahme-bestellung
// `amendDoneView`): den geänderten Bon drucken („GEÄNDERT“, bei Lieferung zwei Exemplare, ohne geänderten Betrag nur
// das des Fahrers — das entscheidet der Server und nennt es in der Antwort) oder den alten Zettel von
// Hand ergänzen. Gedruckt wird nur auf Tipp. Ein Tipp fordert einmal an; der Schlüssel bleibt für die ganze Ansicht
// gleich, damit eine Wiederholung nach unklarer Antwort nie einen zweiten Bon ergibt. Während der Anfrage sind beide
// Knöpfe gesperrt und ein Fortschritt steht da; nennt der Server eine Wartezeit, bleibt der Druck-Knopf so lange
// gesperrt. Ergebnis und Fehler stehen in einer Status-Region, die von Anfang an im Baum ist; verschwindet der
// Druck-Knopf, geht der Fokus auf „Fertig“. Das Ergebnis beschreibt „Fertig“ nicht: Die Region hat es schon gesagt.

// Welche Exemplare kommen, weiß erst der Server: Der Satz davor sagt nichts darüber, wo welcher Bon liegt.
export const CHANGED_BON_OFFER =
  'Der alte Bon ist schon gedruckt. Den geänderten Bon drucken oder den alten Zettel von Hand ergänzen.';

// Im Betreiber-Zugriff (ADR 0075) steht niemand in der Küche: Statt des Handgriffs am Zettel heißt es, dem Restaurant
// Bescheid zu geben.
const CHANGED_BON_OFFER_IN_ACCESS =
  'Der alte Bon ist schon gedruckt. Den geänderten Bon drucken oder dem Restaurant Bescheid geben.';

type Phase =
  | { readonly kind: 'offer' }
  | { readonly kind: 'sending' }
  // `retry`: der Druck-Knopf bleibt stehen; sonst ist die Sache entschieden und nur „Fertig“ bleibt. `waitSeconds`: so
  // lange bleibt er gesperrt.
  | {
      readonly kind: 'said';
      readonly text: string;
      readonly retry: boolean;
      readonly waitSeconds?: number;
    };

// Nennt die Exemplare, die der Server angefordert hat: `onlyCopy`, sonst alle der Bestellart.
export function printingText(orderType: OrderType, onlyCopy?: OnlyCopy): string {
  if (onlyCopy === 'fahrer_kunde') {
    return 'Geänderter Bon ist angefordert, mit „GEÄNDERT“, ein Exemplar: Fahrer.';
  }
  return orderType === 'delivery'
    ? 'Geänderter Bon ist angefordert, mit „GEÄNDERT“, zwei Exemplare: Küche und Fahrer.'
    : 'Geänderter Bon ist angefordert, mit „GEÄNDERT“.';
}

const BY_HAND = 'den Zettel in der Küche von Hand ergänzen.';
const BY_HAND_IN_ACCESS = 'dem Restaurant Bescheid geben.';

// Der nächste Schritt für die Küche, als Satzende.
export function kitchenStep(inAccess: boolean): string {
  return inAccess ? BY_HAND_IN_ACCESS : BY_HAND;
}

function printerBusyText(inAccess: boolean): string {
  const step = inAccess ? BY_HAND_IN_ACCESS : 'den Zettel von Hand ergänzen.';
  return `Der Drucker druckt gerade einen Bon dieser Bestellung. Gleich noch einmal tippen oder ${step}`;
}
export function noPrinterText(inAccess: boolean): string {
  return `Kein Drucker eingerichtet: ${kitchenStep(inAccess)}`;
}
// Unklar heißt: Die Anforderung kann angekommen sein, der Bon kommt dann ohnehin.
export const UNCLEAR_TEXT =
  'Keine sichere Antwort vom Server. Der Bon kommt womöglich trotzdem. Noch einmal tippen; er druckt nur einmal.';
export const WAITING_TEXT = 'Der Bon ist noch nicht gedruckt. Er druckt mit der neuen Fassung.';
export const NOT_ACKNOWLEDGED_TEXT =
  'Noch nicht quittiert. Erst in der Übersicht quittieren, dann lässt sich der Bon unter „Heute“ neu drucken.';
function notRequestedText(inAccess: boolean): string {
  return `Kein geänderter Bon angefordert: ${kitchenStep(inAccess)}`;
}

function refusedPhase(
  error: Extract<ChangedBonOutcome, { readonly status: 'refused' }>['error'],
  inAccess: boolean,
): Phase {
  switch (error) {
    case 'changed_bon_copy_busy':
      return { kind: 'said', text: printerBusyText(inAccess), retry: true };
    case 'no_printer':
      return { kind: 'said', text: noPrinterText(inAccess), retry: false };
    case 'not_acknowledged':
      return { kind: 'said', text: NOT_ACKNOWLEDGED_TEXT, retry: false };
    case 'bon_waiting':
      return { kind: 'said', text: WAITING_TEXT, retry: false };
    case 'nothing_printed':
      return {
        kind: 'said',
        text: `Es liegt kein Bon in der Küche, und es wartet auch keiner: ${kitchenStep(inAccess)}`,
        retry: false,
      };
    case 'order_cancelled':
      return {
        kind: 'said',
        text: 'Die Bestellung ist inzwischen storniert. Es wird kein Bon gedruckt.',
        retry: false,
      };
    case 'order_ended':
      return {
        kind: 'said',
        text: 'Die Bestellung ist inzwischen abgeschlossen. Ein geänderter Bon wird nicht mehr gedruckt.',
        retry: false,
      };
    case 'revision_changed':
      return {
        kind: 'said',
        text: `Die Bestellung wurde inzwischen noch einmal geändert. Im Detailblatt nachsehen oder ${kitchenStep(inAccess)}`,
        retry: false,
      };
    default:
      return { kind: 'said', text: notRequestedText(inAccess), retry: false };
  }
}

function phaseAfter(
  outcome: ChangedBonOutcome,
  orderType: OrderType,
  inAccess: boolean,
): Phase | 'expired' {
  switch (outcome.status) {
    case 'requested':
      return { kind: 'said', text: printingText(orderType, outcome.onlyCopy), retry: false };
    case 'session_expired':
      return 'expired';
    case 'in_progress':
      return {
        kind: 'said',
        text: UNCLEAR_TEXT,
        retry: true,
        waitSeconds: outcome.retryAfterSeconds,
      };
    // Gebremst (429): nicht angenommen, also kein „kommt womöglich trotzdem“. Dieselben Worte wie anderswo in der App.
    case 'rate_limited':
      return {
        kind: 'said',
        text: `Gerade zu viele Anfragen. In ${outcome.retryAfterSeconds} Sekunden noch einmal.`,
        retry: true,
        waitSeconds: outcome.retryAfterSeconds,
      };
    case 'unclear':
      return { kind: 'said', text: UNCLEAR_TEXT, retry: true };
    case 'not_found':
    case 'rejected':
      return { kind: 'said', text: notRequestedText(inAccess), retry: false };
    case 'refused':
      return refusedPhase(outcome.error, inAccess);
  }
}

// Gesperrt, solange der Server einen neuen Versuch noch nicht will; der Zeitgeber endet mit der Ansicht.
function useHold(): readonly [boolean, (seconds: number | undefined) => void] {
  const [held, setHeld] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(
    () => () => {
      if (timerRef.current !== null) clearTimeout(timerRef.current);
    },
    [],
  );
  const holdFor = (seconds: number | undefined) => {
    if (seconds === undefined || seconds <= 0) return;
    setHeld(true);
    if (timerRef.current !== null) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => {
      timerRef.current = null;
      setHeld(false);
    }, seconds * 1000);
  };
  return [held, holdFor];
}

export function ChangedBonOffer({
  api,
  orderId,
  revision,
  orderType,
  onDone,
  onSessionExpired,
}: {
  readonly api: OrderChangedBonApi;
  readonly orderId: string;
  readonly revision: number;
  readonly orderType: OrderType;
  readonly onDone: () => void;
  readonly onSessionExpired: () => void;
}) {
  const offerId = useId();
  const whyId = useId();
  const inAccess = useInOperatorAccess();
  // Ohne die Befugnis für Bons ist nur das Drucken gesperrt; der Grund steht direkt darüber, ein Tipp sagt ihn an.
  const lock = useWriteLock('receipt');
  const lockId = useBlockedReasonId(lock, whyId);
  const [lockTaps, setLockTaps] = useState(0);
  const [phase, setPhase] = useState<Phase>({ kind: 'offer' });
  const keyRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const finishRef = useRef<HTMLButtonElement>(null);
  const mountedRef = useRef(false);
  useEffect(() => {
    // Auch nach dem zweiten Einhängen im StrictMode wieder wahr.
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);
  const [held, holdFor] = useHold();

  const showPrint = phase.kind === 'offer' || phase.kind === 'sending' || phase.retry;
  useEffect(() => {
    if (phase.kind === 'said' && !phase.retry) finishRef.current?.focus();
  }, [phase]);

  const sending = phase.kind === 'sending';
  const print = () => {
    if (lock !== null) {
      setLockTaps((taps) => taps + 1);
      return;
    }
    // Ein Doppeltipp sendet einmal: Die Sperre greift vor dem nächsten Zeichnen.
    if (sendingRef.current || held) return;
    sendingRef.current = true;
    keyRef.current ??= crypto.randomUUID();
    setPhase({ kind: 'sending' });
    void api
      .requestChangedBon(orderId, { revision, idempotency_key: keyRef.current })
      .catch((): ChangedBonOutcome => ({ status: 'unclear', cause: 'connection' }))
      .then((outcome) => {
        sendingRef.current = false;
        if (!mountedRef.current) return;
        const next = phaseAfter(outcome, orderType, inAccess);
        if (next === 'expired') {
          onSessionExpired();
          setPhase({ kind: 'offer' });
          return;
        }
        if (next.kind === 'said') holdFor(next.waitSeconds);
        setPhase(next);
      })
      // Scheitert das Verarbeiten der Antwort, bleibt das Angebot nicht beim Anfordern stehen: unklar, mit demselben
      // Schlüssel noch einmal.
      .catch(() => {
        sendingRef.current = false;
        if (!mountedRef.current) return;
        const unclear = phaseAfter({ status: 'unclear', cause: 'server' }, orderType, inAccess);
        if (unclear !== 'expired') setPhase(unclear);
      });
  };

  return (
    <div className="done__offer" aria-busy={sending || undefined}>
      <p id={offerId}>{inAccess ? CHANGED_BON_OFFER_IN_ACCESS : CHANGED_BON_OFFER}</p>
      <p role="status">
        {phase.kind === 'said' ? <span key={phase.text}>{phase.text}</span> : null}
        {sending ? <span>Wird angefordert …</span> : null}
        {lockTaps === 0 ? null : (
          <span key={lockTaps} className="visually-hidden">
            {lock}
          </span>
        )}
      </p>
      <div className="done__acts">
        {showPrint ? (
          <>
            <LockedHere why={lock} id={whyId}>
              <button
                type="button"
                className="btn btn--primary btn--big"
                aria-describedby={describedByOf(offerId, lockId)}
                aria-disabled={sending || held || lock !== null || undefined}
                onClick={print}
              >
                Geänderten Bon drucken
              </button>
            </LockedHere>
            <button
              type="button"
              className="btn btn--big"
              aria-disabled={sending || undefined}
              onClick={() => {
                if (!sendingRef.current) onDone();
              }}
            >
              {inAccess ? 'Ohne neuen Bon fertig' : 'Zettel von Hand ergänzen'}
            </button>
          </>
        ) : (
          <button
            ref={finishRef}
            type="button"
            className="btn btn--primary btn--big"
            onClick={onDone}
          >
            Fertig
          </button>
        )}
      </div>
    </div>
  );
}
