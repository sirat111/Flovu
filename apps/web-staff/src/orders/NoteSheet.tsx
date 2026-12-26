import { useEffect, useId, useRef, useState } from 'react';
import { MAX_NOTE_LENGTH, type ChangeOrderNoteBody } from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { useInputHold } from '../pwa/work-holds';
import { SheetHead } from '../SheetHead';
import { BlockedSaidRegion } from './BlockedSaidRegion';
import {
  COMMAND_FAILURE_TEXT,
  type BlockedSaid,
  type CommandFailure,
  type NoteSaveOutcome,
  type NoteSheetDetail,
  type OrderTarget,
} from './end-actions';
import { INVISIBLE_CHAR_TEXT, ORDER_TYPE_LABEL, formatCents } from './format';

// Notiz einer offenen Bestellung ändern (FA-11 3d, Muster `AddressSheet`): keine Fassung und kein Betrag, ein
// gesetzter Gesamtpreis bleibt. Ein leeres Feld räumt die Notiz. Während des Speicherns ist das Feld nur
// lesbar: Eine Korrektur in dieser Zeit ginge bei Erfolg still verloren.
//
// Der Text lebt nur hier: nie in der Adresszeile, im Verlauf, im Browser-Speicher oder in einer Ansage
// (Regel 8). Der Schlüssel gilt für genau einen Eingabestand: Eine Wiederholung nach unklarem Ausgang schickt
// ihn noch einmal, ein geänderter Text bekommt einen neuen, sonst antwortete der Server mit
// `replay_mismatch`. Nach einer sicheren Ablehnung ist er ebenfalls verbraucht.

const NOT_SAVED_TEXT =
  'Nicht gespeichert: Die Notiz wurde inzwischen geändert. Zurück und die Bestellung neu öffnen, dann siehst du den Stand.';

export interface NoteSheetProps {
  readonly target: OrderTarget;
  readonly detail: NoteSheetDetail;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  readonly blockedReason: string | null;
  readonly blockedSaid: BlockedSaid | null;
  readonly onBlockedTap: () => void;
  readonly onBack: () => void;
  readonly onSave: (body: ChangeOrderNoteBody) => Promise<NoteSaveOutcome>;
}

export function NoteSheet({
  target,
  detail,
  busy,
  failure,
  blockedReason,
  blockedSaid,
  onBlockedTap,
  onBack,
  onSave,
}: NoteSheetProps) {
  const titleId = useId();
  const fieldId = useId();
  const hintId = useId();
  const errorId = useId();
  const whyId = useId();
  // Verglichen wird mit dem Stand beim Öffnen: Lädt die Bestellung neu, hat hier trotzdem niemand getippt.
  const [atOpen] = useState(detail.customer?.note ?? '');
  const [text, setText] = useState(atOpen);
  useInputHold(text !== atOpen);
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  // Die ID macht eine gleiche Meldung erneut hörbar.
  const [said, setSaid] = useState<{ readonly text: string; readonly id: number } | null>(null);
  const fieldRef = useRef<HTMLTextAreaElement>(null);
  const keyRef = useRef<{ readonly input: string; readonly key: string } | null>(null);
  // Gilt sofort, noch im selben Tipp; `busy` kommt erst mit dem nächsten Zeichnen.
  const sendingRef = useRef(false);

  useEffect(() => {
    fieldRef.current?.focus();
  }, []);

  const onBackRef = useRef(onBack);
  useEffect(() => {
    onBackRef.current = onBack;
  }, [onBack]);
  useEffect(() => {
    const onKeyDown = (event: globalThis.KeyboardEvent) => {
      if (event.key === 'Escape') onBackRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const keyFor = (input: string): string => {
    const previous = keyRef.current;
    if (previous?.input === input) return previous.key;
    const key = crypto.randomUUID();
    keyRef.current = { input, key };
    return key;
  };

  const save = async () => {
    if (busy || sendingRef.current) return;
    if (blockedReason !== null) {
      onBlockedTap();
      return;
    }
    const next = text.trim();
    setFieldError(null);
    setMismatch(false);
    setSaid((last) => ({ text: 'Notiz wird gespeichert …', id: (last?.id ?? 0) + 1 }));
    sendingRef.current = true;
    const outcome = await onSave({
      idempotency_key: keyFor(next),
      note: next === '' ? null : next,
    });
    sendingRef.current = false;
    switch (outcome.kind) {
      case 'done':
        return;
      case 'failed':
        if (outcome.failure !== 'network' && outcome.failure !== 'timeout') keyRef.current = null;
        return;
      case 'mismatch':
        keyRef.current = null;
        setMismatch(true);
        setSaid((last) => ({ text: NOT_SAVED_TEXT, id: (last?.id ?? 0) + 1 }));
        return;
      case 'fields':
        keyRef.current = null;
        setFieldError(INVISIBLE_CHAR_TEXT);
        fieldRef.current?.focus();
        setSaid((last) => ({ text: INVISIBLE_CHAR_TEXT, id: (last?.id ?? 0) + 1 }));
        return;
    }
  };

  const name = detail.customer?.contact_name ?? null;
  const describedBy = fieldError === null ? hintId : `${hintId} ${errorId}`;

  return (
    <>
      {/* Tipp neben das Blatt führt zurück zum Detailblatt; Tastatur hat Escape und „Zurück“. */}
      <div className="scrim" aria-hidden="true" onClick={() => onBackRef.current()} />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss */}
      <aside
        className="sheet sheet--line"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
      >
        <SheetHead titleId={titleId} title="Notiz ändern" onBack={onBack} />
        <p className="cancel__what">
          <b>
            Bestellung {target.orderNumber} · {ORDER_TYPE_LABEL[target.orderType]}
          </b>
          {name !== null ? ` · ${name}` : null}
          {` · ${formatCents(detail.total_cents)}`}
        </p>
        <div className="cancel">
          <div className="field">
            <label className="field__label" htmlFor={fieldId}>
              Notiz <span className="field__opt">(freiwillig)</span>
            </label>
            <textarea
              ref={fieldRef}
              id={fieldId}
              className="field__input field__input--area"
              rows={3}
              autoComplete="off"
              spellCheck={false}
              maxLength={MAX_NOTE_LENGTH}
              readOnly={busy}
              aria-invalid={fieldError === null ? undefined : true}
              aria-describedby={describedBy}
              value={text}
              onChange={(event) => {
                setText(event.target.value);
                setFieldError(null);
                setMismatch(false);
              }}
            />
            <p className="field__hint" id={hintId}>
              Leer lassen entfernt die Notiz. Die Summe ändert sich nicht.
            </p>
            {fieldError === null ? null : (
              <p className="field__error" id={errorId}>
                {fieldError}
              </p>
            )}
          </div>
        </div>
        <div className="sheet__actions">
          {mismatch ? (
            <p className="blocked" role="alert">
              {NOT_SAVED_TEXT}
            </p>
          ) : null}
          {failure !== null ? (
            <p className="blocked" role="alert">
              {COMMAND_FAILURE_TEXT[failure]}
            </p>
          ) : null}
          {blockedReason !== null ? (
            <p className="blocked" id={whyId}>
              {blockedReason}
            </p>
          ) : null}
          <button
            type="button"
            className="btn btn--primary btn--big"
            aria-busy={busy}
            aria-disabled={blockedReason !== null ? true : undefined}
            aria-describedby={blockedReason !== null ? whyId : undefined}
            onClick={() => void save()}
          >
            {busy ? 'Wird gespeichert …' : 'Notiz speichern'}
          </button>
        </div>
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
        <BlockedSaidRegion said={blockedSaid} />
      </aside>
    </>
  );
}
