import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  MAX_ITEM_NUMBER_LENGTH,
  MAX_MENU_ITEM_SIZES,
  MAX_MENU_ITEM_NAME_LENGTH,
  MAX_MENU_VARIANT_NAME_LENGTH,
  type Allergen,
  type CreateMenuItemBody,
  type MaintenanceCategory,
  type TaxRate,
} from '@fluvo/schemas';
import type { CreateItemOutcome } from '../api/owner-menu';
import { keepFocusInside } from '../focus-trap';
import { CloseIcon, NoteIcon, PlusIcon, TickIcon } from '../icons';
import { parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { ChoiceChips } from './ChoiceChips';
import { ingredientFailureText } from './IngredientsSheet';
import { ALLERGENS, inListOrder, TAX_RATES, toggleAllergen } from './legal-text';
import { AMOUNT_ERROR, BUSY_WHY, PRICE_MISSING, PRICE_NEEDED } from './menu-text';

// Blatt „Neuer Artikel“ (Prototyp inhaber-speisekarte, FA-12): Name, Kategorie, Nummer, Preis je Größe, Steuersatz
// und Allergene, was `createMenuItem` verlangt; die Anfangswerte stehen im Protokoll der Anlage. Ohne jeden Preis wird nichts geschickt; meldet der Server
// `price_missing`, steht dieselbe Meldung da. Beträge werden nur vom Text in Cent gewandelt. Der Schlüssel entsteht
// einmal je Blatt: Nach unklarem Ausgang legt erneutes „Anlegen“ das Gericht nicht doppelt an.

const NAME_ERROR = 'Bitte einen Namen eingeben.';
const SIZE_NAME_ERROR = 'Bitte die Größe benennen.';
const SIZE_TWICE_ERROR = 'Jede Größe darf es nur einmal geben.';
const SIZES_FULL_WHY = `Mehr als ${MAX_MENU_ITEM_SIZES} Größen gehen nicht.`;

interface SizeDraft {
  // Stabiler Schlüssel der Zeile, auch wenn eine davor entfernt wird.
  readonly key: number;
  readonly name: string;
  readonly price: string;
}

interface Errors {
  readonly name?: string;
  readonly number?: string;
  // Der Server hat abgelehnt, weil der Preis fehlt.
  readonly missingPrice?: boolean;
  readonly sizeName?: Readonly<Record<number, string>>;
  readonly sizePrice?: Readonly<Record<number, string>>;
  readonly form?: string;
}

function newKey(): string {
  return crypto.randomUUID();
}

export function NewItemSheet({
  categories,
  why,
  saving,
  said,
  onCreate,
  onClose,
  onBlocked,
}: {
  readonly categories: readonly MaintenanceCategory[];
  readonly why: string | null;
  readonly saving: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  readonly onCreate: (body: CreateMenuItemBody) => Promise<CreateItemOutcome | null>;
  readonly onClose: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const nameId = `${baseId}-name`;
  const numberId = `${baseId}-no`;
  const catId = `${baseId}-cat`;
  const taxId = `${baseId}-tax`;
  const sheetRef = useRef<HTMLDivElement>(null);
  const guard = useSheetTapGuard();
  const [key, setKey] = useState(newKey);
  const [name, setName] = useState('');
  const [number, setNumber] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [tax, setTax] = useState<TaxRate>('reduced');
  const [allergens, setAllergens] = useState<readonly Allergen[]>([]);
  const [sizes, setSizes] = useState<readonly SizeDraft[]>([{ key: 0, name: '', price: '' }]);
  const [errors, setErrors] = useState<Errors>({});
  const pendingFocusRef = useRef<string | null>('sheet-close');
  const nextSizeKey = useRef(1);

  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    sheetRef.current
      ?.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(target)}"]`)
      ?.focus();
  });

  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  });
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  const locked = why ?? (saving ? BUSY_WHY : null);
  const several = sizes.length > 1;
  const sizeNameId = (n: number) => `${baseId}-sz-name-${n}`;
  const sizePriceId = (n: number) => `${baseId}-sz-price-${n}`;

  const validate = (): {
    body: CreateMenuItemBody | null;
    errors: Errors;
    focus: string | null;
  } => {
    const trimmed = name.trim();
    const sizeName: Record<number, string> = {};
    const sizePrice: Record<number, string> = {};
    const filled = sizes.filter((s) => s.price.trim() !== '');
    const missingPrice = filled.length === 0;
    const seen = new Set<string>();
    const parsed = sizes.map((s, n) => {
      const sizeLabel = s.name.trim();
      const cents = s.price.trim() === '' ? null : parseEuroInput(s.price);
      if (missingPrice && n === 0) sizePrice[n] = PRICE_NEEDED;
      else if (!missingPrice && cents === null) sizePrice[n] = AMOUNT_ERROR;
      if (several && sizeLabel === '') sizeName[n] = SIZE_NAME_ERROR;
      const folded = sizeLabel.toLocaleLowerCase('de-DE');
      if (sizeLabel !== '' && seen.has(folded)) sizeName[n] = SIZE_TWICE_ERROR;
      seen.add(folded);
      return { name: sizeLabel, cents };
    });
    const found: Errors = {
      ...(trimmed === '' ? { name: NAME_ERROR } : {}),
      ...(Object.keys(sizeName).length > 0 ? { sizeName } : {}),
      ...(Object.keys(sizePrice).length > 0 ? { sizePrice } : {}),
    };
    const firstSize = sizes.findIndex(
      (_s, n) => sizeName[n] !== undefined || sizePrice[n] !== undefined,
    );
    const focus =
      found.name !== undefined
        ? nameId
        : firstSize >= 0
          ? sizeName[firstSize] !== undefined
            ? sizeNameId(firstSize)
            : sizePriceId(firstSize)
          : null;
    if (focus !== null) return { body: null, errors: found, focus };
    const prices: { name: string; price_cents: number }[] = [];
    for (const p of parsed)
      if (p.cents !== null) prices.push({ name: p.name, price_cents: p.cents });
    const only = prices[0];
    const common = {
      category_id: categoryId,
      name: trimmed,
      tax_rate: tax,
      allergens: inListOrder(allergens),
      idempotency_key: key,
      ...(number.trim() === '' ? {} : { item_number: number.trim() }),
    };
    const body: CreateMenuItemBody =
      !several && only !== undefined && only.name === ''
        ? { ...common, variants: [], default_price_cents: only.price_cents }
        : { ...common, variants: prices };
    return { body, errors: {}, focus: null };
  };

  const create = async () => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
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
      setErrors({ form: 'Diese Kategorie gibt es nicht mehr. Die Liste ist neu geladen.' });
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
    if (guard.counts(event)) onClose();
  };

  const setSize = (n: number, change: Partial<Omit<SizeDraft, 'key'>>) => {
    setSizes((current) => current.map((s, i) => (i === n ? { ...s, ...change } : s)));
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
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <div className="sheet__head">
          <h2 id={titleId}>Neuer Artikel</h2>
          <button
            type="button"
            className="btn sheet__close"
            data-focus-key="sheet-close"
            onClick={closeTap}
          >
            Zurück
          </button>
        </div>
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
            <h3>Preis</h3>
            {sizes.map((size, n) => {
              const nId = sizeNameId(n);
              const pId = sizePriceId(n);
              const nameError = errors.sizeName?.[n];
              const priceError = errors.sizePrice?.[n];
              return (
                <div
                  className={several ? 'sheet__row sheet__row--end' : 'sheet__row'}
                  key={size.key}
                >
                  <div className="field">
                    <label className="field__label" htmlFor={nId}>
                      Größe
                      {several ? null : (
                        <>
                          {' '}
                          <span className="field__opt">· freiwillig</span>
                        </>
                      )}
                    </label>
                    <input
                      className="field__input"
                      id={nId}
                      data-focus-key={nId}
                      type="text"
                      autoComplete="off"
                      enterKeyHint="done"
                      maxLength={MAX_MENU_VARIANT_NAME_LENGTH}
                      value={size.name}
                      aria-invalid={nameError === undefined ? undefined : true}
                      aria-describedby={nameError === undefined ? undefined : `${nId}-err`}
                      onChange={(event) => setSize(n, { name: event.target.value })}
                      onKeyDown={onFieldKey}
                    />
                    {fieldError(nId, nameError)}
                  </div>
                  <div className="field">
                    <label className="field__label" htmlFor={pId}>
                      Preis in €
                    </label>
                    <input
                      className="field__input"
                      id={pId}
                      type="text"
                      inputMode="decimal"
                      autoComplete="off"
                      enterKeyHint="done"
                      value={size.price}
                      aria-invalid={priceError === undefined ? undefined : true}
                      aria-describedby={priceError === undefined ? undefined : `${pId}-err`}
                      onChange={(event) => setSize(n, { price: event.target.value })}
                      onKeyDown={onFieldKey}
                    />
                    {fieldError(pId, priceError)}
                  </div>
                  {several ? (
                    <button
                      type="button"
                      className="btn"
                      onClick={() => {
                        setSizes((current) => current.filter((_s, i) => i !== n));
                        setErrors({});
                        pendingFocusRef.current = 'size-add';
                      }}
                    >
                      <CloseIcon />
                      <span className="visually-hidden">{`Größe ${n + 1} entfernen`}</span>
                    </button>
                  ) : null}
                </div>
              );
            })}
            <div>
              <ActButton
                label="Größe hinzufügen"
                icon={<PlusIcon />}
                why={sizes.length >= MAX_MENU_ITEM_SIZES ? SIZES_FULL_WHY : null}
                focusKey="size-add"
                counts={guard.counts}
                onBlocked={onBlocked}
                onPress={() => {
                  const added = sizes.length;
                  setSizes((current) => [
                    ...current,
                    { key: nextSizeKey.current, name: '', price: '' },
                  ]);
                  nextSizeKey.current += 1;
                  setErrors({});
                  pendingFocusRef.current = sizeNameId(added);
                }}
              />
            </div>
          </div>
          <div className="sheet__group">
            <h3 id={taxId}>Steuersatz</h3>
            <div className="chips" role="group" aria-labelledby={taxId}>
              {TAX_RATES.map((rate) => {
                const on = rate.id === tax;
                return (
                  <button
                    key={rate.id}
                    type="button"
                    className="btn"
                    aria-pressed={on}
                    onClick={() => setTax(rate.id)}
                  >
                    {on ? <TickIcon /> : null}
                    {rate.label}
                  </button>
                );
              })}
            </div>
          </div>
          <ChoiceChips<Allergen>
            title="Allergene"
            options={ALLERGENS}
            isOn={(id) => allergens.includes(id)}
            onPick={(id) => setAllergens((current) => toggleAllergen(current, id))}
            hint={<p className="panel__hint">Du bist für diese Angaben verantwortlich.</p>}
          />
        </div>
        <div className="sheet__actions">
          {why === null ? null : <p className="blocked">{why}</p>}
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
    </>
  );
}
