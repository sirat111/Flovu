import { useCallback, useEffect, useRef, useState } from 'react';
import type { InvitationsApi, RedeemResult } from '../api/invitations';
import { isOffline, type ConnectionStatus } from '../connectivity/connectivity';
import { canStoreDeviceCode } from '../device-token';
import { Brand, CancelledIcon, DocumentIcon, NoteIcon } from '../icons';
import { useWorkHold } from '../pwa/work-holds';

// Restaurant einrichten (ADR 0050 Punkt 2, 3, 6; Prototyp aktivierung): die öffentliche Seite des einmaligen
// Links. Mit Link vergibt der Inhaber die PIN über das Ziffernfeld (zweimal, nie Ziffern zeigen), das Einlösen
// richtet das Gerät ein. Ohne Link nur ein ehrlicher Hinweis, kein E-Mail-Feld. Ob ein Link gilt, sagt erst der
// Server beim Einlösen, und nur mit einem Grund: Vorab gibt es keine Prüfung und keinen Restaurantnamen.
//
// Der Token liegt nur hier im Arbeitsspeicher, weil die Adresse ihn beim Start abgegeben hat; solange er offen
// ist, darf eine neue App-Fassung nicht neu laden.

const PIN_MIN = 4;
const PIN_MAX = 6;

type Failure = Exclude<RedeemResult['status'], 'ok' | 'invalid'>;

const FAILURE_TEXT: Record<Failure, { readonly title: string; readonly detail: string }> = {
  network: { title: 'Keine Verbindung.', detail: 'Einrichten geht erst wieder mit Internet.' },
  timeout: { title: 'Das hat zu lange gedauert.', detail: 'Bitte erneut versuchen.' },
  throttled: { title: 'Zu viele Versuche.', detail: 'Einen Moment warten und erneut versuchen.' },
  error: { title: 'Etwas ist schiefgelaufen.', detail: 'Bitte erneut versuchen.' },
};

const MISMATCH_TEXT = {
  title: 'Die PINs stimmen nicht überein.',
  detail: 'Gib sie noch einmal ein.',
};

function offlineText(connection: ConnectionStatus): string {
  return connection === 'degraded'
    ? 'Server gestört. Einrichten geht erst wieder, wenn der Server antwortet.'
    : 'Keine Verbindung. Einrichten geht erst wieder mit Internet.';
}

export interface ActivationScreenProps {
  readonly token: string | null;
  readonly connection: ConnectionStatus;
  readonly api: InvitationsApi;
  // Es gibt schon einen Geräte-Code: Dann führt auch eine Sackgasse dieser Seite zur Wahl.
  readonly deviceIsSetUp: boolean;
  readonly onRedeemed: (deviceToken: string) => void;
  readonly onStorageUnavailable: () => void;
  readonly onShowChoice: () => void;
}

function DeadEnd({
  icon,
  title,
  text,
  deviceIsSetUp,
  onShowChoice,
}: {
  readonly icon: React.ReactNode;
  readonly title: string;
  readonly text: string;
  readonly deviceIsSetUp: boolean;
  readonly onShowChoice: () => void;
}) {
  const headingRef = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    headingRef.current?.focus();
  }, []);
  return (
    <div className="activation__dead-end">
      <span className="activation__dead-end-icon">{icon}</span>
      <h1 ref={headingRef} tabIndex={-1}>
        {title}
      </h1>
      <p>{text}</p>
      {deviceIsSetUp ? (
        <div className="empty__acts">
          <button type="button" className="btn btn--primary btn--big" onClick={onShowChoice}>
            Zur Bereichswahl
          </button>
        </div>
      ) : null}
    </div>
  );
}

function PinForm({
  token,
  connection,
  api,
  onRedeemed,
  onStorageUnavailable,
  onRejected,
}: {
  readonly token: string;
  readonly connection: ConnectionStatus;
  readonly api: InvitationsApi;
  readonly onRedeemed: (deviceToken: string) => void;
  readonly onStorageUnavailable: () => void;
  readonly onRejected: () => void;
}) {
  const [step, setStep] = useState<1 | 2>(1);
  const [first, setFirst] = useState('');
  const [pin, setPin] = useState('');
  const [mismatch, setMismatch] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [said, setSaid] = useState<{ readonly text: string; readonly key: number } | null>(null);
  // Sperrt schon beim zweiten Tipp im selben Takt, bevor der Zustand neu zeichnet: der Link gilt nur einmal.
  const redeemingRef = useRef(false);
  const headingRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    headingRef.current?.focus();
  }, [step]);

  const offline = isOffline(connection);
  const keysBlocked = offline ? offlineText(connection) : busy ? 'Wird eingerichtet.' : null;
  const goBlocked =
    keysBlocked ?? (pin.length < PIN_MIN ? `Die PIN hat mindestens ${PIN_MIN} Ziffern.` : null);
  const say = useCallback((text: string) => {
    setSaid((last) => ({ text, key: (last?.key ?? 0) + 1 }));
  }, []);

  const pressKey = (key: string | 'del') => {
    if (keysBlocked !== null) {
      say(keysBlocked);
      return;
    }
    setMismatch(false);
    setFailure(null);
    const next = key === 'del' ? pin.slice(0, -1) : pin.length < PIN_MAX ? pin + key : pin;
    setPin(next);
    say(`${next.length} ${next.length === 1 ? 'Ziffer' : 'Ziffern'} eingegeben`);
  };

  const back = () => {
    if (step !== 2 || busy) return;
    setStep(1);
    setFirst('');
    setPin('');
    setFailure(null);
  };

  const submit = async () => {
    if (redeemingRef.current) return;
    if (goBlocked !== null) {
      say(goBlocked);
      return;
    }
    if (step === 1) {
      setFirst(pin);
      setPin('');
      setStep(2);
      setMismatch(false);
      setFailure(null);
      return;
    }
    if (pin !== first) {
      setStep(1);
      setFirst('');
      setPin('');
      setMismatch(true);
      setFailure(null);
      return;
    }
    if (!canStoreDeviceCode()) {
      onStorageUnavailable();
      return;
    }
    redeemingRef.current = true;
    setBusy(true);
    setFailure(null);
    let result: RedeemResult;
    try {
      result = await api.redeem(token, pin);
    } catch {
      // Die API wirft vertragsgemäß nicht; tut sie es doch, ein Fehler mit neuem Versuch.
      result = { status: 'error' };
    }
    redeemingRef.current = false;
    setBusy(false);
    if (result.status === 'ok') onRedeemed(result.deviceToken);
    else if (result.status === 'invalid') onRejected();
    else setFailure(result.status);
  };

  const submitRef = useRef(submit);
  const pressKeyRef = useRef(pressKey);
  const backRef = useRef(back);
  useEffect(() => {
    submitRef.current = submit;
    pressKeyRef.current = pressKey;
    backRef.current = back;
  });
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^[0-9]$/.test(event.key)) pressKeyRef.current(event.key);
      else if (event.key === 'Backspace') pressKeyRef.current('del');
      else if (event.key === 'Escape') backRef.current();
      else if (event.key === 'Enter') {
        // Enter auf einem Knopf löst dessen eigene Handlung aus.
        if (document.activeElement instanceof HTMLButtonElement) return;
        event.preventDefault();
        void submitRef.current();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  const notice = mismatch ? MISMATCH_TEXT : failure === null ? null : FAILURE_TEXT[failure];
  const digitDisabled = keysBlocked === null ? undefined : true;

  return (
    <>
      {offline ? (
        <div className="notes">
          <div className="note note--error">
            <NoteIcon />
            <div>
              <b>{connection === 'degraded' ? 'Server gestört.' : 'Keine Verbindung.'}</b>
              <span>
                {connection === 'degraded'
                  ? 'Einrichten geht erst wieder, wenn der Server antwortet.'
                  : 'Einrichten geht erst wieder mit Internet.'}
              </span>
            </div>
          </div>
        </div>
      ) : null}
      <section className="panel" aria-labelledby="activation-pin">
        <div className="pin__head">
          <div>
            <h2 id="activation-pin" ref={headingRef} tabIndex={-1}>
              {step === 1 ? 'Wähle deine PIN' : 'PIN noch einmal'}
            </h2>
            <p className="panel__hint">{`Schritt ${step} von 2`}</p>
          </div>
          {step === 2 && !busy ? (
            <button type="button" className="btn pin__back" onClick={back}>
              Zurück
            </button>
          ) : null}
        </div>
        <div className="dots" aria-hidden="true">
          {Array.from({ length: Math.max(PIN_MIN, pin.length) }, (_, index) => (
            <span key={index} className={`dot${index < pin.length ? ' dot--on' : ''}`} />
          ))}
        </div>
        {/* Dauerhafte Live-Regionen: frisch eingefügte liest ein Vorleser nicht zuverlässig vor. */}
        <div className="visually-hidden" aria-live="polite">
          {said === null ? '' : <span key={said.key}>{said.text}</span>}
        </div>
        <div className="visually-hidden" role="alert">
          {notice === null ? '' : `${notice.title} ${notice.detail}`}
        </div>
        {notice === null ? null : (
          <div className="note note--error" aria-hidden="true">
            <CancelledIcon />
            <div>
              <b>{notice.title}</b>
              <span>{notice.detail}</span>
            </div>
          </div>
        )}
        <div className="keys" role="group" aria-label="Ziffernfeld">
          {['1', '2', '3', '4', '5', '6', '7', '8', '9'].map((digit) => (
            <button
              key={digit}
              type="button"
              className="btn"
              aria-disabled={digitDisabled}
              onClick={() => pressKey(digit)}
            >
              {digit}
            </button>
          ))}
          <button
            type="button"
            className="btn key--word"
            aria-disabled={digitDisabled}
            onClick={() => pressKey('del')}
          >
            Löschen
          </button>
          <button
            type="button"
            className="btn"
            aria-disabled={digitDisabled}
            onClick={() => pressKey('0')}
          >
            0
          </button>
          <button
            type="button"
            className="btn btn--primary key--word"
            aria-disabled={goBlocked !== null}
            aria-busy={busy}
            aria-describedby="activation-pin-rule"
            onClick={() => void submit()}
          >
            {step === 1 ? 'Weiter' : 'Einrichten'}
          </button>
        </div>
        <p
          className="panel__hint activation__rule"
          id="activation-pin-rule"
          {...(busy ? { role: 'status' } : {})}
        >
          {busy ? 'Wird eingerichtet.' : `${PIN_MIN} bis ${PIN_MAX} Ziffern`}
        </p>
      </section>
    </>
  );
}

export function ActivationScreen({
  token,
  connection,
  api,
  deviceIsSetUp,
  onRedeemed,
  onStorageUnavailable,
  onShowChoice,
}: ActivationScreenProps) {
  const [rejected, setRejected] = useState(false);
  useWorkHold(token !== null && !rejected);

  useEffect(() => {
    document.title = 'Restaurant einrichten · flovu';
    return () => {
      document.title = 'flovu';
    };
  }, []);

  if (token === null) {
    return (
      <main className="activation">
        <header className="activation__head">
          <Brand area={null} />
        </header>
        <DeadEnd
          icon={<DocumentIcon />}
          title="Du brauchst einen Link."
          text="flovu richtet dein Restaurant ein und schickt dir einen einmaligen Link."
          deviceIsSetUp={deviceIsSetUp}
          onShowChoice={onShowChoice}
        />
      </main>
    );
  }
  if (rejected) {
    return (
      <main className="activation">
        <header className="activation__head">
          <Brand area={null} />
        </header>
        <DeadEnd
          icon={<CancelledIcon />}
          title="Dieser Link geht nicht."
          text="Bitte flovu um einen neuen Link."
          deviceIsSetUp={deviceIsSetUp}
          onShowChoice={onShowChoice}
        />
      </main>
    );
  }
  return (
    <main className="activation">
      <header className="activation__head">
        <Brand area={null} />
        <h1>Dein Restaurant einrichten</h1>
      </header>
      <PinForm
        token={token}
        connection={connection}
        api={api}
        onRedeemed={onRedeemed}
        onStorageUnavailable={onStorageUnavailable}
        onRejected={() => setRejected(true)}
      />
    </main>
  );
}
