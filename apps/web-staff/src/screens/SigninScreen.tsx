import type { Dispatch, RefObject } from 'react';
import type { SessionInfo } from '@fluvo/schemas';
import type { Action, ActiveSession, SignInArea, SigninState } from '../app-state';
import { SnapshotNotDeletedNote } from '../connectivity/ConnectionNotes';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { OutageNote } from '../connectivity/OutageNote';
import { BrandButton, NoteIcon, UserIcon } from '../icons';
import { NavBar, type NavPerson } from '../NavBar';
import { formatClock } from '../orders/format';
import type { ShellView } from '../view-url';
import { PeoplePanel } from './PeoplePanel';
import { PinPanel, type PinKey } from './PinPanel';

// Anmeldeseite (Personen + PIN), auch als Personenwechsel aus einer laufenden Sitzung (Prototyp, Zustand
// „wechsel"): mit Hinweis, wer angemeldet ist, Abmelden-Knopf und der Leiste zurück zur Übersicht. Die
// Fokusziele gehören der App, die beim Wechsel der Fläche den Fokus führt; hier werden sie nur angebracht.
export function SigninScreen({
  state,
  connection,
  pinLocked,
  signinOutage,
  peopleErrorReplaced,
  snapshotNotDeleted,
  outageNoteRef,
  switchNoteRef,
  expiredNoteRef,
  peopleHeadingRef,
  peopleErrorRef,
  pinHeadingRef,
  dispatch,
  onPinKey,
  submit,
  logout,
  backToShell,
}: {
  readonly state: SigninState;
  readonly connection: ConnectionStatus;
  readonly pinLocked: boolean;
  // Der Störungshinweis steht oben (offline/gestört oder an Stelle eines Fehlers aus der Störung).
  readonly signinOutage: boolean;
  readonly peopleErrorReplaced: boolean;
  readonly snapshotNotDeleted: boolean;
  readonly outageNoteRef: RefObject<HTMLDivElement | null>;
  readonly switchNoteRef: RefObject<HTMLDivElement | null>;
  readonly expiredNoteRef: RefObject<HTMLDivElement | null>;
  readonly peopleHeadingRef: RefObject<HTMLHeadingElement | null>;
  readonly peopleErrorRef: RefObject<HTMLDivElement | null>;
  readonly pinHeadingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
  readonly onPinKey: (key: PinKey) => void;
  readonly submit: () => Promise<void>;
  readonly logout: (name: string, area: SignInArea) => Promise<void>;
  readonly backToShell: (view: ShellView) => void;
}) {
  const { selectedId, expired, active, area } = state;
  const showsNav = active !== null && area === 'annahme';
  return (
    <div className={showsNav ? 'app-shell has-nav' : 'app-shell'}>
      <header className="appbar">
        <BrandButton
          area={area === 'owner' ? 'Inhaber' : 'Annahme'}
          onClick={() => dispatch({ type: 'open_choice' })}
        />
      </header>
      {signinOutage ? (
        <div className="notes">
          <OutageNote connection={connection} noteRef={outageNoteRef} />
        </div>
      ) : null}
      {active !== null ? (
        <SwitchNotes
          active={active}
          noteRef={switchNoteRef}
          onLogout={() => void logout(active.session.user.display_name, area)}
        />
      ) : null}
      {snapshotNotDeleted ? <SnapshotNotDeletedNote /> : null}
      {expired ? (
        <div className="notes">
          {/* Fokusziel, keine Live-Region: beides zusammen würde den Hinweis doppelt ansagen. */}
          <div
            className="note note--info"
            role="group"
            aria-labelledby="expired-note-title"
            ref={expiredNoteRef}
            tabIndex={-1}
          >
            <NoteIcon />
            <div>
              <b id="expired-note-title">Bitte neu anmelden.</b>
              <span>Eine Anmeldung gilt aus Sicherheitsgründen höchstens 24 Stunden.</span>
            </div>
          </div>
        </div>
      ) : null}
      <main className={`signin ${selectedId !== null ? 'signin--pin' : 'signin--people'}`}>
        <h1 className="visually-hidden">Anmelden</h1>

        <PeoplePanel
          state={state}
          errorReplaced={peopleErrorReplaced}
          headingRef={peopleHeadingRef}
          errorRef={peopleErrorRef}
          dispatch={dispatch}
        />

        <PinPanel
          state={state}
          connection={connection}
          pinLocked={pinLocked}
          signinOutage={signinOutage}
          headingRef={pinHeadingRef}
          dispatch={dispatch}
          onPinKey={onPinKey}
          submit={submit}
        />
      </main>
      {showsNav ? (
        <NavBar
          current="person"
          person={personOf(active.session)}
          onSwitchPerson={() => undefined}
          onShowOrders={() => backToShell('orders')}
          onShowToday={() => backToShell('today')}
        />
      ) : null}
    </div>
  );
}

function personOf(session: SessionInfo): NavPerson {
  return {
    name: session.user.display_name,
    sinceLabel: formatClock(session.signed_in_at, session.timezone),
  };
}

// Hinweis auf dem Personenwechsel (Prototyp annahme-anmelden, Zustand „wechsel"): wer angemeldet ist,
// was eine neue Anmeldung bewirkt, und Abmelden ohne neue Anmeldung.
function SwitchNotes({
  active,
  noteRef,
  onLogout,
}: {
  readonly active: ActiveSession;
  readonly noteRef: RefObject<HTMLDivElement | null>;
  readonly onLogout: () => void;
}) {
  const { name, sinceLabel } = personOf(active.session);
  return (
    <div className="notes">
      {active.logoutError ? (
        <div className="note note--error" role="alert">
          <NoteIcon />
          <div>
            <b>Abmelden hat nicht geklappt.</b>
            <span>{`${name} ist noch angemeldet. Bitte erneut versuchen.`}</span>
          </div>
        </div>
      ) : null}
      {/* Fokusziel, keine Live-Region: beides zusammen würde den Hinweis doppelt ansagen. */}
      <div
        className="note note--info"
        role="group"
        aria-labelledby="switch-note-title"
        ref={noteRef}
        tabIndex={-1}
      >
        <UserIcon />
        <div>
          <b id="switch-note-title">{`${name} ist angemeldet seit ${sinceLabel}.`}</b>
          <span>{`Wer sich jetzt anmeldet, übernimmt das Tablet; ${name} wird abgemeldet.`}</span>
        </div>
        <div className="note__acts">
          <button
            type="button"
            className="btn"
            aria-busy={active.loggingOut}
            // aria-disabled statt disabled: der Fokus bleibt auf dem Knopf, auch wenn das Abmelden
            // scheitert; doppelte Anfragen verhindert zusätzlich die App.
            aria-disabled={active.loggingOut ? true : undefined}
            onClick={active.loggingOut ? undefined : onLogout}
          >
            {`${name} abmelden`}
          </button>
        </div>
      </div>
    </div>
  );
}
