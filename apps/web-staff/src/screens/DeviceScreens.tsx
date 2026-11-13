import { useRef, useState, type Dispatch, type RefObject } from 'react';
import type { Action } from '../app-state';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { OutageNote } from '../connectivity/OutageNote';
import { writeDeviceCode } from '../device-token';
import { Brand } from '../icons';
import { useWorkHold } from '../pwa/work-holds';

// Bildschirme rund um den Geräte-Code: einrichten, einen neuen Code aus dem Link übernehmen, Code nicht
// speicherbar, Gerät dem Server unbekannt.

export function StorageUnavailableScreen({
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

export function ConfirmCodeScreen({
  incoming,
  headingRef,
  dispatch,
}: {
  readonly incoming: string;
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
          Neuen Geräte-Code übernehmen?
        </h1>
        <p>
          Dieser Link enthält einen anderen Geräte-Code als den gespeicherten. Nur übernehmen, wenn
          das Tablet neu eingerichtet werden soll.
        </p>
        <div className="empty__acts">
          <button
            type="button"
            className="btn btn--primary btn--big"
            onClick={() => {
              if (writeDeviceCode(incoming)) dispatch({ type: 'restart' });
              else dispatch({ type: 'storage_unavailable' });
            }}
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

export function DeviceUnknownScreen({
  pendingHint,
  headingRef,
}: {
  // Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt.
  readonly pendingHint: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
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
      </main>
    </div>
  );
}

export function SetupScreen({
  connection,
  pendingHint,
  emptySubmit,
  headingRef,
  dispatch,
}: {
  readonly connection: ConnectionStatus;
  // Beim Neu-Einrichten war eine Anlage unterwegs oder ungeklärt.
  readonly pendingHint: boolean;
  readonly emptySubmit: boolean;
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
        emptySubmit={emptySubmit}
        headingRef={headingRef}
        onSubmit={(code) => {
          if (writeDeviceCode(code)) dispatch({ type: 'to_choice' });
          else dispatch({ type: 'storage_unavailable' });
        }}
        onEmpty={() => dispatch({ type: 'setup_empty' })}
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

function SetupForm({
  connection,
  pendingHint,
  emptySubmit,
  headingRef,
  onSubmit,
  onEmpty,
}: {
  readonly connection: ConnectionStatus;
  readonly pendingHint: boolean;
  readonly emptySubmit: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly onSubmit: (code: string) => void;
  readonly onEmpty: () => void;
}) {
  const [code, setCode] = useState('');
  useWorkHold(code !== '');
  const inputRef = useRef<HTMLInputElement>(null);
  return (
    <main className="empty">
      <h1 ref={headingRef} tabIndex={-1}>
        Tablet einrichten
      </h1>
      {/* Einrichten bleibt möglich: der Code wird nur auf dem Tablet gespeichert. */}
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
          const trimmed = code.trim();
          if (trimmed.length > 0) onSubmit(trimmed);
          else {
            // Leeres Absenden: Feld markieren, Fokus hinein, Hinweis als Ansage (Review).
            onEmpty();
            inputRef.current?.focus();
          }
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
            aria-invalid={emptySubmit}
            aria-describedby="device-code-hint"
            value={code}
            onChange={(event) => setCode(event.target.value)}
          />
          <p
            className="field__hint"
            id="device-code-hint"
            {...(emptySubmit ? { role: 'alert' } : {})}
          >
            {emptySubmit
              ? 'Bitte den Geräte-Code einfügen.'
              : 'Der Code wurde beim Einrichten einmal angezeigt.'}
          </p>
        </div>
        <button type="submit" className="btn btn--primary btn--big">
          Einrichten
        </button>
      </form>
    </main>
  );
}
