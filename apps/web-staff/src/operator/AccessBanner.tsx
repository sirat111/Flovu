import type { OperatorSessionInfo } from '@fluvo/schemas';
import { InfoIcon } from '../icons';
import { formatClock } from '../orders/format';
import { ACCESS_REASON_ID, WRITE_LOCK_REASON } from './write-lock';

// Hinweisbalken des Betreiber-Zugriffs (ADR 0075, Baustein Notice mit `note--info` und `.note__acts`): steht über
// Annahme und Inhaber-Bereich in jeder Ansicht, nennt das Restaurant, „nur ansehen“ und das späteste Ende in der
// Zeitzone des Restaurants, dazu, dass der Zugriff mit der Anmeldung im Betreiber-Bereich früher endet. Eine benannte
// Region, keine Alarmmeldung — er steht dauernd da. „Zugriff beenden“ ist der einzige ändernde Weg des Zugriffs;
// läuft er, heißt der Knopf „Wird beendet …“ und eine Status-Region sagt es einmal an; scheitert er, sagt der Balken
// es und der Knopf bleibt. Der Grund der Sperre steht hier sichtbar; jeder gesperrte Knopf und jedes Feld, das nichts
// annimmt, verweist darauf — in einem offenen Blatt auf dessen eigenen Text im Kopf (`SheetAccessReason`), denn
// dahinter ist der Balken `inert`.

export type AccessEnding = 'idle' | 'pending' | 'failed';

const ENDS_EARLIER = 'Er endet früher, wenn deine Anmeldung im Betreiber-Bereich abläuft.';
const END_FAILED =
  'Zugriff beenden hat nicht geklappt. Der Zugriff besteht womöglich noch — bitte erneut versuchen.';
const ENDING_SAID = 'Zugriff wird beendet.';
// Nur mit geprüftem Rückweg; ohne ihn bleibt die Seite „Zugriff beendet“ stehen, und die Ansage verspräche zu viel.
const ENDING_RETURNING_SAID =
  'Zugriff wird beendet. Danach geht es zurück in den Betreiber-Bereich.';

export function AccessBanner({
  session,
  ending,
  returnsAfterEnd,
  onEnd,
}: {
  readonly session: OperatorSessionInfo;
  readonly ending: AccessEnding;
  readonly returnsAfterEnd: boolean;
  readonly onEnd: () => void;
}) {
  const pending = ending === 'pending';
  const endingSaid = returnsAfterEnd ? ENDING_RETURNING_SAID : ENDING_SAID;
  return (
    <section className="notes access-bar" aria-label="Betreiber-Zugriff">
      <div className="note note--info">
        <InfoIcon />
        <div>
          <b>{`Betreiber-Zugriff auf ${session.restaurant.name}`}</b>{' '}
          <span id={ACCESS_REASON_ID}>{WRITE_LOCK_REASON}</span>{' '}
          <span>
            {`Der Zugriff endet spätestens ${formatClock(session.access_ends_at, session.timezone)}.`}
          </span>{' '}
          <span>{ENDS_EARLIER}</span>
        </div>
        <div className="note__acts">
          {/* Während das Beenden läuft, zählt ein weiterer Tipp nicht; der Knopf bleibt fokussierbar. */}
          <button
            type="button"
            className="btn"
            aria-busy={pending || undefined}
            aria-disabled={pending || undefined}
            onClick={pending ? undefined : onEnd}
          >
            {pending ? 'Wird beendet …' : 'Zugriff beenden'}
          </button>
        </div>
      </div>
      <p role="status" className="visually-hidden">
        {pending ? endingSaid : null}
      </p>
      {ending === 'failed' ? (
        <p className="blocked" role="alert">
          {END_FAILED}
        </p>
      ) : null}
    </section>
  );
}
