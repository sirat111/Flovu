import { useEffect, useId, useRef, useState, type KeyboardEvent, type RefObject } from 'react';
import {
  MAX_FLOOR_LENGTH,
  MAX_HOUSE_NUMBER_LENGTH,
  MAX_STREET_LENGTH,
  type CompleteDeliveryAddressBody,
  type OrderDetailAddress,
} from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { useInputHold } from '../pwa/work-holds';
import { SheetHead } from '../SheetHead';
import { BlockedSaidRegion } from './BlockedSaidRegion';
import {
  COMMAND_FAILURE_TEXT,
  type AddressSaveOutcome,
  type AddressSheetDetail,
  type BlockedSaid,
  type CommandFailure,
  type OrderTarget,
} from './end-actions';
import { formatDetailAddress } from './detail-content';
import { INVISIBLE_CHAR_TEXT, ORDER_TYPE_LABEL, formatCents } from './format';

// Adresse nachtragen (Prototyp annahme-uebersicht, `addressSheet`; ADR 0022, Nachtrag 2026-11-04): Straße
// und Hausnummer zusammen, das Stockwerk freiwillig. Eine vorhandene halbe Angabe steht vorbelegt da und
// wird mit überschrieben. PLZ und Ort stehen nur zum Lesen da, denn Zone und Summe hängen an ihnen.
// Korrigiert wird danach über „Ändern“ im Detailblatt, das sagt das Blatt vor dem Speichern. Während des
// Speicherns sind die Felder nur lesbar: Eine Korrektur in dieser Zeit ginge bei Erfolg still verloren.
//
// Die Eingabe lebt nur hier: nie in der Adresszeile, im Verlauf, im Browser-Speicher oder in einer Ansage
// (Regel 8). Der Schlüssel gilt für genau einen Eingabestand: Eine Wiederholung nach unklarem Ausgang
// schickt ihn noch einmal, eine geänderte Eingabe bekommt einen neuen, sonst antwortete der Server mit
// `replay_mismatch`. Nach einer sicheren Ablehnung oder einem Serverfehler ist er ebenfalls verbraucht:
// Steckt der Fehler im Schlüssel, scheiterte er sonst immer wieder; hat es doch geklappt, klärt der
// Abgleich mit der geltenden Adresse den Ausgang. Ein Konflikt schließt das Blatt nicht, damit die eigene
// Eingabe nicht verloren geht und man sieht, was jetzt gilt.

const FINAL_TEXT = 'Später lässt sich die Adresse über „Ändern“ im Detailblatt korrigieren.';
const STREET_MISSING = 'Straße fehlt.';
const HOUSE_MISSING = 'Hausnummer fehlt.';

type AddressInput = 'street' | 'house' | 'floor';

type FieldErrors = Readonly<Partial<Record<AddressInput, string>>>;

const INPUT_OF_PATH: ReadonlyMap<string, AddressInput> = new Map<string, AddressInput>([
  ['street', 'street'],
  ['house_number', 'house'],
  ['floor', 'floor'],
]);

type Conflict =
  | { readonly kind: 'known'; readonly current: OrderDetailAddress | null }
  | { readonly kind: 'unclear' };

function conflictTitle(conflict: Conflict): string {
  if (conflict.kind === 'unclear') {
    return 'Stand unklar: Ob diese Eingabe gespeichert ist, lässt sich gerade nicht sagen.';
  }
  return conflict.current === null
    ? 'Nicht gespeichert: Bei dieser Bestellung gibt es nichts nachzutragen.'
    : 'Nicht gespeichert: Die Adresse steht schon da.';
}

function addressLine(address: OrderDetailAddress): string {
  const floor = address.floor === null ? '' : ` · ${address.floor}`;
  return `${formatDetailAddress(address)}${floor}`;
}

export interface AddressSheetProps {
  readonly target: OrderTarget;
  readonly detail: AddressSheetDetail;
  readonly busy: boolean;
  readonly failure: CommandFailure | null;
  readonly blockedReason: string | null;
  readonly blockedSaid: BlockedSaid | null;
  readonly onBlockedTap: () => void;
  readonly onBack: () => void;
  readonly onSave: (body: CompleteDeliveryAddressBody) => Promise<AddressSaveOutcome>;
}

function useTypedAddress(known: OrderDetailAddress | null) {
  // Verglichen wird mit dem Stand beim Öffnen: Lädt die Bestellung neu, hat hier trotzdem niemand getippt.
  const [atOpen] = useState({ street: known?.street ?? '', house: known?.house_number ?? '' });
  const [street, setStreet] = useState(atOpen.street);
  const [house, setHouse] = useState(atOpen.house);
  const [floor, setFloor] = useState('');
  useInputHold(street !== atOpen.street || house !== atOpen.house || floor !== '');
  return { street, setStreet, house, setHouse, floor, setFloor };
}

export function AddressSheet({
  target,
  detail,
  busy,
  failure,
  blockedReason,
  blockedSaid,
  onBlockedTap,
  onBack,
  onSave,
}: AddressSheetProps) {
  const titleId = useId();
  const whyId = useId();
  const finalId = useId();
  const known = detail.customer?.address ?? null;
  const { street, setStreet, house, setHouse, floor, setFloor } = useTypedAddress(known);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [conflict, setConflict] = useState<Conflict | null>(null);
  const [localFailure, setLocalFailure] = useState<CommandFailure | null>(null);
  // Der Hinweis eines früheren Versuchs gilt nicht mehr, sobald die Eingabe selbst etwas zu beanstanden hat;
  // bis zum nächsten Senden kommt er nicht als neuer Alarm zurück.
  const [failureOutdated, setFailureOutdated] = useState(false);
  // Die ID macht eine gleiche Meldung erneut hörbar.
  const [said, setSaid] = useState<{ readonly text: string; readonly id: number } | null>(null);
  const say = (text: string) => setSaid((last) => ({ text, id: (last?.id ?? 0) + 1 }));
  const streetRef = useRef<HTMLInputElement>(null);
  const houseRef = useRef<HTMLInputElement>(null);
  const floorRef = useRef<HTMLInputElement>(null);
  const conflictRef = useRef<HTMLParagraphElement>(null);
  const keyRef = useRef<{ readonly input: string; readonly key: string } | null>(null);

  const refOf = (input: AddressInput): RefObject<HTMLInputElement | null> =>
    input === 'street' ? streetRef : input === 'house' ? houseRef : floorRef;

  // Ins erste leere Pflichtfeld; sind beide da, ins Stockwerk (Prototyp `focusAddress`).
  const firstFocusRef = useRef<AddressInput>(
    (known?.street ?? '') === ''
      ? 'street'
      : (known?.house_number ?? '') === ''
        ? 'house'
        : 'floor',
  );
  useEffect(() => {
    if (firstFocusRef.current === 'street') streetRef.current?.focus();
    else if (firstFocusRef.current === 'house') houseRef.current?.focus();
    else floorRef.current?.focus();
  }, []);

  useEffect(() => {
    if (conflict !== null) conflictRef.current?.focus();
  }, [conflict]);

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

  const change = (input: AddressInput, set: (value: string) => void, value: string) => {
    set(value);
    setErrors((shown) => {
      if (shown[input] === undefined) return shown;
      const { [input]: _gone, ...rest } = shown;
      return rest;
    });
  };

  const keyFor = (input: string): string => {
    const previous = keyRef.current;
    if (previous?.input === input) return previous.key;
    const key = crypto.randomUUID();
    keyRef.current = { input, key };
    return key;
  };

  const save = async () => {
    if (busy) return;
    if (blockedReason !== null) {
      onBlockedTap();
      return;
    }
    const nextStreet = street.trim();
    const nextHouse = house.trim();
    const nextFloor = floor.trim();
    const missing: FieldErrors = {
      ...(nextStreet === '' ? { street: STREET_MISSING } : {}),
      ...(nextHouse === '' ? { house: HOUSE_MISSING } : {}),
    };
    setLocalFailure(null);
    if (nextStreet === '' || nextHouse === '') {
      setErrors(missing);
      setFailureOutdated(true);
      refOf(nextStreet === '' ? 'street' : 'house').current?.focus();
      say([missing.street, missing.house].filter(Boolean).join(' '));
      return;
    }
    setErrors({});
    setFailureOutdated(false);
    say('Adresse wird gespeichert …');
    const outcome = await onSave({
      idempotency_key: keyFor(JSON.stringify([nextStreet, nextHouse, nextFloor])),
      street: nextStreet,
      house_number: nextHouse,
      // Ein leerer Text wäre für den Server ein Fehler, kein „kein Stockwerk“.
      ...(nextFloor === '' ? {} : { floor: nextFloor }),
    });
    switch (outcome.kind) {
      case 'done':
        return;
      case 'failed':
        if (outcome.failure !== 'network' && outcome.failure !== 'timeout') keyRef.current = null;
        return;
      case 'conflict':
        setConflict({ kind: 'known', current: outcome.current });
        return;
      case 'unclear_conflict':
        setConflict({ kind: 'unclear' });
        return;
      case 'fields': {
        keyRef.current = null;
        const inputs = outcome.paths.flatMap((path) => {
          const input = INPUT_OF_PATH.get(path);
          return input === undefined ? [] : [input];
        });
        const first = inputs[0];
        if (first === undefined) {
          setLocalFailure('bad_request');
          return;
        }
        setErrors(Object.fromEntries(inputs.map((input) => [input, INVISIBLE_CHAR_TEXT])));
        refOf(first).current?.focus();
        say(INVISIBLE_CHAR_TEXT);
        return;
      }
    }
  };

  const onFieldKey = (event: KeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  };

  const shownFailure = failureOutdated ? localFailure : (failure ?? localFailure);
  const place = known?.city_district ?? known?.postal_code ?? null;
  const name = detail.customer?.contact_name ?? null;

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
        aria-describedby={conflict === null ? finalId : undefined}
        onKeyDown={keepFocusInside}
      >
        <SheetHead
          titleId={titleId}
          title="Adresse nachtragen"

          onBack={onBack}
        />
        <p className="cancel__what">
          <b>
            Bestellung {target.orderNumber} · {ORDER_TYPE_LABEL[target.orderType]}
          </b>
          {name !== null ? ` · ${name}` : null}
          {` · ${formatCents(detail.total_cents)}`}
        </p>
        {conflict !== null && known !== null ? (
          <ConflictView
            conflict={conflict}
            titleRef={conflictRef}
            entered={addressLine({
              ...known,
              street: street.trim(),
              house_number: house.trim(),
              floor: floor.trim() === '' ? known.floor : floor.trim(),
            })}
          />
        ) : (
          <>
            <div className="cancel">
              <AddressField
                label="Straße"
                required
                readOnly={busy}
                value={street}
                maxLength={MAX_STREET_LENGTH}
                error={errors.street}
                inputRef={streetRef}
                onChange={(value) => change('street', setStreet, value)}
                onKeyDown={onFieldKey}
              />
              <AddressField
                label="Hausnummer"
                required
                readOnly={busy}
                value={house}
                maxLength={MAX_HOUSE_NUMBER_LENGTH}
                error={errors.house}
                inputRef={houseRef}
                onChange={(value) => change('house', setHouse, value)}
                onKeyDown={onFieldKey}
              />
              <AddressField
                label="Stockwerk"
                optional
                readOnly={busy}
                value={floor}
                maxLength={MAX_FLOOR_LENGTH}
                error={errors.floor}
                hint={
                  known?.floor === null || known?.floor === undefined
                    ? undefined
                    : `Bisher ${known.floor}. Leer lassen behält es.`
                }
                inputRef={floorRef}
                onChange={(value) => change('floor', setFloor, value)}
                onKeyDown={onFieldKey}
              />
              <p className="form__hint">
                {place === null
                  ? null
                  : `Zone: ${place}. Die Zone bleibt, die Summe ändert sich nicht. `}
                <span id={finalId}>{FINAL_TEXT}</span>
              </p>
            </div>
            <div className="sheet__actions">
              {shownFailure !== null ? (
                <p className="blocked" role="alert">
                  {COMMAND_FAILURE_TEXT[shownFailure]}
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
                {busy ? 'Wird gespeichert …' : 'Adresse speichern'}
              </button>
            </div>
          </>
        )}
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
        <BlockedSaidRegion said={blockedSaid} />
      </aside>
    </>
  );
}

function ConflictView({
  conflict,
  entered,
  titleRef,
}: {
  readonly conflict: Conflict;
  readonly entered: string;
  readonly titleRef: RefObject<HTMLParagraphElement | null>;
}) {
  return (
    <div className="cancel">
      {/* Nur der Satz ist die Ansage: Adressen gehören in keine Live-Region (Regel 8). */}
      <p className="blocked" role="alert" tabIndex={-1} ref={titleRef}>
        {conflictTitle(conflict)}
      </p>
      <dl className="address-compare">
        {conflict.kind === 'known' && conflict.current !== null ? (
          <div>
            <dt>Gilt jetzt</dt>
            <dd>{addressLine(conflict.current)}</dd>
          </div>
        ) : null}
        <div>
          <dt>Deine Eingabe</dt>
          <dd>{entered}</dd>
        </div>
      </dl>
      <p className="form__hint">
        {conflict.kind === 'known'
          ? 'Stimmt die geltende Adresse nicht, dem Fahrer Bescheid sagen oder im Detailblatt über „Ändern“ korrigieren.'
          : 'Zurück und die Bestellung neu öffnen, dann siehst du den Stand.'}
      </p>
    </div>
  );
}

function AddressField({
  label,
  optional = false,
  required = false,
  readOnly,
  value,
  maxLength,
  error,
  hint,
  inputRef,
  onChange,
  onKeyDown,
}: {
  readonly label: string;
  readonly optional?: boolean;
  readonly required?: boolean;
  readonly readOnly: boolean;
  readonly value: string;
  readonly maxLength: number;
  readonly error: string | undefined;
  readonly hint?: string | undefined;
  readonly inputRef: RefObject<HTMLInputElement | null>;
  readonly onChange: (value: string) => void;
  readonly onKeyDown: (event: KeyboardEvent<HTMLInputElement>) => void;
}) {
  const id = useId();
  const hintId = useId();
  const errorId = useId();
  const describedBy = [hint === undefined ? null : hintId, error === undefined ? null : errorId]
    .filter((part) => part !== null)
    .join(' ');
  return (
    <div className="field">
      <label className="field__label" htmlFor={id}>
        {label}
        {optional ? (
          <>
            {' '}
            <span className="field__opt">(freiwillig)</span>
          </>
        ) : null}
      </label>
      <input
        ref={inputRef}
        id={id}
        className="field__input"
        type="text"
        autoComplete="off"
        spellCheck={false}
        enterKeyHint="done"
        maxLength={maxLength}
        readOnly={readOnly}
        aria-required={required || undefined}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={describedBy === '' ? undefined : describedBy}
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
      />
      {hint === undefined ? null : (
        <p className="field__hint" id={hintId}>
          {hint}
        </p>
      )}
      {error === undefined ? null : (
        <p className="field__error" id={errorId}>
          {error}
        </p>
      )}
    </div>
  );
}
