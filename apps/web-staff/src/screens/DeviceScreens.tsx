import { useEffect, useRef, useState, type Dispatch, type RefObject } from 'react';
import type { AuthApi } from '../api/auth';
import type { Action, State } from '../app-state';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { OutageNote } from '../connectivity/OutageNote';
import { cleanDeviceCode, writeDeviceCode } from '../device-token';
import { Brand, NoteIcon } from '../icons';
import { useWorkHold } from '../pwa/work-holds';
import { useDeviceCodeCheck, type DeviceCodeVerdict } from '../use-device-code-check';

// Bildschirme rund um den Geräte-Code: einrichten, einen neuen Code aus dem Link übernehmen, Code nicht
// speicherbar, Gerät dem Server unbekannt. Einen neuen Code prüft der Server, bevor das Tablet ihn speichert.

export type DeviceState = Extract<
  State,
  { readonly screen: 'setup' | 'storage_unavailable' | 'confirm_code' | 'device_unknown' }
>;

export function isDeviceState(state: State): state is DeviceState {
  return (
    state.screen === 'setup' ||
    state.screen === 'storage_unavailable' ||
    state.screen === 'confirm_code' ||
    state.screen === 'device_unknown'
  );
}

export function DeviceScreen({
  state,
  connection,
  pendingHint,
  api,
  headingRef,
  dispatch,
}: {
  readonly state: DeviceState;
  readonly connection: ConnectionStatus;
  // Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt.
  readonly pendingHint: boolean;
  readonly api: Pick<AuthApi, 'listPeople'>;
  // Überschrift des gezeigten Bildschirms; sie bekommt den Fokus.
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  const common = { headingRef, dispatch };
  switch (state.screen) {
    case 'storage_unavailable':
      return <StorageUnavailableScreen {...common} />;
    case 'confirm_code':
      return <ConfirmCodeScreen {...common} incoming={state.incoming} api={api} />;
    case 'device_unknown':
      return <DeviceUnknownScreen {...common} pendingHint={pendingHint} />;
    case 'setup':
      return (
        <SetupScreen {...common} connection={connection} pendingHint={pendingHint} api={api} />
      );
  }
}

type CodeProblem = Exclude<DeviceCodeVerdict, 'valid'>;

const CHECKING_TEXT = 'Der Code wird geprüft.';

function StorageUnavailableScreen({
  headingRef,
  dispatch,
}: {
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          Dieses Tablet kann den Code nicht dauerhaft speichern.
        </h1>
        <p>
          Das geht oft im privaten Modus nicht. Das Tablet im normalen Modus öffnen oder den
          privaten Modus beenden, dann erneut einrichten.
        </p>
        <div className="empty__acts">
          <button
            type="button"
            className="btn btn--primary btn--big"
            onClick={() => dispatch({ type: 'need_setup' })}
          >
            Erneut einrichten
          </button>
        </div>
      </main>
    </div>
  );
}

const KEPT_TEXT: Record<CodeProblem, { readonly title: string; readonly detail: string }> = {
  rejected: {
    title: 'Der neue Geräte-Code gilt nicht.',
    detail: 'Der alte bleibt gespeichert. Weiter geht es mit „Alten Code behalten“.',
  },
  throttled: {
    title: 'Zu viele Versuche.',
    detail: 'Der alte bleibt gespeichert. Einen Moment warten und erneut versuchen.',
  },
  unchecked: {
    title: 'Der neue Geräte-Code ist nicht geprüft.',
    detail:
      'Der alte bleibt gespeichert. Sobald der Server antwortet, noch einmal „Neuen Code übernehmen“ tippen.',
  },
};

// Der alte Code kann noch gelten, und angezeigt wurde er nur einmal: Ersetzt wird er erst, wenn der Server den neuen
// kennt, auch nicht ohne Antwort.
function ConfirmCodeScreen({
  incoming,
  api,
  headingRef,
  dispatch,
}: {
  readonly incoming: string;
  readonly api: Pick<AuthApi, 'listPeople'>;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  const { checking, check } = useDeviceCodeCheck(api);
  const [problem, setProblem] = useState<CodeProblem | null>(null);

  const take = () => {
    if (checking) return;
    setProblem(null);
    void check(incoming, (verdict) => {
      if (verdict !== 'valid') setProblem(verdict);
      else if (writeDeviceCode(incoming)) dispatch({ type: 'restart' });
      else dispatch({ type: 'storage_unavailable' });
    });
  };

  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          Neuen Geräte-Code übernehmen?
        </h1>
        <p>
          Dieser Link enthält einen anderen Geräte-Code als den gespeicherten. Nur übernehmen, wenn
          das Tablet neu eingerichtet werden soll.
        </p>
        {/* Beide Regionen stehen von Anfang an, damit Vorleser den Wechsel ansagen. */}
        <p role="status">{checking ? CHECKING_TEXT : ''}</p>
        <div role="alert">
          {problem === null ? null : (
            <div className="note note--error setup__note">
              <NoteIcon />
              <div>
                <b>{KEPT_TEXT[problem].title}</b>
                <span>{KEPT_TEXT[problem].detail}</span>
              </div>
            </div>
          )}
        </div>
        <div className="empty__acts">
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-busy={checking}
            aria-disabled={checking ? true : undefined}
            onClick={take}
          >
            Neuen Code übernehmen
          </button>
          <button
            type="button"
            className="btn btn--big"
            onClick={() => dispatch({ type: 'restart' })}
          >
            Alten Code behalten
          </button>
        </div>
      </main>
    </div>
  );
}

// Der Server kennt den gespeicherten Code nicht mehr, und er ist vom Tablet gelöscht: Der Weg zurück zum Einrichten
// kostet keinen gültigen Code.
function DeviceUnknownScreen({
  pendingHint,
  headingRef,
  dispatch,
}: {
  // Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt.
  readonly pendingHint: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      <main className="empty">
        <h1 ref={headingRef} tabIndex={-1}>
          Dieses Tablet ist nicht als Annahme-Gerät eingerichtet.
        </h1>
        <ResetPendingNote shown={pendingHint} afterSetup={false} />
        <p>
          Ohne eingerichtetes Gerät geht Anmelden nicht, auch nicht mit der richtigen PIN. Der
          Inhaber richtet das Tablet ein. Wurde es gesperrt, etwa nach einem Verlust, wird es dort
          neu eingerichtet.
        </p>
        <div className="empty__acts">
          <button
            type="button"
            className="btn btn--primary btn--big"
            onClick={() => dispatch({ type: 'need_setup' })}
          >
            Tablet einrichten
          </button>
        </div>
      </main>
    </div>
  );
}

function SetupScreen({
  connection,
  pendingHint,
  api,
  headingRef,
  dispatch,
}: {
  readonly connection: ConnectionStatus;
  // Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt.
  readonly pendingHint: boolean;
  readonly api: Pick<AuthApi, 'listPeople'>;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  return (
    <div className="app-shell">
      <header className="appbar">
        <Brand />
      </header>
      <SetupForm
        connection={connection}
        pendingHint={pendingHint}
        api={api}
        headingRef={headingRef}
        onAccepted={(code, codeUnchecked) => {
          if (writeDeviceCode(code)) dispatch({ type: 'to_choice', codeUnchecked });
          else dispatch({ type: 'storage_unavailable' });
        }}
      />
    </div>
  );
}

// Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt; ihre Eingabe ist mit dem Gerät verworfen.
// Ohne Personendaten: nur, was zu tun ist — passend zum Bildschirm. Die Live-Region steht von Anfang an
// im Baum, damit der Hinweis angesagt wird.
function ResetPendingNote({
  shown,
  afterSetup,
}: {
  readonly shown: boolean;
  // Einrichten-Bildschirm: der Weg führt über Einrichten und Anmelden.
  readonly afterSetup: boolean;
}) {
  return (
    <div role="status">
      {shown ? (
        <p className="note note--warning">
          {afterSetup
            ? 'Eine Bestellung war noch nicht geklärt. Nach dem Einrichten und Anmelden zuerst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.'
            : 'Eine Bestellung war noch nicht geklärt. Sobald das Tablet wieder eingerichtet ist, zuerst in der Übersicht prüfen, ob sie schon da ist — nur wenn nicht, neu aufnehmen.'}
        </p>
      ) : null}
    </div>
  );
}

const HINT_ID = 'device-code-hint';
const ERROR_ID = 'device-code-error';

type FieldProblem = 'empty' | 'rejected' | 'throttled';

const FIELD_PROBLEM_TEXT: Record<FieldProblem, string> = {
  empty: 'Bitte den Geräte-Code einfügen.',
  rejected:
    'Dieser Geräte-Code gilt nicht. Kopiere ihn noch einmal vollständig oder richte im Inhaber-Bereich ein neues Gerät ein.',
  throttled: 'Zu viele Versuche. Einen Moment warten und erneut versuchen.',
};

function SetupForm({
  connection,
  pendingHint,
  api,
  headingRef,
  onAccepted,
}: {
  readonly connection: ConnectionStatus;
  readonly pendingHint: boolean;
  readonly api: Pick<AuthApi, 'listPeople'>;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  // `unchecked`: Der Server hat nicht geantwortet, der Code gilt vorläufig.
  readonly onAccepted: (code: string, unchecked: boolean) => void;
}) {
  const [code, setCode] = useState('');
  // Ein Objekt je Fund, damit derselbe Fund beim nächsten Absenden den Fokus wieder ins Feld holt.
  const [problem, setProblem] = useState<{ readonly kind: FieldProblem } | null>(null);
  const { checking, check } = useDeviceCodeCheck(api);
  useWorkHold(code !== '');
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (problem !== null) inputRef.current?.focus();
  }, [problem]);

  const submit = () => {
    if (checking) return;
    const cleaned = cleanDeviceCode(code);
    if (cleaned === '') {
      setProblem({ kind: 'empty' });
      return;
    }
    setProblem(null);
    void check(cleaned, (verdict) => {
      if (verdict === 'rejected' || verdict === 'throttled') setProblem({ kind: verdict });
      else onAccepted(cleaned, verdict === 'unchecked');
    });
  };

  return (
    <main className="empty">
      <h1 ref={headingRef} tabIndex={-1}>
        Tablet einrichten
      </h1>
      {/* Einrichten bleibt möglich: Der Code wird gespeichert und beim Anmelden geprüft. */}
      {isOffline(connection) ? <OutageNote connection={connection} /> : null}
      <ResetPendingNote shown={pendingHint} afterSetup />
      <p>
        Dieses Tablet ist noch nicht als Annahme-Gerät hinterlegt. Den Geräte-Code aus der
        Einrichtung hier einfügen; danach erscheinen die Personen zum Anmelden.
      </p>
      <form
        className="setup__form"
        onSubmit={(event) => {
          event.preventDefault();
          submit();
        }}
      >
        <div className="field">
          <label className="field__label" htmlFor="device-code">
            Geräte-Code
          </label>
          <input
            id="device-code"
            ref={inputRef}
            className="field__input"
            type="text"
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            readOnly={checking}
            aria-invalid={problem !== null && problem.kind !== 'throttled'}
            aria-describedby={problem === null ? HINT_ID : ERROR_ID}
            value={code}
            onChange={(event) => {
              setCode(event.target.value);
              setProblem(null);
            }}
          />
          {problem === null ? (
            <p className="field__hint" id={HINT_ID}>
              {checking ? CHECKING_TEXT : 'Der Code wurde beim Einrichten einmal angezeigt.'}
            </p>
          ) : null}
          {/* Beide Regionen stehen von Anfang an, damit Vorleser den Wechsel ansagen. */}
          <p className="field__error" id={ERROR_ID} role="alert">
            {problem === null ? '' : FIELD_PROBLEM_TEXT[problem.kind]}
          </p>
          <p className="visually-hidden" role="status">
            {checking ? CHECKING_TEXT : ''}
          </p>
        </div>
        <button
          type="submit"
          className="btn btn--primary btn--big"
          aria-busy={checking}
          aria-disabled={checking ? true : undefined}
        >
          Einrichten
        </button>
      </form>
    </main>
  );
}
