import type { OperatorSessionInfo } from '@fluvo/schemas';
import { AlertIcon, InfoIcon } from '../icons';
import { formatClock } from '../orders/format';

// Hinweisbalken des Betreiber-Zugriffs (ADR 0075, Baustein Notice mit `note--info` und `.note__acts`): steht über
// Annahme und Inhaber-Bereich in jeder Ansicht, nennt das Restaurant, wie Änderungen dort erscheinen und das späteste
// Ende in der Zeitzone des Restaurants, dazu, dass der Zugriff mit der Anmeldung im Betreiber-Bereich früher endet. Eine benannte
// Region, keine Alarmmeldung — er steht dauernd da. In den letzten fünf Minuten wird er zur Warnung und sagt, was mit dem
// Ende verloren geht; hörbar sagt es `AccessEndScope`. Was gesperrt ist, sagt nicht er, sondern der Ort (`write-lock.tsx`).
// Läuft „Zugriff beenden“, heißt der Knopf „Wird beendet …“ und eine Status-Region sagt es einmal an; scheitert er, sagt der Balken
// es und der Knopf bleibt.

export type AccessEnding = 'idle' | 'pending' | 'failed';

const SHOWN_AS = 'Was du änderst, steht dort als „Betreiber“ im Verlauf.';
const ENDS_EARLIER = 'Er endet früher, wenn deine Anmeldung im Betreiber-Bereich abläuft.';
const FINISH_NOW = 'Offene Eingaben jetzt abschließen, danach sind sie weg.';

// Balken und Meldung sagen dasselbe.
export function endsSoonText(session: OperatorSessionInfo): string {
  return `Der Zugriff endet in höchstens 5 Minuten, um ${formatClock(session.access_ends_at, session.timezone)}.`;
}

export function endsSoonSaid(session: OperatorSessionInfo): string {
  return `${endsSoonText(session)} ${FINISH_NOW}`;
}

const END_FAILED =
  'Zugriff beenden hat nicht geklappt. Der Zugriff besteht womöglich noch — bitte erneut versuchen.';
const ENDING_SAID = 'Zugriff wird beendet.';
// Nur mit geprüftem Rückweg und ohne unbestätigte Bestellung; sonst bleibt die Seite „Zugriff beendet“ stehen, und die
// Ansage verspräche zu viel.
const ENDING_RETURNING_SAID =
  'Zugriff wird beendet. Danach geht es zurück in den Betreiber-Bereich.';

export function AccessBanner({
  session,
  ending,
  endsSoon,
  returnsAfterEnd,
  onEnd,
}: {
  readonly session: OperatorSessionInfo;
  readonly ending: AccessEnding;
  readonly endsSoon: boolean;
  readonly returnsAfterEnd: boolean;
  readonly onEnd: () => void;
}) {
  const pending = ending === 'pending';
  const endingSaid = returnsAfterEnd ? ENDING_RETURNING_SAID : ENDING_SAID;
  return (
    <section className="notes access-bar" aria-label="Betreiber-Zugriff">
      <div className={`note ${endsSoon ? 'note--warning' : 'note--info'}`}>
        {endsSoon ? <AlertIcon /> : <InfoIcon />}
        <div>
          <b>{`Betreiber-Zugriff auf ${session.restaurant.name}.`}</b> <span>{SHOWN_AS}</span>{' '}
          {endsSoon ? (
            <>
              <b>{endsSoonText(session)}</b> <span>{FINISH_NOW}</span>
            </>
          ) : (
            <>
              <span>
                {`Der Zugriff endet spätestens ${formatClock(session.access_ends_at, session.timezone)}.`}
              </span>{' '}
              <span>{ENDS_EARLIER}</span>
            </>
          )}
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
