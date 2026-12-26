import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
  type ReactNode,
} from 'react';
import type { DeviceKind } from '@fluvo/schemas';
import type {
  CreatePersonOutcome,
  DeviceCommandOutcome,
  PersonCommandOutcome,
  RegisterDeviceOutcome,
  Rejection,
  SetPinOutcome,
} from '../api/owner-staff';
import { keepFocusInside } from '../focus-trap';
import { TickIcon } from '../icons';
import { useSheetTapGuard, type SheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { BlockedLine, SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';
import { useUnsavedGuard, type UnsavedGuard } from './use-unsaved-guard';

// Blätter der Seite „Mitarbeiter und Geräte“ (Prototyp inhaber-mitarbeiter). Jedes Blatt hält nur seine Eingaben;
// ob etwas gilt, sagt der Server, und die Seite schließt das Blatt nach einem Erfolg. Eine PIN lebt nur im
// Arbeitsspeicher dieses Blatts, wird nie angezeigt und ist beim Senden schon aus dem Zustand genommen. Der
// Geräte-Code steht nur im offenen Blatt und ist mit ihm weg.

const PIN_MIN = 4;
const PIN_MAX = 6;
const NAME_MAX = 100;
const DIGITS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'] as const;
const CLOSE_KEY = 'sheet-close';
const CODE_GONE =
  'Das Gerät wurde angelegt, der Code ist nicht mehr abrufbar. Bitte das Gerät sperren und neu einrichten.';

const DEFAULT_KIND: DeviceKind = 'annahme_tablet';
const KIND_CHOICES: readonly (readonly [DeviceKind, string])[] = [
  ['annahme_tablet', 'Annahme-Tablet'],
  ['owner_phone', 'Inhaber-Handy'],
];

export interface StaffSheetCommon {
  // Grund, warum Absenden gerade nicht geht (keine Verbindung, es läuft schon etwas).
  readonly why: string | null;
  readonly busy: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onBlocked: (why: string) => void;
  readonly onClose: () => void;
}

// Meldung einer Ablehnung, die zu keinem Feld gehört. Nie ein Wert aus der Eingabe.
function failureText(outcome: Rejection, unclear: string): string {
  switch (outcome.status) {
    case 'forbidden':
      return 'Das darf nur der Inhaber.';
    case 'last_owner':
      return 'Den Inhaber kann man nicht deaktivieren.';
    case 'invalid':
      return 'So lässt sich das nicht speichern.';
    case 'not_found':
      return 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
    case 'own_device':
      return 'Auf diesem Gerät bist du gerade angemeldet. Es lässt sich hier nicht sperren.';
    case 'code_already_issued':
      return CODE_GONE;
    case 'rate_limited':
      return `Gerade zu viele Änderungen. In ${outcome.retryAfterSeconds} Sekunden noch einmal.`;
    default:
      return unclear;
  }
}

// Ein Schlüssel je Blatt: Eine Wiederholung nach unklarem Ausgang legt nichts doppelt an.
function newKey(): string {
  return crypto.randomUUID();
}

export function SheetButton({
  label,
  why,
  primary = false,
  pressed,
  focusKey,
  guard,
  onBlocked,
  onPress,
}: {
  readonly label: string;
  readonly why: string | null;
  readonly primary?: boolean;
  readonly pressed?: boolean;
  readonly focusKey: string;
  readonly guard: SheetTapGuard;
  readonly onBlocked: (why: string) => void;
  readonly onPress: () => void;
}) {
  return (
    <button
      type="button"
      className={primary ? 'btn btn--primary btn--big' : 'btn'}
      data-focus-key={focusKey}
      aria-pressed={pressed}
      aria-disabled={why === null ? undefined : true}
      onClick={(event) => {
        if (!guard.counts(event)) return;
        if (why !== null) {
          onBlocked(why);
          return;
        }
        onPress();
      }}
    >
      {pressed === true ? <TickIcon /> : null}
      {label}
      {why === null ? null : <span className="visually-hidden">. Gesperrt. {why}</span>}
    </button>
  );
}

export function SheetFrame({
  title,
  sub,
  line = false,
  initialFocus,
  common,
  guard,
  unsaved,
  children,
  actions,
  error,
  describedBy,
}: {
  readonly title: string;
  readonly sub?: string;
  readonly line?: boolean;
  readonly initialFocus: string;
  readonly common: StaffSheetCommon;
  readonly guard: SheetTapGuard;
  // Schließen, Escape und Zurück-Taste, mit Rückfrage bei geänderter Eingabe.
  readonly unsaved: UnsavedGuard;
  readonly children?: ReactNode;
  readonly actions?: ReactNode;
  readonly error: string | null;
  // Text, der den Dialog beschreibt (etwa die Folgen einer Rückfrage).
  readonly describedBy?: string;
}) {
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const initialRef = useRef(initialFocus);

  useEffect(() => {
    sheetRef.current
      ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(initialRef.current)}"]`)
      ?.focus();
  }, []);

  const closeTap = (event: MouseEvent) => {
    if (guard.counts(event)) unsaved.close();
  };

  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={closeTap}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        ref={sheetRef}
        className={line ? 'sheet sheet--line owner-sheet' : 'sheet owner-sheet'}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-describedby={describedBy}
        inert={unsaved.asking}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetReasonScope>
          <SheetHeadRow>
            <h2 id={titleId}>{title}</h2>
            <button
              type="button"
              className="btn sheet__close"
              data-focus-key={CLOSE_KEY}
              onClick={closeTap}
            >
              Zurück
            </button>
          </SheetHeadRow>
          {sub === undefined ? null : <p className="panel__hint">{sub}</p>}
          <div className="sheet__body">
            {children}
            {error === null ? null : (
              <p className="blocked" role="alert">
                {error}
              </p>
            )}
          </div>
          {actions === undefined ? null : (
            <div className="sheet__actions">
              {actions}
              <BlockedLine why={common.why} />
            </div>
          )}
          <p className="visually-hidden" role="status">
            {common.said === null ? null : <span key={common.said.id}>{common.said.text}</span>}
          </p>
        </SheetReasonScope>
      </div>
      {unsaved.question}
    </>
  );
}

export function NewPersonSheet({
  common,
  onSubmit,
}: {
  readonly common: StaffSheetCommon;
  readonly onSubmit: (name: string, key: string) => Promise<CreatePersonOutcome | null>;
}) {
  const nameId = useId();
  const guard = useSheetTapGuard();
  const inputRef = useRef<HTMLInputElement>(null);
  const [name, setName] = useState('');
  const [key, setKey] = useState(newKey);
  const [nameError, setNameError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const unsaved = useUnsavedGuard({
    dirty: name !== '',
    saving: common.busy,
    onClose: common.onClose,
  });

  const save = async () => {
    if (common.why !== null) {
      common.onBlocked(common.why);
      return;
    }
    const trimmed = name.trim();
    if (trimmed === '') {
      setNameError('Bitte einen Namen eingeben.');
      inputRef.current?.focus();
      return;
    }
    setError(null);
    const outcome = await onSubmit(trimmed, key);
    if (outcome === null || outcome.status === 'ok' || outcome.status === 'session_expired') return;
    if (outcome.status === 'idempotency_key_reused') {
      // Nichts wurde geschrieben; mit einem neuen Schlüssel legt der nächste Tipp eine neue Person an.
      setKey(newKey());
      setError(
        'Mit diesem Blatt wurde schon eine andere Person angelegt. Bitte erst die Liste prüfen; noch einmal tippen legt eine neue Person an.',
      );
      return;
    }
    setError(
      failureText(
        outcome,
        'Unklar, ob die Person angelegt wurde. Die Liste ist neu geladen: Bitte erst dort nachsehen, bevor du sie noch einmal anlegst.',
      ),
    );
  };

  const onKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  };

  return (
    <SheetFrame
      title="Person anlegen"
      sub="Arbeitet in der Annahme."
      line
      initialFocus={nameId}
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
      actions={
        <SheetButton
          label="Weiter zur PIN"
          primary
          why={common.why}
          focusKey="personsave"
          guard={guard}
          onBlocked={common.onBlocked}
          onPress={() => void save()}
        />
      }
    >
      <div className="field">
        <label className="field__label" htmlFor={nameId}>
          Name
        </label>
        <input
          ref={inputRef}
          className="field__input"
          id={nameId}
          data-focus-key={nameId}
          type="text"
          autoComplete="off"
          enterKeyHint="next"
          maxLength={NAME_MAX}
          value={name}
          aria-invalid={nameError === null ? undefined : true}
          aria-describedby={nameError === null ? undefined : `${nameId}-err`}
          onChange={(event) => {
            setName(event.target.value);
            setNameError(null);
          }}
          onKeyDown={onKey}
        />
        {nameError === null ? null : (
          <p className="field__error" id={`${nameId}-err`} role="alert">
            {nameError}
          </p>
        )}
      </div>
    </SheetFrame>
  );
}

export function PinSheet({
  common,
  name,
  onSubmit,
}: {
  readonly common: StaffSheetCommon;
  readonly name: string;
  readonly onSubmit: (pin: string) => Promise<SetPinOutcome | null>;
}) {
  const guard = useSheetTapGuard();
  const [pin, setPin] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [heard, setHeard] = useState<{ readonly id: number; readonly text: string } | null>(null);
  const unsaved = useUnsavedGuard({ dirty: pin !== '', onClose: common.onClose });

  const announce = (length: number) => {
    setHeard((last) => ({
      id: (last?.id ?? 0) + 1,
      text: `${length} ${length === 1 ? 'Ziffer' : 'Ziffern'}`,
    }));
  };

  const press = (key: string | 'del') => {
    setError(null);
    const next = key === 'del' ? pin.slice(0, -1) : pin.length < PIN_MAX ? pin + key : pin;
    setPin(next);
    announce(next.length);
  };

  const save = async () => {
    if (common.why !== null) {
      common.onBlocked(common.why);
      return;
    }
    if (pin.length < PIN_MIN) {
      setError(`Mindestens ${PIN_MIN} Ziffern.`);
      return;
    }
    const sent = pin;
    // Nicht länger halten als nötig: Scheitert es, wird neu eingegeben.
    setPin('');
    const outcome = await onSubmit(sent);
    if (outcome === null || outcome.status === 'ok' || outcome.status === 'session_expired') return;
    setError(
      outcome.status === 'invalid'
        ? `Die PIN braucht ${PIN_MIN} bis ${PIN_MAX} Ziffern.`
        : failureText(
            outcome,
            'Keine sichere Antwort vom Server. Bitte die PIN noch einmal setzen, das schadet nicht.',
          ),
    );
  };

  // Neueste Fassung für den Tastatur-Hörer, schon vor dem nächsten Ereignis nachgezogen.
  const pressRef = useRef(press);
  const saveRef = useRef(save);
  const askingRef = useRef(unsaved.asking);
  useLayoutEffect(() => {
    pressRef.current = press;
    saveRef.current = save;
    askingRef.current = unsaved.asking;
  });
  // Ziffern auch von einer Tastatur; Escape schließt über den Rahmen. Solange „Eingabe verwerfen?“ offen ist, gehört
  // die Tastatur der Rückfrage.
  useEffect(() => {
    const handler = (event: KeyboardEvent) => {
      if (askingRef.current || event.altKey || event.ctrlKey || event.metaKey) return;
      if (/^[0-9]$/.test(event.key)) pressRef.current(event.key);
      else if (event.key === 'Backspace') pressRef.current('del');
      else if (event.key === 'Enter') {
        // Enter auf einem Knopf löst dessen eigene Handlung aus.
        if (document.activeElement instanceof HTMLButtonElement) return;
        event.preventDefault();
        void saveRef.current();
      }
    };
    document.addEventListener('keydown', handler);
    return () => document.removeEventListener('keydown', handler);
  }, []);

  const digitWhy = common.busy ? common.why : null;
  const digit = (key: string, label: string, focusKey: string, word = false) => (
    <button
      key={focusKey}
      type="button"
      className={word ? 'btn key--word' : 'btn'}
      data-focus-key={focusKey}
      aria-disabled={digitWhy === null ? undefined : true}
      onClick={(event) => {
        if (!guard.counts(event)) return;
        if (digitWhy !== null) {
          common.onBlocked(digitWhy);
          return;
        }
        press(key);
      }}
    >
      {label}
    </button>
  );

  return (
    <SheetFrame
      title={`Neue PIN für ${name}`}
      sub={`${PIN_MIN} bis ${PIN_MAX} Ziffern. Wird danach nie wieder angezeigt.`}
      initialFocus="k1"
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
    >
      <div
        className="dots"
        role="img"
        aria-label={`${pin.length} von höchstens ${PIN_MAX} Ziffern`}
      >
        {Array.from({ length: PIN_MAX }, (_, index) => (
          <span key={index} className={`dot${index < pin.length ? ' dot--on' : ''}`} />
        ))}
      </div>
      <div className="visually-hidden" aria-live="polite">
        {heard === null ? '' : <span key={heard.id}>{heard.text}</span>}
      </div>
      <div className="keys" role="group" aria-label="Ziffernfeld">
        {DIGITS.map((d) => digit(d, d, `k${d}`))}
        {digit('del', 'Löschen', 'keydel', true)}
        {digit('0', '0', 'k0')}
        <button
          type="button"
          className="btn btn--primary key--word"
          data-focus-key="pinsave"
          aria-disabled={common.why === null ? undefined : true}
          onClick={(event) => {
            if (!guard.counts(event)) return;
            void save();
          }}
        >
          Setzen
          {common.why === null ? null : (
            <span className="visually-hidden">. Gesperrt. {common.why}</span>
          )}
        </button>
      </div>
      <BlockedLine why={common.why} />
    </SheetFrame>
  );
}

function ConfirmSheet({
  title,
  consequences,
  confirmLabel,
  common,
  onConfirm,
  unclear,
}: {
  readonly title: string;
  readonly consequences: readonly string[];
  readonly confirmLabel: string;
  readonly common: StaffSheetCommon;
  readonly onConfirm: () => Promise<PersonCommandOutcome | DeviceCommandOutcome | null>;
  readonly unclear: string;
}) {
  const guard = useSheetTapGuard();
  const listId = useId();
  const [error, setError] = useState<string | null>(null);
  const unsaved = useUnsavedGuard({ dirty: false, onClose: common.onClose });

  const confirm = async () => {
    setError(null);
    const outcome = await onConfirm();
    if (outcome === null || outcome.status === 'ok' || outcome.status === 'session_expired') return;
    setError(failureText(outcome, unclear));
  };

  return (
    <SheetFrame
      title={title}
      initialFocus={CLOSE_KEY}
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
      describedBy={listId}
      actions={
        <SheetButton
          label={confirmLabel}
          primary
          why={common.why}
          focusKey="confirm"
          guard={guard}
          onBlocked={common.onBlocked}
          onPress={() => void confirm()}
        />
      }
    >
      <ul className="consequences" id={listId}>
        {consequences.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
    </SheetFrame>
  );
}

export function DeactivateSheet({
  common,
  name,
  onConfirm,
}: {
  readonly common: StaffSheetCommon;
  readonly name: string;
  readonly onConfirm: () => Promise<PersonCommandOutcome | null>;
}) {
  return (
    <ConfirmSheet
      title={`${name} deaktivieren?`}
      consequences={[
        `${name} kann sich nicht mehr anmelden.`,
        'Eine laufende Anmeldung endet.',
        'Der Verlauf aller Bestellungen bleibt erhalten, gelöscht wird nichts.',
      ]}
      confirmLabel="Deaktivieren"
      common={common}
      onConfirm={onConfirm}
      unclear="Keine sichere Antwort vom Server. Die Liste ist neu geladen. Noch einmal deaktivieren schadet nicht."
    />
  );
}

export function RevokeSheet({
  common,
  label,
  onConfirm,
}: {
  readonly common: StaffSheetCommon;
  readonly label: string;
  readonly onConfirm: () => Promise<DeviceCommandOutcome | null>;
}) {
  return (
    <ConfirmSheet
      title={`${label} sperren?`}
      consequences={[
        'Auf diesem Gerät kann sich niemand mehr anmelden.',
        'Eine laufende Anmeldung endet.',
        'Sperren lässt sich nicht zurücknehmen. Soll es wieder laufen, richtest du es neu ein.',
      ]}
      confirmLabel="Gerät sperren"
      common={common}
      onConfirm={onConfirm}
      unclear="Keine sichere Antwort vom Server. Die Liste ist neu geladen. Noch einmal sperren schadet nicht."
    />
  );
}

async function copied(value: string): Promise<'yes' | 'no'> {
  try {
    await navigator.clipboard.writeText(value);
    return 'yes';
  } catch {
    // Kein Zugriff auf die Zwischenablage (Rechte, alter Browser): Der Code bleibt zum Abschreiben stehen.
    return 'no';
  }
}

export function NewDeviceSheet({
  common,
  onSubmit,
  onDone,
}: {
  readonly common: StaffSheetCommon;
  readonly onSubmit: (
    kind: DeviceKind,
    label: string | undefined,
    key: string,
  ) => Promise<RegisterDeviceOutcome | null>;
  readonly onDone: () => void;
}) {
  const labelId = useId();
  const kindId = useId();
  const guard = useSheetTapGuard();
  const [kind, setKind] = useState<DeviceKind>(DEFAULT_KIND);
  const [label, setLabel] = useState('');
  const [key, setKey] = useState(newKey);
  const [error, setError] = useState<string | null>(null);
  // Klartext des Geräte-Codes: nur hier, nur solange das Blatt offen ist.
  const [code, setCode] = useState<string | null>(null);
  const [copyResult, setCopyResult] = useState<'yes' | 'no' | null>(null);
  const codeRef = useRef<HTMLParagraphElement>(null);
  const unsaved = useUnsavedGuard({
    dirty: code === null && (kind !== DEFAULT_KIND || label !== ''),
    saving: common.busy,
    onClose: common.onClose,
  });

  // Der Fokus geht auf den Code, damit ein Vorleser ihn ansagt; „Fertig“ folgt per Tab.
  useEffect(() => {
    if (code !== null) codeRef.current?.focus();
  }, [code]);

  const save = async () => {
    if (common.why !== null) {
      common.onBlocked(common.why);
      return;
    }
    setError(null);
    const trimmed = label.trim();
    const outcome = await onSubmit(kind, trimmed === '' ? undefined : trimmed, key);
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok') {
      setCode(outcome.code);
      return;
    }
    if (outcome.status === 'idempotency_key_reused') {
      // Nichts wurde geschrieben; mit einem neuen Schlüssel richtet der nächste Tipp ein neues Gerät ein.
      setKey(newKey());
      setError(
        'Mit diesem Blatt wurde schon ein anderes Gerät angelegt. Bitte erst die Liste prüfen; noch einmal tippen richtet ein neues Gerät ein.',
      );
      return;
    }
    setError(
      failureText(
        outcome,
        'Unklar, ob das Gerät angelegt wurde. Die Liste ist neu geladen. Steht dort ein neues Gerät, das du nicht einrichten kannst: sperren und neu einrichten.',
      ),
    );
  };

  if (code !== null) {
    return (
      <SheetFrame
        title="Code fürs neue Gerät"
        sub="Nur jetzt sichtbar."
        line
        initialFocus="devicedone"
        common={{ ...common, why: null }}
        guard={guard}
        unsaved={unsaved}
        error={null}
        actions={
          <button
            type="button"
            className="btn btn--primary btn--big"
            data-focus-key="devicedone"
            onClick={(event) => {
              if (guard.counts(event)) onDone();
            }}
          >
            Fertig
          </button>
        }
      >
        <p className="kicode" ref={codeRef} tabIndex={-1}>
          <span className="visually-hidden">Geräte-Code: </span>
          <span>{code}</span>
        </p>
        <div>
          <button
            type="button"
            className="btn"
            onClick={(event) => {
              if (guard.counts(event)) void copied(code).then(setCopyResult);
            }}
          >
            Code kopieren
          </button>
        </div>
        <p className="panel__hint" role="status">
          {copyResult === 'yes'
            ? 'Kopiert.'
            : copyResult === 'no'
              ? 'Kopieren geht hier nicht. Bitte den Code abschreiben.'
              : ''}
        </p>
        <p className="panel__hint">
          Am neuen Gerät flovu öffnen. Auf der Seite „Tablet einrichten“ diesen Code einfügen;
          danach erscheinen die Personen zum Anmelden. Geht der Code verloren: das Gerät sperren und
          neu einrichten.
        </p>
      </SheetFrame>
    );
  }

  return (
    <SheetFrame
      title="Gerät einrichten"
      line
      initialFocus={`dk-${kind}`}
      common={common}
      guard={guard}
      unsaved={unsaved}
      error={error}
      actions={
        <SheetButton
          label="Code erzeugen"
          primary
          why={common.why}
          focusKey="devicesave"
          guard={guard}
          onBlocked={common.onBlocked}
          onPress={() => void save()}
        />
      }
    >
      <div className="sheet__group">
        <h3 id={kindId}>Was für ein Gerät?</h3>
        <div className="chips" role="group" aria-labelledby={kindId}>
          {KIND_CHOICES.map(([value, text]) => (
            <SheetButton
              key={value}
              label={text}
              pressed={kind === value}
              why={null}
              focusKey={`dk-${value}`}
              guard={guard}
              onBlocked={common.onBlocked}
              onPress={() => setKind(value)}
            />
          ))}
        </div>
      </div>
      <div className="field">
        <label className="field__label" htmlFor={labelId}>
          Name des Geräts <span className="field__opt">· freiwillig</span>
        </label>
        <input
          className="field__input"
          id={labelId}
          data-focus-key={labelId}
          type="text"
          autoComplete="off"
          enterKeyHint="done"
          maxLength={NAME_MAX}
          value={label}
          aria-describedby={`${labelId}-hint`}
          onChange={(event) => setLabel(event.target.value)}
          onKeyDown={(event) => {
            if (event.key !== 'Enter') return;
            event.preventDefault();
            void save();
          }}
        />
        <p className="field__hint" id={`${labelId}-hint`}>
          Zum Beispiel „Tablet Tresen“
        </p>
      </div>
    </SheetFrame>
  );
}
