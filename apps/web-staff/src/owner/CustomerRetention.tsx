import { useId, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import { RetentionMonthsSchema, type RetentionSettings } from '@fluvo/schemas';
import type { SaveRetentionOutcome } from '../api/owner-retention';
import { AlertIcon, InfoIcon } from '../icons';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { CALLBACKS_KEPT_TEXT } from './customer-data-text';
import { PageButton } from './CustomerDataPanels';
import { SheetButton, SheetFrame, type StaffSheetCommon } from './StaffSheets';
import type { RetentionState } from './use-retention';
import { useUnsavedGuard } from './use-unsaved-guard';

// Abschnitt „Löschfristen“ der Seite „Kundendaten“ (Prototyp inhaber-kundendaten; ADR 0066, „Löschfrist im
// Inhaber-Bereich“): zwei Fristen, einstellbar sind nur die Monate. Ab wann gezählt wird, steht fest im Code. Wird eine
// Frist kürzer, fragt das Blatt erst nach und nennt die Folge; länger oder gleich speichert sofort.

export type RetentionWhich = 'customer' | 'order';

const FIELD: Readonly<Record<RetentionWhich, keyof RetentionSettings>> = {
  customer: 'customer_entry_months',
  order: 'order_customer_data_months',
};
const SINCE: Readonly<Record<RetentionWhich, string>> = {
  customer: 'nach der letzten Bestellung',
  order: 'nach der Bestellung',
};
const NAME: Readonly<Record<RetentionWhich, string>> = {
  customer: 'Kundeneintrag',
  order: 'Kundendaten in Bestellungen',
};
export const RETENTION_KEY: Readonly<Record<RetentionWhich, string>> = {
  customer: 'frist-customer',
  order: 'frist-order',
};
const MONTHS_KEY = 'f-months';
const MONTHS_ERROR = 'Bitte eine Zahl von 1 bis 24 eingeben.';

export function savedText(which: RetentionWhich, settings: RetentionSettings): string {
  return `Gespeichert: ${NAME[which]} ${settings[FIELD[which]]} Monate ${SINCE[which]}.`;
}

export function RetentionPanel({
  headingId,
  state,
  why,
  onChange,
  onRetry,
  onBlocked,
}: {
  readonly headingId: string;
  readonly state: RetentionState;
  readonly why: string | null;
  readonly onChange: (which: RetentionWhich) => void;
  readonly onRetry: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const row = (which: RetentionWhich, settings: RetentionSettings) => (
    <li className="setrow">
      <div className="setrow__main">
        <b>{NAME[which]}</b>
        <span>
          {settings[FIELD[which]]} Monate {SINCE[which]}
        </span>
      </div>
      <div className="setrow__acts">
        <PageButton
          label="Ändern"
          srLabel={`Frist ${NAME[which]}`}
          why={why}
          focus={RETENTION_KEY[which]}
          popup
          onBlocked={onBlocked}
          onPress={() => onChange(which)}
        />
      </div>
    </li>
  );
  return (
    <section className="panel" aria-labelledby={headingId}>
      <div className="panel__head">
        <h2 id={headingId}>Löschfristen</h2>
      </div>
      <div className="note note--info">
        <InfoIcon />
        <div>
          <span>Gelöscht wird einmal am Tag von selbst.</span>
        </div>
      </div>
      {/* Ab dem ersten Zeichnen da, damit ein späterer Ladefehler sicher angesagt wird. */}
      <p className="panel__hint" role="status">
        {state.kind === 'loading' ? 'Einen Moment…' : ''}
        {state.kind === 'failed' ? 'Die Löschfristen laden gerade nicht.' : ''}
      </p>
      {state.kind === 'failed' ? (
        <div>
          <PageButton label="Erneut laden" why={null} onBlocked={onBlocked} onPress={onRetry} />
        </div>
      ) : null}
      {state.kind === 'ready' ? (
        <ul className="setrows">
          {row('customer', state.settings)}
          {row('order', state.settings)}
        </ul>
      ) : null}
      <p className="panel__hint">Rückrufe der Telefon-KI löscht flovu {CALLBACKS_KEPT_TEXT}.</p>
      <p className="panel__hint">Belege sind davon nicht betroffen, sie bleiben 10 Jahre.</p>
    </section>
  );
}

function failureText(outcome: Exclude<SaveRetentionOutcome, { status: 'ok' }>): string {
  switch (outcome.status) {
    case 'invalid':
      return 'So lässt sich das nicht speichern.';
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal.`;
    case 'session_expired':
    case 'unclear':
      return 'Keine sichere Antwort vom Server. Die Fristen sind neu geladen; bitte dort nachsehen.';
  }
}

function monthsOf(text: string): number | null {
  const trimmed = text.trim();
  if (!/^\d{1,2}$/.test(trimmed)) return null;
  const parsed = RetentionMonthsSchema.safeParse(Number(trimmed));
  return parsed.success ? parsed.data : null;
}

// Erst die Zahl, dann — nur wenn die Frist kürzer wird — die Rückfrage. „Zurück“ auf der Rückfrage führt zur Zahl.
export function RetentionSheet({
  which,
  settings,
  common,
  onSave,
}: {
  readonly which: RetentionWhich;
  readonly settings: RetentionSettings;
  readonly common: StaffSheetCommon;
  readonly onSave: (next: RetentionSettings) => Promise<SaveRetentionOutcome | null>;
}) {
  const current = settings[FIELD[which]];
  const [text, setText] = useState(String(current));
  const [fieldError, setFieldError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [step, setStep] = useState<'edit' | 'confirm'>('edit');
  const months = monthsOf(text);

  const send = async (value: number) => {
    setError(null);
    const outcome = await onSave({ ...settings, [FIELD[which]]: value });
    if (outcome === null || outcome.status === 'ok' || outcome.status === 'session_expired') return;
    setError(failureText(outcome));
  };

  const submit = () => {
    if (common.why !== null) {
      common.onBlocked(common.why);
      return;
    }
    if (months === null) {
      setFieldError(MONTHS_ERROR);
      return;
    }
    if (months < current) {
      setError(null);
      setStep('confirm');
      return;
    }
    void send(months);
  };

  if (step === 'confirm' && months !== null) {
    return (
      <ShortenStep
        which={which}
        from={current}
        to={months}
        common={{
          ...common,
          // „Zurück“ führt zur Zahl, nie mitten aus einer laufenden Änderung.
          onClose: () => {
            if (common.busy && common.why !== null) {
              common.onBlocked(common.why);
              return;
            }
            setError(null);
            setStep('edit');
          },
        }}
        error={error}
        onConfirm={() => void send(months)}
      />
    );
  }
  return (
    <EditStep
      which={which}
      text={text}
      dirty={text !== String(current)}
      fieldError={fieldError}
      error={error}
      common={common}
      onText={(value) => {
        setText(value);
        setFieldError(null);
      }}
      onSubmit={submit}
    />
  );
}

function EditStep({
  which,
  text,
  dirty,
  fieldError,
  error,
  common,
  onText,
  onSubmit,
}: {
  readonly which: RetentionWhich;
  readonly text: string;
  readonly dirty: boolean;
  readonly fieldError: string | null;
  readonly error: string | null;
  readonly common: StaffSheetCommon;
  readonly onText: (value: string) => void;
  readonly onSubmit: () => void;
}) {
  const guard = useSheetTapGuard();
  const unsaved = useUnsavedGuard({ dirty, saving: common.busy, onClose: common.onClose });
  const id = useId();
  const onKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    onSubmit();
  };
  return (
    <SheetFrame
      title={
        which === 'customer'
          ? 'Frist für den Kundeneintrag'
          : 'Frist für Kundendaten in Bestellungen'
      }
      initialFocus={MONTHS_KEY}
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
      actions={
        <SheetButton
          label="Speichern"
          primary
          why={common.why}
          focusKey="retention-save"
          guard={guard}
          onBlocked={common.onBlocked}
          onPress={onSubmit}
        />
      }
    >
      <div className="field">
        <label className="field__label" htmlFor={id}>
          Monate
        </label>
        <input
          className="field__input"
          id={id}
          data-focus-key={MONTHS_KEY}
          type="text"
          inputMode="numeric"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={2}
          value={text}
          aria-invalid={fieldError === null ? undefined : true}
          aria-describedby={`${id}-hint${fieldError === null ? '' : ` ${id}-err`}`}
          onChange={(event) => onText(event.target.value)}
          onKeyDown={onKey}
        />
        <p className="field__hint" id={`${id}-hint`}>
          1 bis 24. Länger geht nicht.
        </p>
        {fieldError === null ? null : (
          <p className="field__error" id={`${id}-err`} role="alert">
            {fieldError}
          </p>
        )}
      </div>
      <p className="panel__hint">
        {which === 'customer'
          ? 'Gezählt ab der letzten Bestellung.'
          : 'Gezählt ab dem Tag der Bestellung.'}
      </p>
      <p className="panel__hint">
        {which === 'customer'
          ? 'Wird die Frist kürzer, löscht der nächste Lauf alles, was dann älter ist.'
          : 'Wird die Frist kürzer, löscht der nächste Lauf alles, was dann älter ist, außer bei noch offenen Bestellungen.'}
      </p>
    </SheetFrame>
  );
}

function ShortenStep({
  which,
  from,
  to,
  common,
  error,
  onConfirm,
}: {
  readonly which: RetentionWhich;
  readonly from: number;
  readonly to: number;
  readonly common: StaffSheetCommon;
  readonly error: string | null;
  readonly onConfirm: () => void;
}) {
  const guard = useSheetTapGuard();
  const unsaved = useUnsavedGuard({ dirty: false, onClose: common.onClose });
  const listId = useId();
  return (
    <SheetFrame
      title="Frist verkürzen?"
      initialFocus="sheet-close"
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
      describedBy={listId}
      actions={
        <SheetButton
          label="Frist verkürzen"
          primary
          why={common.why}
          focusKey="retention-confirm"
          guard={guard}
          onBlocked={common.onBlocked}
          onPress={onConfirm}
        />
      }
    >
      {/* Folgen und Warnung zusammen beschreiben den Dialog: Beides wird beim Öffnen vorgelesen. */}
      <div id={listId} className="sheet__group">
        <ul className="consequences">
          <li>
            {NAME[which]}: von {from} auf {to} Monate {SINCE[which]}.
          </li>
          <li>Der nächste tägliche Lauf löscht alles, was dann älter ist als die neue Frist.</li>
          {which === 'order' ? (
            <>
              <li>Offene Bestellungen behalten ihre Kundendaten, bis sie abgeschlossen sind.</li>
              <li>Die Belege bleiben, sie tragen danach keine Kundendaten mehr.</li>
            </>
          ) : null}
        </ul>
        <div className="note note--warning">
          <AlertIcon />
          <div>
            <b>Lässt sich nicht rückgängig machen.</b>
          </div>
        </div>
      </div>
    </SheetFrame>
  );
}
