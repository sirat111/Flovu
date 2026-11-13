import type { Dispatch, RefObject } from 'react';
import type { PersonForDevice } from '@fluvo/schemas';
import {
  isOutageLike,
  type Action,
  type PinError,
  type SignInArea,
  type SigninState,
} from '../app-state';
import type { ConnectionStatus } from '../connectivity/connectivity';
import { AlertIcon, NoteIcon, UserIcon } from '../icons';
import { PIN_MIN } from '../signin-reducer';
import { FORGOT_PIN, LOCKED_REASON, signinBlockedReason } from './signin-text';

// Eine Taste des Ziffernfelds, per Tipp oder Tastatur.
export type PinKey = { readonly type: 'digit'; readonly d: string } | { readonly type: 'del' };

const PIN_ERROR_TEXT: Record<PinError, { readonly title: string; readonly detail: string }> = {
  invalid: {
    title: 'PIN stimmt nicht.',
    // Die Regel, keine Restversuche: die sagt der Server bewusst nicht (ADR 0025 Punkt 8).
    detail: 'Noch einmal eingeben. Nach 5 falschen Versuchen ist Anmelden für 5 Minuten gesperrt.',
  },
  locked: { title: 'Zu viele falsche Versuche.', detail: LOCKED_REASON },
  throttled: { title: 'Zu viele Versuche.', detail: 'Einen Moment warten und erneut versuchen.' },
  network: { title: 'Keine Verbindung.', detail: 'Anmelden geht erst wieder mit Internet.' },
  timeout: { title: 'Das hat zu lange gedauert.', detail: 'Bitte erneut versuchen.' },
  bad_request: { title: 'Anmelden nicht möglich.', detail: 'Bitte erneut versuchen.' },
  error: { title: 'Etwas ist schiefgelaufen.', detail: 'Bitte erneut versuchen.' },
};

function pinErrorDetail(error: PinError, area: SignInArea): string {
  const detail = PIN_ERROR_TEXT[error].detail;
  return error === 'locked' ? `${detail} ${FORGOT_PIN[area]}` : detail;
}

interface PinPadProps {
  readonly state: SigninState;
  readonly connection: ConnectionStatus;
  readonly pinLocked: boolean;
  // Der Störungshinweis oben ersetzt Login-Fehler, die von der Störung kommen können.
  readonly signinOutage: boolean;
  readonly headingRef: RefObject<HTMLHeadingElement | null>;
  readonly dispatch: Dispatch<Action>;
  readonly onPinKey: (key: PinKey) => void;
  readonly submit: () => Promise<void>;
}

// PIN-Spalte der Anmeldeseite: Hinweis bis zur Personenwahl, danach das Ziffernfeld.
export function PinPanel(props: PinPadProps) {
  const { people, selectedId } = props.state;
  const selected =
    people !== 'loading' ? (people.find((p) => p.user_id === selectedId) ?? null) : null;
  return (
    <section
      className="panel panel--pin"
      aria-label={selected === null ? 'PIN' : undefined}
      aria-labelledby={selected === null ? undefined : 'h-pin'}
    >
      {selected === null ? (
        <div className="pin__wait">
          <UserIcon />
          <b>Zuerst den eigenen Namen antippen.</b>
          <span>Dann erscheint hier das Ziffernfeld.</span>
        </div>
      ) : (
        <PinPad {...props} selected={selected} />
      )}
    </section>
  );
}

function PinPad({
  state,
  connection,
  pinLocked,
  signinOutage,
  headingRef,
  dispatch,
  onPinKey,
  submit,
  selected,
}: PinPadProps & { readonly selected: PersonForDevice }) {
  const { pin, error, submitting, area } = state;
  const pinError: PinError | null = pinLocked
    ? 'locked'
    : error !== null && error !== 'locked' && !(signinOutage && isOutageLike(error))
      ? error
      : null;
  // Ohne Verbindung oder bei gestörtem Server kann keine Anmeldung gelingen: gesperrt mit Grund
  // (Prototyp annahme-anmelden); die Ziffern bleiben bedienbar.
  const reason = signinBlockedReason(connection, pin, pinLocked);
  const blocked = reason !== null || submitting;
  return (
    <>
      <div className="pin__head">
        <h2 id="h-pin" ref={headingRef} tabIndex={-1}>
          PIN für {selected.display_name}
        </h2>
        <button
          type="button"
          className="btn pin__back"
          onClick={() => dispatch({ type: 'unpick' })}
        >
          Andere Person
        </button>
      </div>

      <div className="dots" aria-hidden="true">
        {Array.from({ length: Math.max(PIN_MIN, pin.length) }, (_, index) => (
          <span key={index} className={`dot${index < pin.length ? ' dot--on' : ''}`} />
        ))}
      </div>
      {/* Dauerhafte Live-Regionen (Prototyp): Ziffernzahl höflich, Fehler als alert — nie frisch
        eingefügt, damit Vorleser sie zuverlässig ansagen. */}
      <PinAnnouncements state={state} reason={reason} pinError={pinError} />

      {pinError !== null ? (
        // Sichtbar für Sehende; die Ansage macht die dauerhafte alert-Region oben, damit der
        // Fehler nicht doppelt vorgelesen wird (Review).
        <div
          className="note note--error"
          aria-hidden="true"
          {...(pinError === 'locked' ? { id: 'pin-reason' } : {})}
        >
          {pinError === 'locked' ? <AlertIcon /> : <NoteIcon />}
          <div>
            <b>{PIN_ERROR_TEXT[pinError].title}</b>
            <span>{pinErrorDetail(pinError, area)}</span>
          </div>
        </div>
      ) : null}

      <PinKeys
        pinLocked={pinLocked}
        blocked={blocked}
        submitting={submitting}
        reason={reason}
        onPinKey={onPinKey}
        submit={submit}
      />
      {submitting ? (
        <p className="panel__hint">Anmeldung läuft…</p>
      ) : reason !== null && reason !== LOCKED_REASON ? (
        <p className="panel__hint" id="pin-reason">
          {reason}
        </p>
      ) : null}
    </>
  );
}

function PinAnnouncements({
  state,
  reason,
  pinError,
}: {
  readonly state: SigninState;
  readonly reason: string | null;
  readonly pinError: PinError | null;
}) {
  const { pin, area } = state;
  // Ein Tipp auf das gesperrte „Anmelden“ sagte den Grund. Jeder Wechsel der Verbindung stellt ihn
  // still: die Region bleibt bis zur nächsten Eingabe leer, weder der Grund noch sachfremd die
  // Ziffernzahl wird von selbst erneut vorgelesen.
  const blockedSaid = state.blockedSaid;
  return (
    <>
      <div className="visually-hidden" aria-live="polite">
        {state.lockOverSaid ? (
          'Anmelden geht wieder.'
        ) : blockedSaid !== null ? (
          blockedSaid !== 'silent' && blockedSaid.text === reason ? (
            <span key={blockedSaid.key}>{blockedSaid.text}</span>
          ) : (
            ''
          )
        ) : pin.length > 0 ? (
          `${pin.length} ${pin.length === 1 ? 'Ziffer' : 'Ziffern'} eingegeben`
        ) : (
          ''
        )}
      </div>
      <div className="visually-hidden" role="alert">
        {pinError !== null
          ? `${PIN_ERROR_TEXT[pinError].title} ${pinErrorDetail(pinError, area)}`
          : ''}
      </div>
    </>
  );
}

function PinKeys({
  pinLocked,
  blocked,
  submitting,
  reason,
  onPinKey,
  submit,
}: {
  readonly pinLocked: boolean;
  readonly blocked: boolean;
  readonly submitting: boolean;
  readonly reason: string | null;
  readonly onPinKey: (key: PinKey) => void;
  readonly submit: () => Promise<void>;
}) {
  return (
    <div className="keys" role="group" aria-label="Ziffernfeld">
      {[1, 2, 3, 4, 5, 6, 7, 8, 9].map((digit) => (
        <button
          key={digit}
          type="button"
          className="btn"
          aria-disabled={pinLocked ? true : undefined}
          onClick={() => onPinKey({ type: 'digit', d: String(digit) })}
        >
          {digit}
        </button>
      ))}
      <button
        type="button"
        className="btn key--word"
        aria-disabled={pinLocked ? true : undefined}
        onClick={() => onPinKey({ type: 'del' })}
      >
        Löschen
      </button>
      <button
        type="button"
        className="btn"
        aria-disabled={pinLocked ? true : undefined}
        onClick={() => onPinKey({ type: 'digit', d: '0' })}
      >
        0
      </button>
      <button
        type="button"
        className="btn btn--primary key--word"
        aria-disabled={blocked}
        aria-busy={submitting}
        aria-describedby={!submitting && reason !== null ? 'pin-reason' : undefined}
        onClick={() => void submit()}
      >
        Anmelden
      </button>
    </div>
  );
}
