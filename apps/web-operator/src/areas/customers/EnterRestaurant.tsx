import type { OperatorCustomerAccessResponse } from '@fluvo/schemas/operator-customers';
import { useEffect, useRef, useState, type FormEvent, type RefObject } from 'react';
import { CodeField, codeFrom, codeProblem } from '../../fields';
import { ClockIcon, ErrorIcon } from '../../icons';
import { InputForm } from '../../InputForm';
import { usePageHooks } from '../../page-hooks';
import { requestEntry, type EntryResult } from './api';

// Der Weg in den Betrieb des Kunden (ADR 0075 Punkt 1 und 6): Knopf, erneute Code-Abfrage, dann schickt der Browser das
// Einmal-Ticket als Formular an den Restaurant-Namen. Das Ticket steht nur in diesem Formular, nie in Adresse,
// Zustand, Browser-Speicher, Konsole oder Ansage. Der Code wird nach jeder Antwort geleert: Er gilt nur einmal, und bei
// einer Störung ist offen, ob der Server ihn schon verbraucht hat.

const FAILURES = {
  'wrong-code': {
    title: 'Code stimmt nicht.',
    // Die erneute Abfrage zählt mit der Anmeldung zusammen (ADR 0075 Nachtrag 2026-12-16 Punkt 3); wer sich vertippt,
    // soll vor dem fünften Versuch wissen, was dann passiert.
    text: 'Jeder Code gilt nur einmal. Nimm den nächsten. Fünf falsche Codes in Folge sperren das Konto.',
  },
  unavailable: {
    title: 'Server nicht erreichbar.',
    text: 'Bitte später mit einem neuen Code versuchen.',
  },
} as const;

type Failure = keyof typeof FAILURES;

// Was nach dem Formular an seiner Stelle steht. Ob der Browser die Restaurant-App wirklich lädt, erfährt die Seite
// nicht; deshalb nennt schon die erste Meldung den Ausweg.
const NOTICES = {
  opening: {
    title: 'Die Restaurant-App wird geöffnet.',
    text: 'Kommt sie nicht, lade diese Seite neu.',
  },
  'not-opened': {
    title: 'Der Betrieb lässt sich gerade nicht öffnen.',
    text: 'Lade diese Seite neu.',
  },
} as const;

type Notice = keyof typeof NOTICES;

const TITLE_ID = 'op-enter-title';
const FORM_TITLE_ID = 'op-enter-form-title';
const FAILURE_ID = 'op-enter-error';

const UNAVAILABLE: () => EntryResult = () => ({ kind: 'unavailable' });

// Das Formular lebt nur für diesen Aufruf; React kennt es nicht.
function sendTicket(entry: OperatorCustomerAccessResponse): void {
  const form = document.createElement('form');
  form.method = 'post';
  form.action = entry.redeem_url;
  form.hidden = true;
  const field = document.createElement('input');
  field.type = 'hidden';
  field.name = 'ticket';
  field.value = entry.ticket;
  form.append(field);
  document.body.append(form);
  try {
    form.submit();
  } finally {
    form.remove();
  }
}

export function EnterRestaurant({ tenantId }: { readonly tenantId: string }) {
  const [open, setOpen] = useState(false);
  const [notice, setNotice] = useState<Notice | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const noticeRef = useRef<HTMLDivElement>(null);
  const wasOpen = useRef(false);

  const close = (next: Notice | null): void => {
    setNotice(next);
    setOpen(false);
  };

  // Sperrt die Content-Security-Policy der Seite das Formular, verwirft es der Browser still und meldet nur dieses
  // Ereignis. Das trifft eine Seite, die noch aus der Zeit vor dem Einschalten des Zugriffs stammt.
  useEffect(() => {
    const onViolation = (event: SecurityPolicyViolationEvent): void => {
      if (event.effectiveDirective === 'form-action') setNotice('not-opened');
    };
    document.addEventListener('securitypolicyviolation', onViolation);
    return () => document.removeEventListener('securitypolicyviolation', onViolation);
  }, []);

  // Der fokussierte Knopf des Formulars verschwindet mit ihm. Der Fokus geht auf die Meldung, die ihn ablöst, und der
  // Vorleser liest sie damit vor; ohne Meldung geht er zurück auf den Knopf.
  useEffect(() => {
    if (!open && notice !== null) noticeRef.current?.focus();
    else if (!open && wasOpen.current) buttonRef.current?.focus();
    wasOpen.current = open;
  }, [open, notice]);

  return (
    <section className="op-block" aria-labelledby={TITLE_ID}>
      <h2 id={TITLE_ID}>Betrieb</h2>
      {open ? (
        <CodeForm
          tenantId={tenantId}
          onCancel={() => close(null)}
          onUnavailable={() => close('not-opened')}
          onTicket={(entry) => {
            sendTicket(entry);
            close('opening');
          }}
        />
      ) : (
        <>
          {notice === null ? null : <NoticeNote key={notice} notice={notice} noteRef={noticeRef} />}
          {/* Bleibt auch nach dem Abschicken stehen, damit es weitergeht, wenn die Restaurant-App nicht kommt. */}
          <button
            ref={buttonRef}
            type="button"
            className="btn op-enter"
            onClick={() => {
              setNotice(null);
              setOpen(true);
            }}
          >
            In den Betrieb gehen
          </button>
        </>
      )}
    </section>
  );
}

function NoticeNote({
  notice,
  noteRef,
}: {
  readonly notice: Notice;
  readonly noteRef: RefObject<HTMLDivElement | null>;
}) {
  const { title, text } = NOTICES[notice];
  const failed = notice === 'not-opened';
  return (
    <div
      ref={noteRef}
      className={`note ${failed ? 'note--error' : 'note--info'} op-error`}
      tabIndex={-1}
    >
      {failed ? <ErrorIcon /> : <ClockIcon />}
      <div>
        <b>{title}</b>
        <span>{text}</span>
      </div>
    </div>
  );
}

function CodeForm({
  tenantId,
  onCancel,
  onUnavailable,
  onTicket,
}: {
  readonly tenantId: string;
  readonly onCancel: () => void;
  // Diesen Weg gibt es nicht mehr: Der Zugriff ist inzwischen aus, oder das Restaurant wurde gelöscht.
  readonly onUnavailable: () => void;
  readonly onTicket: (entry: OperatorCustomerAccessResponse) => void;
}) {
  const { leave, shout, sessionLost } = usePageHooks();
  const [value, setValue] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const [failure, setFailure] = useState<Failure | null>(null);
  const [busy, setBusy] = useState(false);
  // Zählt hoch, damit dieselbe Bitte zweimal wirkt; der erste Wert holt den Fokus beim Öffnen ins Feld.
  const [focusRequest, setFocusRequest] = useState(1);
  // Die laufende Anfrage. Schließt das Formular oder die Seite, wird sie abgebrochen, und ihr Ticket geht nirgends hin.
  const running = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      running.current?.abort();
      running.current = null;
    },
    [],
  );

  // Einmal abgeschickt, ist der Code verbraucht und nichts mehr zu verlieren. Das Ticket verlässt danach die Seite; der
  // Browser soll dabei nicht nach dem Code fragen.
  const changed = value !== '' && !busy;

  const submit = async (event: FormEvent<HTMLFormElement>): Promise<void> => {
    event.preventDefault();
    if (running.current !== null) return;
    const code = codeFrom(value);
    const found = codeProblem(code);
    setProblem(found);
    setFailure(null);
    if (found !== null) {
      setFocusRequest((n) => n + 1);
      shout(found);
      return;
    }

    const controller = new AbortController();
    running.current = controller;
    setBusy(true);
    const result = await requestEntry(tenantId, code, controller.signal).catch(UNAVAILABLE);
    if (controller.signal.aborted) return;
    running.current = null;
    if (result.kind === 'ok') {
      onTicket(result.entry);
      return;
    }
    if (result.kind === 'signed-out') {
      sessionLost();
      return;
    }
    // Ein weiterer Code hülfe nicht.
    if (result.kind === 'not-found') {
      onUnavailable();
      return;
    }
    setBusy(false);
    setValue('');
    setFailure(result.kind);
    setFocusRequest((n) => n + 1);
    const { title, text } = FAILURES[result.kind];
    shout(`${title} ${text}`);
  };

  return (
    <InputForm
      className="form op-enter-form"
      changed={changed}
      aria-labelledby={FORM_TITLE_ID}
      onSubmit={(event) => void submit(event)}
    >
      <h3 className="form__title" id={FORM_TITLE_ID}>
        Code bestätigen
      </h3>
      {failure === null ? null : <FailureNote failure={failure} />}
      <CodeField
        id="op-enter-code"
        value={value}
        busy={busy}
        error={problem}
        invalid={failure === 'wrong-code' && value === ''}
        failureId={failure === null ? null : FAILURE_ID}
        focusRequest={focusRequest}
        onChange={(next) => {
          setValue(next);
          setProblem(null);
        }}
      />
      <div className="op-enter-form__acts">
        <button
          type="submit"
          className="btn btn--primary btn--big op-submit"
          aria-disabled={busy ? true : undefined}
          aria-busy={busy ? true : undefined}
        >
          {busy ? 'Wird geprüft …' : 'Betrieb öffnen'}
        </button>
        <button type="button" className="btn op-submit" onClick={() => leave(changed, onCancel)}>
          Abbrechen
        </button>
      </div>
      {/* Steht ab dem Öffnen da, sonst sagt der Vorleser die erste Meldung nicht an. */}
      <p className="visually-hidden" role="status">
        {busy ? 'Wird geprüft.' : ''}
      </p>
    </InputForm>
  );
}

// Keine Live-Rolle: Angesagt wird der Text über die dauerhafte Region der App.
function FailureNote({ failure }: { readonly failure: Failure }) {
  const { title, text } = FAILURES[failure];
  return (
    <div className="note note--error op-error" id={FAILURE_ID}>
      <ErrorIcon />
      <div>
        <b>{title}</b>
        <span>{text}</span>
      </div>
    </div>
  );
}
