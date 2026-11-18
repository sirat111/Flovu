import type { Dispatch, RefObject } from 'react';
import type { PersonForDevice } from '@fluvo/schemas';
import type { Action, LoadError, SigninState } from '../app-state';
import { NoteIcon, UserIcon } from '../icons';
import { FORGOT_PIN } from './signin-text';

const LOAD_ERROR_TEXT: Record<LoadError, { readonly title: string; readonly detail: string }> = {
  network: {
    title: 'Keine Verbindung.',
    detail: 'Die Personen ließen sich nicht laden. Mit Internet erneut versuchen.',
  },
  throttled: { title: 'Zu viele Versuche.', detail: 'Einen Moment warten und erneut versuchen.' },
  timeout: {
    title: 'Das hat zu lange gedauert.',
    detail: 'Die Personen ließen sich nicht laden. Bitte erneut versuchen.',
  },
  bad_request: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Personen ließen sich nicht laden.',
  },
  error: {
    title: 'Etwas ist schiefgelaufen.',
    detail: 'Die Personen ließen sich nicht laden.',
  },
};

// Personenspalte der Anmeldeseite: wer arbeitet, Ladezustand und Ladefehler der Liste.
export function PeoplePanel({
  state,
  errorReplaced,
  headingRef,
  errorRef,
  dispatch,
}: {
  readonly state: SigninState;
  // Der Störungshinweis oben ersetzt den Ladefehler.
  readonly errorReplaced: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly errorRef: RefObject<HTMLDivElement | null>;
  readonly dispatch: Dispatch<Action>;
}) {
  const { people, peopleError, selectedId, active, area } = state;
  // Bei „Inhaber“ stehen nur Inhaber-Personen zur Wahl: Führung, kein Recht (ADR 0050 Punkt 5).
  const offered =
    people === 'loading' || area === 'annahme'
      ? people
      : people.filter((person) => person.role === 'owner');
  return (
    <section className="panel panel--people" aria-labelledby="h-people">
      <h2 id="h-people" ref={headingRef} tabIndex={-1}>
        {area === 'owner' ? 'Inhaber anmelden' : 'Wer arbeitet jetzt?'}
      </h2>
      {errorReplaced ? null : peopleError !== null ? (
        // Benannter Bereich (aria-labelledby auf den Titel): wird beim Fokus vorgelesen (Review).
        <div
          className="note note--error"
          role="group"
          aria-labelledby="people-error-title"
          ref={errorRef}
          tabIndex={-1}
        >
          <NoteIcon />
          <div>
            <b id="people-error-title">{LOAD_ERROR_TEXT[peopleError].title}</b>
            <span>{LOAD_ERROR_TEXT[peopleError].detail}</span>
          </div>
          <div className="note__acts">
            <button
              type="button"
              className="btn"
              onClick={() => dispatch({ type: 'retry_people' })}
            >
              Erneut versuchen
            </button>
          </div>
        </div>
      ) : people === 'loading' ? (
        <p role="status">Personen werden geladen…</p>
      ) : offered === 'loading' ? null : offered.length === 0 ? (
        <p className="panel__hint">
          {area === 'owner'
            ? 'Noch kein Inhaber angelegt. flovu richtet den Inhaber ein.'
            : 'Noch niemand angelegt. Der Inhaber legt jede Person mit Namen und PIN an.'}
        </p>
      ) : (
        <ul className="people">
          {offered.map((person) => (
            <PersonTile
              key={person.user_id}
              person={person}
              selected={person.user_id === selectedId}
              signedIn={active !== null && person.user_id === active.session.user.user_id}
              onPick={() => dispatch({ type: 'select', id: person.user_id })}
            />
          ))}
        </ul>
      )}
      <p className="panel__hint">
        {`Den eigenen Namen antippen, dann die PIN eingeben. ${FORGOT_PIN[area]}`}
      </p>
    </section>
  );
}

function CheckIcon() {
  return (
    <svg
      className="icon person__check"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      focusable="false"
    >
      <path d="M5 13l4 4L19 7" />
    </svg>
  );
}

function PersonTile({
  person,
  selected,
  signedIn,
  onPick,
}: {
  readonly person: PersonForDevice;
  readonly selected: boolean;
  readonly signedIn: boolean;
  readonly onPick: () => void;
}) {
  // Person wechseln bleibt auch während eines laufenden Logins möglich; ein veraltetes Ergebnis wird
  // über die Generation verworfen (Review), statt die Auswahl zu sperren.
  return (
    <li>
      <button type="button" className="person" aria-pressed={selected} onClick={onPick}>
        <UserIcon />
        <span className="person__name">
          {person.display_name}
          {person.role === 'owner' ? <small>Inhaber</small> : null}
          {signedIn ? <small>angemeldet</small> : null}
        </span>
        {selected ? (
          <>
            <CheckIcon />
            <span className="visually-hidden">, gewählt</span>
          </>
        ) : null}
      </button>
    </li>
  );
}
