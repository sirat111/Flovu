import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  MAX_ITEM_NUMBER_LENGTH,
  MAX_MENU_ITEM_NAME_LENGTH,
  type Allergen,
  type CreateMenuItemBody,
  type MaintenanceCategory,
  type TaxRate,
} from '@fluvo/schemas';
import type { CreateItemOutcome } from '../api/owner-menu';
import { keepFocusInside } from '../focus-trap';
import { NoteIcon, TickIcon } from '../icons';
import { parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { ChoiceChips } from './ChoiceChips';
import { ingredientFailureText } from './IngredientsSheet';
import { ALLERGENS, inListOrder, TAX_RATES, toggleAllergen } from './legal-text';
import { AMOUNT_ERROR, BUSY_WHY, PRICE_MISSING, PRICE_NEEDED, priceLabel } from './menu-text';
import { useUnsavedGuard } from './use-unsaved-guard';
import { BlockedLine, SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';

// Blatt „Neuer Artikel“ (Prototyp inhaber-speisekarte, FA-12, ADR 0054): Name, Kategorie, Nummer, Preis je Größe der
// Kategorie (leer heißt: in dieser Größe nicht bestellbar) oder ein Preis, wenn die Kategorie keine Größen hat, Steuersatz
// und Allergene, was `createMenuItem` verlangt; die Anfangswerte stehen im Protokoll der Anlage. Ohne jeden Preis wird nichts geschickt; meldet der Server
// `price_missing`, steht dieselbe Meldung da. Beträge werden nur vom Text in Cent gewandelt. Der Schlüssel entsteht
// einmal je Blatt: Nach unklarem Ausgang legt erneutes „Anlegen“ das Gericht nicht doppelt an.

const NAME_ERROR = 'Bitte einen Namen eingeben.';
const SIZES_LOADING = 'Die Größen der Kategorie werden geladen…';
const SIZES_FAILED = 'Die Größen der Kategorie lassen sich gerade nicht laden.';
const CATEGORY_GONE = 'Diese Kategorie gibt es nicht mehr. Die Liste ist neu geladen.';
const SIZE_GONE = 'Eine Größe gibt es nicht mehr. Bitte die Preise prüfen.';
const SIZES_WHY = 'Erst die Größen der Kategorie laden.';
// Schlüssel des einen Preisfelds einer Kategorie ohne Größen.
const SINGLE = 'single';
const DEFAULT_TAX: TaxRate = 'reduced';

interface Errors {
  readonly name?: string;
  readonly number?: string;
  // Der Server hat abgelehnt, weil der Preis fehlt.
  readonly missingPrice?: boolean;
  // Je Größe (oder `SINGLE`) die Meldung am Preisfeld.
  readonly price?: Readonly<Record<string, string>>;
  readonly form?: string;
  // Der Server kannte die Kategorie oder eine ihrer Größen nicht (`not_found`): Welche, zeigt die neue Lesung.
  readonly goneIn?: string;
}

function newKey(): string {
  return crypto.randomUUID();
}

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die der Rumpf ausrechnet.
export function NewItemSheet(props: ComponentProps<typeof NewItemSheetBody>) {
  return (
    <SheetReasonScope>
      <NewItemSheetBody {...props} />
    </SheetReasonScope>
  );
}

// Etwas ist getippt oder anders gewählt als im leeren Blatt und wird nicht gerade gespeichert.
function isUnsaved(saving: boolean, typed: readonly string[], chosen: readonly boolean[]): boolean {
  return !saving && (typed.some((text) => text !== '') || chosen.includes(true));
}

function NewItemSheetBody({
  categories,
  sizes: sizesState,
  why,
  saving,
  said,
  onCreate,
  onClose,
  onBlocked,
  onReload,
}: {
  readonly categories: readonly MaintenanceCategory[];
  // Stand der Pflege-Lesung mit den Größen je Kategorie: Vorher ist offen, ob die Kategorie Größen hat; ein Preis für
  // alle Größen ginge dann womöglich am Modell vorbei (ADR 0054).
  readonly sizes: 'loading' | 'failed' | 'ready';
  readonly why: string | null;
  readonly saving: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onCreate: (body: CreateMenuItemBody) => Promise<CreateItemOutcome | null>;
  readonly onClose: () => void;
  readonly onBlocked: (why: string) => void;
  // Fragt die Pflege-Lesung erneut; `true`: Sie ist angekommen.
  readonly onReload: () => Promise<boolean>;
}) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const nameId = `${baseId}-name`;
  const numberId = `${baseId}-no`;
  const catId = `${baseId}-cat`;
  const sheetRef = useRef<HTMLDivElement>(null);
  const guard = useSheetTapGuard();
  const [key, setKey] = useState(newKey);
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [firstCategory] = useState(categories[0]?.id ?? '');
  const [categoryId, setCategoryId] = useState(firstCategory);
  const [tax, setTax] = useState<TaxRate>(DEFAULT_TAX);
  const [allergens, setAllergens] = useState<readonly Allergen[]>([]);
  // Getippter Preis je Größe der Kategorie, ohne Größen unter `SINGLE`.
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>({});
  const [errors, setErrors] = useState<Errors>({});
  const pendingFocusRef = useRef<string | null>('sheet-close');

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    sheetRef.current
      ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(target)}"]`)
      ?.focus();
  });

  const chosen = [categoryId !== firstCategory, tax !== DEFAULT_TAX, allergens.length > 0];
  const unsaved = useUnsavedGuard({
    dirty: isUnsaved(saving, [name, number, ...Object.values(prices)], chosen),
    onClose,
  });

  const locked = why ?? (saving ? BUSY_WHY : null) ?? (sizesState === 'ready' ? null : SIZES_WHY);
  // Größen legt die Kategorie fest (ADR 0054); ohne Größen gibt es ein Preisfeld.
  const sizes = categories.find((c) => c.id === categoryId)?.sizes ?? [];
  const fields = sizes.length === 0 ? [{ id: SINGLE, name: '' }] : sizes;
  const priceId = (field: string) => `${baseId}-price-${field}`;

  const validate = (): {
    body: CreateMenuItemBody | null;
    errors: Errors;
    focus: string | null;
  } => {
    const trimmed = name.trim();
    const price: Record<string, string> = {};
    const filled = fields.filter((f) => (prices[f.id] ?? '').trim() !== '');
    const cents = new Map<string, number>();
    for (const f of filled) {
      const value = parseEuroInput(prices[f.id] ?? '');
      if (value === null) price[f.id] = AMOUNT_ERROR;
      else cents.set(f.id, value);
    }
    const first = fields[0];
    if (filled.length === 0 && first !== undefined) price[first.id] = PRICE_NEEDED;
    const found: Errors = {
      ...(trimmed === '' ? { name: NAME_ERROR } : {}),
      ...(Object.keys(price).length > 0 ? { price } : {}),
    };
    const wrong = fields.find((f) => price[f.id] !== undefined);
    const focus =
      found.name !== undefined ? nameId : wrong === undefined ? null : priceId(wrong.id);
    if (focus !== null) return { body: null, errors: found, focus };
    const common = {
      category_id: categoryId,
      name: trimmed,
      tax_rate: tax,
      allergens: inListOrder(allergens),
      idempotency_key: key,
      ...(number.trim() === '' ? {} : { item_number: number.trim() }),
    };
    const single = cents.get(SINGLE);
    const body: CreateMenuItemBody =
      sizes.length === 0 && single !== undefined
        ? { ...common, default_price_cents: single }
        : {
            ...common,
            prices: sizes.flatMap((size) => {
              const value = cents.get(size.id);
              return value === undefined ? [] : [{ size_id: size.id, price_cents: value }];
            }),
          };
    return { body, errors: {}, focus: null };
  };

  const create = async () => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    setPrices((current) =>
      Object.fromEntries(Object.entries(current).filter(([id]) => fields.some((f) => f.id === id))),
    );
    const checked = validate();
    setErrors(checked.errors);
    if (checked.body === null) {
      if (checked.focus !== null) document.getElementById(checked.focus)?.focus();
      return;
    }
    const sentNumber = number.trim();
    const outcome = await onCreate(checked.body);
    if (outcome === null || outcome.status === 'ok' || outcome.status === 'session_expired') return;
    if (outcome.status === 'price_missing') {
      setErrors({ missingPrice: true });
      return;
    }
    if (outcome.status === 'item_number_taken') {
      setErrors({ number: `Nummer ${sentNumber} gibt es schon.` });
      document.getElementById(numberId)?.focus();
      return;
    }
    if (outcome.status === 'idempotency_key_reused') {
      // Nichts wurde geschrieben; mit einem neuen Schlüssel geht das nächste Anlegen durch.
      setKey(newKey());
      setErrors({ form: ingredientFailureText(outcome) });
      return;
    }
    if (outcome.status === 'not_found') {
      setErrors({ goneIn: checked.body.category_id });
      return;
    }
    setErrors({ form: ingredientFailureText(outcome) });
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void create();
  };

  const closeTap = (event: MouseEvent) => {
    if (guard.counts(event)) unsaved.close();
  };

  const fieldError = (id: string, text: string | undefined) =>
    text === undefined ? null : (
      <p className="field__error" id={`${id}-err`} role="alert">
        {text}
      </p>
    );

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
        className="sheet sheet--line owner-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        inert={unsaved.asking}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetHeadRow>
          <h2 id={titleId}>Neuer Artikel</h2>
          <button
            type="button"
            className="btn sheet__close"
            data-focus-key="sheet-close"
            onClick={closeTap}
          >
            Zurück
          </button>
        </SheetHeadRow>
        <div className="sheet__body">
          {errors.missingPrice === true ? (
            <div className="note note--error" role="alert">
              <NoteIcon />
              <div>
                <b>{PRICE_MISSING}</b>
              </div>
            </div>
          ) : null}
          <div className="field">
            <label className="field__label" htmlFor={nameId}>
              Name
            </label>
            <input
              className="field__input"
              id={nameId}
              type="text"
              autoComplete="off"
              enterKeyHint="done"
              maxLength={MAX_MENU_ITEM_NAME_LENGTH}
              value={name}
              aria-invalid={errors.name === undefined ? undefined : true}
              aria-describedby={errors.name === undefined ? undefined : `${nameId}-err`}
              onChange={(event) => setName(event.target.value)}
              onKeyDown={onFieldKey}
            />
            {fieldError(nameId, errors.name)}
          </div>
          <div className="sheet__group">
            <h3 id={catId}>Kategorie</h3>
            <div className="chips" role="group" aria-labelledby={catId}>
              {categories.map((category) => {
                const on = category.id === categoryId;
                return (
                  <button
                    key={category.id}
                    type="button"
                    className="btn"
                    aria-pressed={on}
                    onClick={() => setCategoryId(category.id)}
                  >
                    {on ? <TickIcon /> : null}
                    {category.name}
                  </button>
                );
              })}
            </div>
          </div>
          <div className="field">
            <label className="field__label" htmlFor={numberId}>
              Nummer <span className="field__opt">· freiwillig</span>
            </label>
            <input
              className="field__input"
              id={numberId}
              type="text"
              autoComplete="off"
              enterKeyHint="done"
              maxLength={MAX_ITEM_NUMBER_LENGTH}
              value={number}
              aria-invalid={errors.number === undefined ? undefined : true}
              aria-describedby={errors.number === undefined ? undefined : `${numberId}-err`}
              onChange={(event) => setNumber(event.target.value)}
              onKeyDown={onFieldKey}
            />
            {fieldError(numberId, errors.number)}
          </div>
          <div className="sheet__group">
            <h3>{sizes.length === 0 ? 'Preis' : 'Preis je Größe'}</h3>
            {sizesState === 'loading' ? <p className="panel__hint">{SIZES_LOADING}</p> : null}
            {sizesState === 'failed' ? (
              <div className="note note--error">
                <div>
                  <b role="alert">{SIZES_FAILED}</b>
                  <div>
                    <button
                      type="button"
                      className="btn"
                      onClick={(event) => {
                        if (guard.counts(event)) void onReload();
                      }}
                    >
                      Neu laden
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
            {sizesState !== 'ready' ? null : (
              <div className="sheet__row">
                {fields.map((field) => {
                  const id = priceId(field.id);
                  const error = errors.price?.[field.id];
                  return (
                    <div className="field" key={field.id}>
                      <label className="field__label" htmlFor={id}>
                        {priceLabel(field.name, sizes.length === 0)}
                      </label>
                      <input
                        className="field__input"
                        id={id}
                        type="text"
                        inputMode="decimal"
                        autoComplete="off"
                        enterKeyHint="done"
                        value={prices[field.id] ?? ''}
                        aria-invalid={error === undefined ? undefined : true}
                        aria-describedby={error === undefined ? undefined : `${id}-err`}
                        onChange={(event) =>
                          setPrices((current) => ({ ...current, [field.id]: event.target.value }))
                        }
                        onKeyDown={onFieldKey}
                      />
                      {fieldError(id, error)}
                    </div>
                  );
                })}
              </div>
            )}
            {sizesState !== 'ready' ? null : (
              <p className="panel__hint">
                {sizes.length === 0
                  ? 'Größen legt die Kategorie fest; diese hat keine.'
                  : 'Größen legt die Kategorie fest. Leer heißt: in dieser Größe nicht bestellbar; mindestens ein Preis.'}
              </p>
            )}
          </div>
          <TaxChips tax={tax} onPick={setTax} />
          <ChoiceChips<Allergen>
            title="Allergene"
            permission="menu"
            options={ALLERGENS}
            isOn={(id) => allergens.includes(id)}
            onPick={(id) => setAllergens((current) => toggleAllergen(current, id))}
            hint={<p className="panel__hint">Du bist für diese Angaben verantwortlich.</p>}
          />
        </div>
        <div className="sheet__actions">
          <BlockedLine why={why} />
          {errors.goneIn === undefined ? null : (
            <p className="blocked" role="alert">
              {categories.some((c) => c.id === errors.goneIn) ? SIZE_GONE : CATEGORY_GONE}
            </p>
          )}
          {errors.form === undefined ? null : (
            <p className="blocked" role="alert">
              {errors.form}
            </p>
          )}
          <ActButton
            label="Anlegen"
            kind="primary"
            big
            why={locked}
            focusKey="create"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => void create()}
          />
        </div>
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
      </div>
      {unsaved.question}
    </>
  );
}

function TaxChips({
  tax,
  onPick,
}: {
  readonly tax: TaxRate;
  readonly onPick: (tax: TaxRate) => void;
}) {
  const titleId = useId();
  return (
    <div className="sheet__group">
      <h3 id={titleId}>Steuersatz</h3>
      <div className="chips" role="group" aria-labelledby={titleId}>
        {TAX_RATES.map((rate) => {
          const on = rate.id === tax;
          return (
            <button
              key={rate.id}
              type="button"
              className="btn"
              aria-pressed={on}
              onClick={() => onPick(rate.id)}
            >
              {on ? <TickIcon /> : null}
              {rate.label}
            </button>
          );
        })}
      </div>
    </div>
  );
}
