import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  MAX_MENU_OPTION_NAME_LENGTH,
  type ChangeMenuOptionPricesBody,
  type CreateMenuOptionBody,
  type OrderingMenuItem,
  type RemovedMenuOption,
} from '@fluvo/schemas';
import type { CreateOptionOutcome, OptionCommandOutcome } from '../api/owner-menu';
import { DisclosureIcon, PlusIcon } from '../icons';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import type { SheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { describedByOf, useWriteLock, useWriteLockReasonId } from '../operator/write-lock';
import { ActButton } from './ActButton';
import { ingredientFailureText, type IngredientOutcome } from './IngredientsSheet';
import { AMOUNT_ERROR, BUSY_WHY, hasNoSizes, priceLabel } from './menu-text';
import { useInnerForm } from './use-unsaved-guard';

// Abschnitt „Extras und Aufpreise“ im Blatt eines Gerichts (Prototyp inhaber-speisekarte, FA-12): je Extra der
// Aufpreis je Größe, geändert mit dem gemeinsamen „Speichern“ des Blatts; dazu ein Extra anlegen, entfernen und
// wiederherstellen, jedes für sich ab dem Speichern. Beträge werden hier nur vom Text in Cent gewandelt; ob sie
// gelten, sagt der Server, und was danach dasteht, kommt aus der Karte (Regel 5).

const NAME_ERROR = 'Bitte einen Namen eingeben.';
const ADD_KEY = 'extra-add';
const NAME_KEY = 'extra-name';
const ASK_CANCEL_KEY = 'extra-ask-cancel';
const RESTORE_KEY = (id: string) => `extra-restore-${id}`;
const REMOVE_KEY = (id: string) => `extra-remove-${id}`;
export const FORM_WHY = 'Erst dieses Extra speichern oder abbrechen.';

// Meldung einer Ablehnung des Servers, die zu keinem Feld gehört. Nie ein Wert aus der Eingabe.
export function extraFailureText(
  outcome: Exclude<IngredientOutcome | ExtraOutcome, { readonly status: 'ok' }>,
): string {
  switch (outcome.status) {
    case 'price_missing':
      return 'Für jede Größe fehlt ein Aufpreis. Bitte alle Felder ausfüllen.';
    case 'name_taken':
      return 'Diesen Namen gibt es bei diesem Gericht schon.';
    case 'invalid':
      return 'So lässt sich das nicht speichern. Name und Aufpreise prüfen.';
    case 'not_found':
      return 'Das gibt es nicht mehr. Die Liste ist neu geladen.';
    default:
      return ingredientFailureText(outcome);
  }
}

// Schlüssel eines Aufpreisfelds im Entwurf des Blatts.
export function extraPriceKey(optionId: string, variantId: string): string {
  return `${optionId}|${variantId}`;
}

// Text eines Aufpreisfelds, wie das Blatt es zeigt: getippter Entwurf, sonst der Aufpreis vom Server, sonst leer.
export function extraPriceText(
  item: OrderingMenuItem,
  values: Readonly<Record<string, string>>,
  optionId: string,
  variantId: string,
): string {
  const typed = values[extraPriceKey(optionId, variantId)];
  if (typed !== undefined) return typed;
  const stored = item.options
    .find((o) => o.id === optionId)
    ?.surcharges.find((s) => s.variant_id === variantId)?.surcharge_cents;
  return stored === undefined ? '' : euroInputText(stored);
}

// Beschriftung eines Aufpreisfelds: „Klein in €“, ohne Größen „Aufpreis in €“.
export function surchargeLabel(sizeName: string, single: boolean): string {
  return single ? 'Aufpreis in €' : priceLabel(sizeName, false);
}

export type ExtraChange =
  | { readonly kind: 'create'; readonly name: string; readonly body: CreateMenuOptionBody }
  | {
      readonly kind: 'archive' | 'restore';
      readonly optionId: string;
      readonly name: string;
    };

export type ExtraOutcome = CreateOptionOutcome | OptionCommandOutcome;

// Was „Speichern“ für ein Extra schickt: nur die geänderten Größen.
export interface ExtraPriceChange {
  readonly optionId: string;
  readonly body: ChangeMenuOptionPricesBody;
}

interface PriceFieldSpec {
  readonly id: string;
  readonly label: string;
  // Für Vorleser: zu welchem Extra das Feld gehört.
  readonly extraName: string;
  readonly value: string;
  readonly wrong: boolean;
  readonly onChange: (text: string) => void;
  readonly onEnter: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  readonly readOnly?: boolean;
}

type Form =
  | {
      readonly kind: 'new';
      readonly key: string;
      readonly name: string;
      readonly prices: Readonly<Record<string, string>>;
      readonly nameError: string | null;
      readonly priceErrors: ReadonlySet<string>;
      readonly formError: string | null;
    }
  | {
      readonly kind: 'ask';
      readonly optionId: string;
      readonly name: string;
      readonly error: string | null;
    };

export interface ExtrasSectionProps {
  readonly item: OrderingMenuItem;
  // Entfernte Extras aus der Pflege-Lesung; `null`: nicht geladen.
  readonly removed: readonly RemovedMenuOption[] | null;
  readonly values: Readonly<Record<string, string>>;
  readonly invalid: ReadonlySet<string>;
  readonly onValue: (key: string, text: string) => void;
  readonly open: boolean;
  readonly onToggle: (open: boolean) => void;
  readonly blockedReason: string | null;
  // Läuft gerade eine Änderung (irgendeine): Dann wartet auch hier alles.
  readonly anyBusy: boolean;
  readonly guard: SheetTapGuard;
  readonly onBlocked: (why: string) => void;
  readonly onExtra: (change: ExtraChange) => Promise<ExtraOutcome | null>;
  // Ein Formular oder eine Rückfrage ist offen: Das Blatt zeigt dann kein eigenes „Speichern“.
  readonly onFormChange: (open: boolean) => void;
  readonly onFieldKey: (event: ReactKeyboardEvent<HTMLInputElement>) => void;
  // ID des Aufpreisfelds eines Extras, damit das Blatt nach einer Ablehnung dorthin springen kann.
  readonly fieldIdOf: (optionId: string, variantId: string) => string;
  // Grund, warum gerade kein Extra geöffnet werden kann, weil ein anderes Formular des Blatts offen ist.
  readonly otherFormWhy: string | null;
  // Gesetzt: Die Aufpreise der Extras stehen fest (die Kategorie wechselt gerade, oder das Blatt zeigt nur an).
  readonly surchargesLocked?: boolean;
}

// Ein Aufpreisfeld; die Beschriftung nennt Vorlesern auch das Extra. Im Betreiber-Zugriff (ADR 0075) ohne
// Befugnis verweist es auf den Grund im Kopf des Blatts.
function SurchargeField(spec: PriceFieldSpec) {
  const lockId = useWriteLockReasonId(useWriteLock('menu'));
  return (
    <div className="field">
      <label className="field__label" htmlFor={spec.id}>
        {spec.label}
        <span className="visually-hidden">: {spec.extraName}</span>
      </label>
      <input
        className="field__input"
        id={spec.id}
        data-focus-key={spec.id}
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        autoComplete="off"
        value={spec.value}
        readOnly={spec.readOnly}
        aria-readonly={spec.readOnly === true ? true : undefined}
        aria-invalid={spec.wrong ? true : undefined}
        aria-describedby={describedByOf(spec.wrong ? `${spec.id}-err` : null, lockId)}
        onChange={(event) => {
          if (spec.readOnly !== true) spec.onChange(event.target.value);
        }}
        onKeyDown={spec.onEnter}
      />
      {spec.wrong ? (
        <p className="field__error" id={`${spec.id}-err`} role="alert">
          {AMOUNT_ERROR}
        </p>
      ) : null}
    </div>
  );
}

function newForm(): Form {
  return {
    kind: 'new',
    key: crypto.randomUUID(),
    name: '',
    prices: {},
    nameError: null,
    priceErrors: new Set(),
    formError: null,
  };
}

// Solange etwas gesendet wird, zählt nichts als geändert.
function isChanged(form: Form | null, anyBusy: boolean): boolean {
  if (form?.kind !== 'new' || anyBusy) return false;
  return [form.name, ...Object.values(form.prices)].some((text) => text !== '');
}

export function ExtrasSection({
  item,
  removed,
  values,
  invalid,
  onValue,
  open,
  onToggle,
  blockedReason,
  anyBusy,
  guard,
  onBlocked,
  onExtra,
  onFormChange,
  onFieldKey,
  fieldIdOf,
  otherFormWhy,
  surchargesLocked = false,
}: ExtrasSectionProps) {
  const baseId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const [form, setForm] = useState<Form | null>(null);
  const pendingFocusRef = useRef<string | null>(null);
  const focusSoon = (key: string) => {
    pendingFocusRef.current = key;
  };
  const single = hasNoSizes(item.variants);
  const newFieldId = (variantId: string) => `${baseId}-new-${variantId}`;
  const nameId = `${baseId}-name`;
  const formTitleId = `${baseId}-form`;
  const locked = blockedReason ?? (anyBusy ? BUSY_WHY : null);
  const rowLocked = locked ?? (form === null ? otherFormWhy : FORM_WHY);
  const askHintId = `${baseId}-ask-hint`;

  const formOpen = form !== null;
  useEffect(() => {
    onFormChange(formOpen);
  }, [formOpen, onFormChange]);

  useEffect(() => {
    const key = pendingFocusRef.current;
    if (key === null) return;
    const target = rootRef.current?.querySelector<HTMLElement>(
      `[data-focus-key="${CSS.escape(key)}"]`,
    );
    if (target === null || target === undefined) return;
    pendingFocusRef.current = null;
    target.focus();
  });

  const cancel = useInnerForm({
    open: formOpen,
    dirty: isChanged(form, anyBusy),
    cancel: () => {
      setForm(null);
      focusSoon(form?.kind === 'ask' ? REMOVE_KEY(form.optionId) : ADD_KEY);
    },
  });

  const create = async (f: Extract<Form, { kind: 'new' }>) => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    const name = f.name.trim();
    const priceErrors = new Set<string>();
    const surcharges: { variant_id: string; surcharge_cents: number }[] = [];
    for (const variant of item.variants) {
      const cents = parseEuroInput(f.prices[variant.id] ?? '');
      if (cents === null) priceErrors.add(variant.id);
      else surcharges.push({ variant_id: variant.id, surcharge_cents: cents });
    }
    const nameError = name === '' ? NAME_ERROR : null;
    if (nameError !== null || priceErrors.size > 0) {
      setForm({ ...f, nameError, priceErrors, formError: null });
      const firstWrong = item.variants.find((v) => priceErrors.has(v.id));
      focusSoon(
        nameError !== null || firstWrong === undefined ? NAME_KEY : newFieldId(firstWrong.id),
      );
      return;
    }
    const sent = { ...f, nameError: null, priceErrors: new Set<string>(), formError: null };
    setForm(sent);
    const outcome = await onExtra({
      kind: 'create',
      name,
      body: { name, surcharges, idempotency_key: f.key },
    });
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok') {
      setForm(null);
      focusSoon(ADD_KEY);
      return;
    }
    if (outcome.status === 'not_found') {
      setForm(null);
      return;
    }
    if (outcome.status === 'name_taken') {
      setForm({ ...sent, nameError: `${name} gibt es bei diesem Gericht schon.` });
      focusSoon(NAME_KEY);
      return;
    }
    // Ein schon vergebener Schlüssel hilft beim Wiederholen nicht; jeder andere bleibt, damit nichts doppelt entsteht.
    const key = outcome.status === 'idempotency_key_reused' ? crypto.randomUUID() : f.key;
    setForm({ ...sent, key, formError: extraFailureText(outcome) });
    focusSoon(NAME_KEY);
  };

  const remove = async (f: Extract<Form, { kind: 'ask' }>) => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    const outcome = await onExtra({ kind: 'archive', optionId: f.optionId, name: f.name });
    if (outcome === null || outcome.status === 'session_expired') return;
    if (outcome.status === 'ok' || outcome.status === 'not_found') {
      setForm(null);
      focusSoon(outcome.status === 'ok' ? RESTORE_KEY(f.optionId) : ADD_KEY);
      return;
    }
    setForm({ ...f, error: extraFailureText(outcome) });
  };

  const restore = async (option: RemovedMenuOption) => {
    const outcome = await onExtra({ kind: 'restore', optionId: option.id, name: option.name });
    if (outcome?.status === 'ok') focusSoon(REMOVE_KEY(option.id));
  };

  // Enter in einem Feld des neuen Extras speichert dieses Extra, nicht das ganze Blatt.
  const onNewKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    if (form?.kind === 'new') void create(form);
  };

  const askForm = (f: Extract<Form, { kind: 'ask' }>) => (
    <div
      className="ingform"
      role="group"
      aria-labelledby={formTitleId}
      aria-describedby={askHintId}
    >
      <p className="form__title" id={formTitleId}>
        {f.name} entfernen?
      </p>
      <p className="panel__hint" id={askHintId}>
        Die Annahme bietet es dann nicht mehr an. Aufgenommene Bestellungen ändern sich nicht.
      </p>
      {f.error === null ? null : (
        <p className="blocked" role="alert">
          {f.error}
        </p>
      )}
      <div className="ingform__acts">
        <ActButton
          label="Entfernen"
          kind="primary"
          describedBy={askHintId}
          why={locked}
          focusKey="extra-ask-remove"
          counts={guard.counts}
          onBlocked={onBlocked}
          onPress={() => void remove(f)}
        />
        <ActButton
          label="Abbrechen"
          why={null}
          focusKey={ASK_CANCEL_KEY}
          counts={guard.counts}
          onBlocked={onBlocked}
          onPress={cancel}
        />
      </div>
    </div>
  );

  // Als Element gebaut, nicht als Funktion: Es wird nur gezeichnet, die Handler laufen erst beim Tippen.
  const f = form?.kind === 'new' ? form : null;
  const newExtraForm =
    f === null ? null : (
      <div className="ingform" role="group" aria-labelledby={formTitleId}>
        <h3 className="form__title" id={formTitleId}>
          Neues Extra
        </h3>
        <div className="field">
          <label className="field__label" htmlFor={nameId}>
            Name des Extras
          </label>
          <input
            className="field__input"
            id={nameId}
            data-focus-key={NAME_KEY}
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={MAX_MENU_OPTION_NAME_LENGTH}
            value={f.name}
            aria-invalid={f.nameError === null ? undefined : true}
            aria-describedby={f.nameError === null ? undefined : `${nameId}-err`}
            onChange={(event) =>
              setForm({ ...f, name: event.target.value, nameError: null, formError: null })
            }
            onKeyDown={onNewKey}
          />
          {f.nameError === null ? null : (
            <p className="field__error" id={`${nameId}-err`} role="alert">
              {f.nameError}
            </p>
          )}
        </div>
        <div className="sheet__row">
          {item.variants.map((variant) => (
            <SurchargeField
              key={variant.id}
              id={newFieldId(variant.id)}
              label={surchargeLabel(variant.name, single)}
              extraName="neues Extra"
              onEnter={onNewKey}
              value={f.prices[variant.id] ?? ''}
              wrong={f.priceErrors.has(variant.id)}
              onChange={(text) => {
                const priceErrors = new Set(f.priceErrors);
                priceErrors.delete(variant.id);
                setForm({
                  ...f,
                  prices: { ...f.prices, [variant.id]: text },
                  priceErrors,
                  formError: null,
                });
              }}
            />
          ))}
        </div>
        {f.formError === null ? null : (
          <p className="blocked" role="alert">
            {f.formError}
          </p>
        )}
        <div className="ingform__acts">
          <ActButton
            label="Extra speichern"
            kind="primary"
            why={locked}
            focusKey="extra-save"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => void create(f)}
          />
          <ActButton
            label="Abbrechen"
            why={null}
            focusKey="extra-cancel"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={cancel}
          />
        </div>
      </div>
    );

  return (
    <details className="more" open={open} onToggle={(event) => onToggle(event.currentTarget.open)}>
      <summary
        onClick={(event) => {
          // Ein offenes Formular bleibt sichtbar: zuklappen erst nach Speichern oder Abbrechen.
          if (form === null) return;
          event.preventDefault();
          onBlocked(FORM_WHY);
        }}
      >
        <DisclosureIcon />
        Extras und Aufpreise ({item.options.length})
      </summary>
      <div className="more__body ings" ref={rootRef}>
        <p className="panel__hint">Der Aufpreis gilt je Größe.</p>
        {item.options.length === 0 ? (
          <p className="panel__hint">Noch keine Extras. Die Annahme kann dann nichts dazunehmen.</p>
        ) : null}
        {item.options.map((option) => {
          const headingId = `${baseId}-${option.id}`;
          if (form?.kind === 'ask' && form.optionId === option.id) {
            return <div key={option.id}>{askForm(form)}</div>;
          }
          return (
            <div className="sheet__group" key={option.id} role="group" aria-labelledby={headingId}>
              <div className="extra__head">
                <h3 id={headingId}>{option.name}</h3>
                <div>
                  <ActButton
                    label="Entfernen"
                    srLabel={option.name}
                    why={rowLocked}
                    focusKey={REMOVE_KEY(option.id)}
                    counts={guard.counts}
                    onBlocked={onBlocked}
                    onPress={() => {
                      setForm({ kind: 'ask', optionId: option.id, name: option.name, error: null });
                      focusSoon(ASK_CANCEL_KEY);
                    }}
                  />
                </div>
              </div>
              <div className="sheet__row">
                {item.variants.map((variant) => {
                  const key = extraPriceKey(option.id, variant.id);
                  return (
                    <SurchargeField
                      key={variant.id}
                      id={fieldIdOf(option.id, variant.id)}
                      label={surchargeLabel(variant.name, single)}
                      extraName={option.name}
                      onEnter={onFieldKey}
                      value={extraPriceText(item, values, option.id, variant.id)}
                      wrong={invalid.has(key)}
                      readOnly={surchargesLocked}
                      onChange={(text) => onValue(key, text)}
                    />
                  );
                })}
              </div>
            </div>
          );
        })}
        {newExtraForm}
        {form?.kind === 'new' ? null : (
          <ActButton
            label="Extra anlegen"
            icon={<PlusIcon />}
            why={rowLocked}
            focusKey={ADD_KEY}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              setForm(newForm());
              focusSoon(NAME_KEY);
            }}
          />
        )}
        {removed === null || removed.length === 0 ? null : (
          <div className="sheet__group">
            <h3>Entfernte Extras</h3>
            <ul className="ings__list">
              {removed.map((option) => (
                <li className="setrow" key={option.id}>
                  <div className="setrow__main">
                    <b>{option.name}</b>
                  </div>
                  <div className="setrow__acts">
                    <ActButton
                      label="Wiederherstellen"
                      srLabel={option.name}
                      why={rowLocked}
                      focusKey={RESTORE_KEY(option.id)}
                      counts={guard.counts}
                      onBlocked={onBlocked}
                      onPress={() => void restore(option)}
                    />
                  </div>
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>
    </details>
  );
}
