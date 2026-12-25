import { useEffect, useRef, useState, type FormEvent } from 'react';
import { CodeField, codeFrom, codeProblem, Field } from './fields';
import { Brand, ClockIcon, ErrorIcon } from './icons';
import { signIn, type SignInResult } from './session/api';
import { endNote, type SessionEnd } from './session/end';

// Anmelden in einem Schritt (ADR 0071 Punkt 2 bis 4): Name, Passwort und Code aus der Authenticator-App. Kein
// „Passwort vergessen“, keine Registrierung, kein „angemeldet bleiben“: Konten entstehen nur per Befehl auf dem
// Server, die Sitzung endet mit dem Browser. Der Server antwortet bei jedem Fehlversuch gleich; die Seite verrät
// deshalb nicht, was falsch war. Die Bremse (429) hat eine eigene Meldung, ohne Wartezeit, die nennt der Server
// nicht. Sagt der Server nichts über die Angaben (Netz, Zeitgrenze, Serverfehler), schickt die Seite nicht zum
// Prüfen der Angaben, sondern sagt, dass der Server nicht erreichbar ist, und lässt die Eingaben stehen.

const MESSAGES = {
  failed: { title: 'Anmeldung nicht möglich.', text: 'Prüfe Name, Passwort und Code.' },
  throttled: { title: 'Zu viele Versuche.', text: 'Bitte später erneut versuchen.' },
  unavailable: { title: 'Server nicht erreichbar.', text: 'Bitte später erneut versuchen.' },
} as const;

type Failure = keyof typeof MESSAGES;
type FieldId = 'op-login' | 'op-password' | 'op-code';
type FieldErrors = Readonly<Record<FieldId, string | null>>;
type FocusTarget = FieldId | 'submit';
// Was den Fokus bekommen soll; `n` zählt hoch, damit dieselbe Bitte zweimal wirkt.
type FocusRequest = { readonly id: FocusTarget; readonly n: number } | null;

const NO_FIELD_ERRORS: FieldErrors = { 'op-login': null, 'op-password': null, 'op-code': null };
const FIELD_ORDER: readonly FieldId[] = ['op-login', 'op-password', 'op-code'];

// Fehler, die die Seite selbst erkennt, stehen am Feld. Sie verraten nichts über das Konto.
function validate(login: string, password: string, code: string): FieldErrors {
  return {
    'op-login': login ? null : 'Anmeldename fehlt.',
    'op-password': password ? null : 'Passwort fehlt.',
    'op-code': codeProblem(code),
  };
}

interface SignInProps {
  readonly ended: SessionEnd | null;
  readonly focusHeading: boolean;
  readonly onSignedIn: () => void;
  readonly say: (text: string) => void;
  readonly shout: (text: string) => void;
}

// Ein unerwarteter Fehler beim Anmelden sagt so wenig über die Angaben wie ein Netzfehler.
const UNAVAILABLE: () => SignInResult = () => 'unavailable';

function useSignInForm({ onSignedIn, say, shout }: SignInProps) {
  const [values, setValues] = useState<Readonly<Record<FieldId, string>>>({
    'op-login': '',
    'op-password': '',
    'op-code': '',
  });
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>(NO_FIELD_ERRORS);
  const [focus, setFocus] = useState<FocusRequest>(null);
  // Dass die Sitzung zu Ende ist, hat mit dem ersten Absenden seinen Zweck erfüllt. Was mit einer Eingabe ist, bleibt
  // stehen, bis die Anmeldung gelingt.
  const [sent, setSent] = useState(false);
  // Der Zustand kommt erst nach dem Zeichnen an; ein zweiter Klick davor darf keine zweite Anfrage schicken.
  const busyRef = useRef(false);

  const requestFocus = (id: FocusTarget): void =>
    setFocus((prev) => ({ id, n: (prev?.n ?? 0) + 1 }));

  const change = (id: FieldId, value: string): void => {
    setValues((prev) => ({ ...prev, [id]: value }));
    // Ein Feldfehler verschwindet, sobald im Feld getippt wird.
    setFieldErrors((prev) => (prev[id] === null ? prev : { ...prev, [id]: null }));
  };

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (busyRef.current) {
      say('Wird geprüft.');
      return;
    }
    setSent(true);
    const login = values['op-login'].trim();
    const password = values['op-password'];
    const code = codeFrom(values['op-code']);
    const errors = validate(login, password, code);
    setFieldErrors(errors);
    const first = FIELD_ORDER.find((id) => errors[id] !== null);
    if (first !== undefined) {
      requestFocus(first);
      shout(
        FIELD_ORDER.map((id) => errors[id])
          .filter((msg) => msg !== null)
          .join(' '),
      );
      return;
    }

    busyRef.current = true;
    setBusy(true);
    say('Wird geprüft.');
    let result: SignInResult;
    try {
      result = await signIn({ login, password, code }).catch(UNAVAILABLE);
    } finally {
      busyRef.current = false;
    }
    if (result === 'signed-in') {
      onSignedIn();
      return;
    }
    setBusy(false);
    setFailure(result);
    shout(`${MESSAGES[result].title} ${MESSAGES[result].text}`);
    if (result === 'unavailable') {
      // Nichts wurde geprüft: Die Eingaben bleiben, ein erneuter Versuch ist ein Druck auf den Knopf.
      requestFocus('submit');
      return;
    }
    // Passwort und Code leeren: Ein Code gilt nur einmal, der Name bleibt zum Korrigieren stehen.
    setValues((prev) => ({ ...prev, 'op-password': '', 'op-code': '' }));
    requestFocus('op-password');
  };

  const fieldProps = (id: FieldId) => ({
    id,
    value: values[id],
    busy,
    error: fieldErrors[id],
    failureId: failure === null ? null : 'signin-error',
    focusRequest: focus?.id === id ? focus.n : 0,
    onChange: (value: string) => change(id, value),
  });

  return {
    busy,
    failure,
    sent,
    submit,
    fieldProps,
    submitFocusRequest: focus?.id === 'submit' ? focus.n : 0,
  };
}

export function SignInPage(props: SignInProps) {
  const { ended, focusHeading } = props;
  const { busy, failure, sent, submit, fieldProps, submitFocusRequest } = useSignInForm(props);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const submitRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (focusHeading) headingRef.current?.focus();
  }, [focusHeading]);

  useEffect(() => {
    if (submitFocusRequest > 0) submitRef.current?.focus();
  }, [submitFocusRequest]);

  return (
    <main className="op-signin">
      <header className="op-signin__head">
        <Brand />
        <h1 ref={headingRef} tabIndex={-1}>
          Betreiber-Bereich
        </h1>
        <p className="op-signin__sub">Nur für den Betrieb von flovu, nicht für Restaurants.</p>
      </header>
      {ended === null || (sent && ended.input === 'none') ? null : <EndNote ended={ended} />}
      <form
        className="form"
        method="post"
        noValidate
        aria-labelledby="signin-title"
        onSubmit={(e) => void submit(e)}
      >
        <div className="form__group">
          <h2 className="form__title" id="signin-title">
            Anmelden
          </h2>
          {failure ? <FailureNote failure={failure} /> : null}
          <Field
            {...fieldProps('op-login')}
            label="Anmeldename"
            type="text"
            autoComplete="username"
            noAutoCapitalize
          />
          <Field
            {...fieldProps('op-password')}
            label="Passwort"
            type="password"
            autoComplete="current-password"
          />
          <CodeField {...fieldProps('op-code')} />
          <button
            ref={submitRef}
            type="submit"
            className="btn btn--primary btn--big op-submit"
            aria-disabled={busy ? true : undefined}
            aria-busy={busy ? true : undefined}
          >
            {busy ? 'Wird geprüft …' : 'Anmelden'}
          </button>
        </div>
      </form>
    </main>
  );
}

// Nach dem eigenen Abmelden nur, wenn dabei mit einer Eingabe etwas offen blieb. Keine Live-Rolle: Angesagt wird der
// Hinweis über die dauerhafte Region.
function EndNote({ ended }: { readonly ended: SessionEnd }) {
  const { title, text } = endNote(ended);
  if (text === '') return null;
  return (
    <div className="notes">
      <div className="note note--info">
        <ClockIcon />
        <div>
          <b>{title}</b>
          <span>{text}</span>
        </div>
      </div>
    </div>
  );
}

// Eine Meldung je Art des Fehlschlags; Symbol und Satz tragen den Zustand, nicht die Farbe allein. Keine Live-Rolle:
// Der Text geht über die dauerhafte Region mit role=alert.
function FailureNote({ failure }: { readonly failure: Failure }) {
  return (
    <div
      className={`note ${failure === 'throttled' ? 'note--warning' : 'note--error'} op-error`}
      id="signin-error"
    >
      {failure === 'throttled' ? <ClockIcon /> : <ErrorIcon />}
      <div>
        <b>{MESSAGES[failure].title}</b>
        <span>{MESSAGES[failure].text}</span>
      </div>
    </div>
  );
}
