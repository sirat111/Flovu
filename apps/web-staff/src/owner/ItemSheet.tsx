import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  MAX_ITEM_NUMBER_LENGTH,
  MAX_MENU_ITEM_NAME_LENGTH,
  type Allergen,
  type Cents,
  type ChangeMenuItemDetailsBody,
  type ChangeMenuItemLegalBody,
  type MaintenanceCategory,
  type MaintenanceItem,
  type TaxRate,
} from '@fluvo/schemas';
import { DisclosureIcon } from '../icons';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { ChoiceChips } from './ChoiceChips';
import {
  extraPriceKey,
  extraPriceText,
  ExtrasSection,
  FORM_WHY as EXTRA_FORM_WHY,
  type ExtraChange,
  type ExtraOutcome,
  type ExtraPriceChange,
} from './ExtrasSection';
import { DRAFT_WHY, IngredientsSheet, type IngredientsSheetProps } from './IngredientsSheet';
import {
  ALLERGENS,
  inListOrder,
  legalChangeLines,
  sameAllergens,
  TAX_RATES,
  toggleAllergen,
  type LegalStand,
} from './legal-text';
import { AMOUNT_ERROR, BUSY_WHY, hasNoSizes, priceLabel } from './menu-text';

// Blatt eines Gerichts (Prototyp inhaber-speisekarte): Preis je Größe, Name, Nummer und Kategorie, Extras mit
// Aufpreis je Größe, die Zutaten, Allergene und Steuersatz und „Von der Karte nehmen“. Beträge werden hier nur vom Text in Cent gewandelt; ob etwas
// gilt, sagt der Server, und was danach dasteht, kommt aus der Karte (Regel 5). Geschickt wird nur, was sich geändert
// hat; Allergene und Steuersatz erst nach der Warnung, die der Aufrufer zeigt.

export const ARCHIVE_ASK_KEY = 'archive-ask';
export const SAVE_KEY = 'item-save';
const NAME_ERROR = 'Bitte einen Namen eingeben.';

export interface PriceChange {
  readonly variant_id: string;
  readonly price_cents: Cents;
}

// Ungespeicherte Eingaben des offenen Gerichts; sie überdauern die Rückfragen, nicht das Schließen.
export interface ItemDraft {
  readonly prices: Readonly<Record<string, string>>;
  readonly name: string;
  readonly number: string;
  readonly categoryId: string | null;
  // Getippte Aufpreise der Extras, je `extraPriceKey`; ohne Eintrag gilt der Aufpreis vom Server.
  readonly extras: Readonly<Record<string, string>>;
  // `null`: Allergene und Steuersatz sind nicht geladen, also auch nicht änderbar.
  readonly legal: LegalStand | null;
}

// Was „Speichern“ schicken will. `legal` geht erst nach der bestätigten Warnung hinaus.
export interface ItemPlan {
  readonly name: string;
  readonly details: ChangeMenuItemDetailsBody | null;
  readonly prices: readonly PriceChange[];
  readonly extras: readonly ExtraPriceChange[];
  readonly legal: {
    readonly body: ChangeMenuItemLegalBody;
    readonly lines: readonly string[];
  } | null;
}

// Eine Ablehnung des Servers, die das Blatt zeigt: an der Nummer oder unten am Speichern.
export interface SaveFailure {
  readonly field: 'number' | 'form';
  readonly text: string;
}

export interface ItemSheetProps extends IngredientsSheetProps {
  readonly categories: readonly MaintenanceCategory[];
  readonly categoryId: string | null;
  readonly facts: MaintenanceItem | null;
  // Für dieses Gericht läuft gerade das Speichern.
  readonly saving: boolean;
  // `null`: nichts zu zeigen (gespeichert, Warnung offen, Sitzung abgelaufen).
  readonly onSave: (plan: ItemPlan) => Promise<SaveFailure | null>;
  readonly onAskArchive: () => void;
  // Ein Extra anlegen, entfernen oder wiederherstellen; gilt für sich ab dem Speichern. `null`: Es läuft schon eine
  // Änderung.
  readonly onExtra: (change: ExtraChange) => Promise<ExtraOutcome | null>;
  readonly draft: ItemDraft | null;
  readonly onDraft: (draft: ItemDraft) => void;
  // Ablehnung aus der Warnung heraus; das Blatt zeigt sie beim Öffnen.
  readonly initialFailure: SaveFailure | null;
}

function standOf(facts: MaintenanceItem | null): LegalStand | null {
  return facts === null ? null : { allergens: facts.allergens, tax: facts.tax_rate };
}

export function ItemSheet({
  categories,
  categoryId,
  facts,
  saving,
  onSave,
  onAskArchive,
  onExtra,
  draft: kept,
  onDraft,
  initialFailure,
  ...sheet
}: ItemSheetProps) {
  const { item, blockedReason, anyBusy, onBlocked } = sheet;
  const baseId = useId();
  const nameId = `${baseId}-name`;
  const numberId = `${baseId}-no`;
  const guard = useSheetTapGuard();
  const stored = standOf(facts);
  const [draft, setDraft] = useState<ItemDraft>(
    () =>
      kept ?? {
        prices: Object.fromEntries(item.variants.map((v) => [v.id, euroInputText(v.price_cents)])),
        name: item.name,
        number: item.item_number ?? '',
        categoryId,
        extras: {},
        legal: stored,
      },
  );
  const [priceErrors, setPriceErrors] = useState<ReadonlySet<string>>(new Set());
  const [extraErrors, setExtraErrors] = useState<ReadonlySet<string>>(new Set());
  const [extrasOpen, setExtrasOpen] = useState(Object.keys(draft.extras).length > 0);
  // Ein Formular der Extras oder eine Zutat ist offen: Dann gibt es kein eigenes „Speichern“ des Blatts.
  const [extraFormOpen, setExtraFormOpen] = useState(false);
  const [ingredientOpen, setIngredientOpen] = useState(false);
  const extraEscapeRef = useRef<() => boolean>(() => false);
  const [nameError, setNameError] = useState<string | null>(null);
  const [failure, setFailure] = useState<SaveFailure | null>(initialFailure);
  // Kamen Allergene und Steuersatz erst nach dem Öffnen, gilt der gespeicherte Stand.
  const chosen = draft.legal ?? stored;
  const legalChanged =
    stored !== null &&
    chosen !== null &&
    (!sameAllergens(stored.allergens, chosen.allergens) || stored.tax !== chosen.tax);
  const [detailsOpen, setDetailsOpen] = useState(
    initialFailure?.field === 'number' ||
      draft.name !== item.name ||
      draft.number !== (item.item_number ?? '') ||
      draft.categoryId !== categoryId,
  );
  const [legalOpen, setLegalOpen] = useState(legalChanged);
  // Wohin der Fokus nach dem nächsten Zeichnen soll: Ein Feld in einem zugeklappten Abschnitt ist erst dann da.
  const focusRef = useRef<string | null>(initialFailure?.field === 'number' ? numberId : null);
  const setFocusKey = (id: string) => {
    focusRef.current = id;
  };
  const single = hasNoSizes(item.variants);
  const priceId = (variantId: string) => `${baseId}-${variantId}`;
  const extraId = (optionId: string, variantId: string) => `${baseId}-x-${optionId}-${variantId}`;
  const { onDraftChange } = sheet;
  const anyDraftOpen = extraFormOpen || ingredientOpen;
  useEffect(() => {
    onDraftChange(anyDraftOpen);
  }, [anyDraftOpen, onDraftChange]);
  const saveLocked = blockedReason ?? (anyBusy || saving ? BUSY_WHY : null);

  useEffect(() => {
    const id = focusRef.current;
    if (id === null) return;
    focusRef.current = null;
    document.getElementById(id)?.focus();
  });

  const change = (next: Partial<ItemDraft>) => {
    const merged = { ...draft, ...next };
    setDraft(merged);
    onDraft(merged);
    setFailure(null);
  };

  const plan = (): ItemPlan | null => {
    const name = draft.name.trim();
    const invalid = new Set<string>();
    const prices: PriceChange[] = [];
    for (const variant of item.variants) {
      const cents = parseEuroInput(draft.prices[variant.id] ?? '');
      if (cents === null) invalid.add(variant.id);
      else if (cents !== variant.price_cents) {
        prices.push({ variant_id: variant.id, price_cents: cents });
      }
    }
    // Aufpreise der Extras: Ein leeres Feld zu einem fehlenden Aufpreis bleibt, wie es ist.
    const wrongExtras = new Set<string>();
    const extras: ExtraPriceChange[] = [];
    let firstExtra: string | null = null;
    for (const option of item.options) {
      const surcharges: { variant_id: string; surcharge_cents: Cents }[] = [];
      for (const variant of item.variants) {
        const key = extraPriceKey(option.id, variant.id);
        const stored = option.surcharges.find((s) => s.variant_id === variant.id)?.surcharge_cents;
        const text = extraPriceText(item, draft.extras, option.id, variant.id);
        if (stored === undefined && text.trim() === '') continue;
        const cents = parseEuroInput(text);
        if (cents === null) {
          wrongExtras.add(key);
          firstExtra ??= extraId(option.id, variant.id);
        } else if (cents !== stored) {
          surcharges.push({ variant_id: variant.id, surcharge_cents: cents });
        }
      }
      if (surcharges.length > 0) extras.push({ optionId: option.id, body: { surcharges } });
    }
    setPriceErrors(invalid);
    setExtraErrors(wrongExtras);
    setNameError(name === '' ? NAME_ERROR : null);
    setFailure(null);
    const firstPrice = item.variants.find((v) => invalid.has(v.id));
    if (firstPrice !== undefined) {
      setFocusKey(priceId(firstPrice.id));
      return null;
    }
    if (firstExtra !== null) {
      setExtrasOpen(true);
      setFocusKey(firstExtra);
      return null;
    }
    if (name === '') {
      setDetailsOpen(true);
      setFocusKey(nameId);
      return null;
    }
    const number = draft.number.trim();
    const numberNow = number === '' ? null : number;
    const details: ChangeMenuItemDetailsBody = {
      ...(name === item.name ? {} : { name }),
      ...(numberNow === item.item_number ? {} : { item_number: numberNow }),
      ...(draft.categoryId === null || draft.categoryId === categoryId
        ? {}
        : { category_id: draft.categoryId }),
    };
    let legal: ItemPlan['legal'] = null;
    if (stored !== null && chosen !== null) {
      const allergensChange = !sameAllergens(stored.allergens, chosen.allergens);
      const taxChange = stored.tax !== chosen.tax;
      if (allergensChange || taxChange) {
        legal = {
          body: {
            ...(allergensChange ? { allergens: inListOrder(chosen.allergens) } : {}),
            ...(taxChange ? { tax_rate: chosen.tax } : {}),
            warning: {
              confirmed: true,
              ...(allergensChange ? { allergens_before: [...stored.allergens] } : {}),
              ...(taxChange ? { tax_rate_before: stored.tax } : {}),
            },
          },
          lines: legalChangeLines(stored, chosen),
        };
      }
    }
    return {
      name,
      details: Object.keys(details).length === 0 ? null : details,
      prices,
      extras,
      legal,
    };
  };

  const save = async () => {
    if (saveLocked !== null) {
      onBlocked(saveLocked);
      return;
    }
    const next = plan();
    if (next === null) return;
    const result = await onSave(next);
    if (result === null) return;
    setFailure(result);
    if (result.field === 'number') {
      setDetailsOpen(true);
      setFocusKey(numberId);
    }
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  };

  const fieldError = (id: string, text: string | null) =>
    text === null ? null : (
      <p className="field__error" id={`${id}-err`} role="alert">
        {text}
      </p>
    );
  const numberError = failure?.field === 'number' ? failure.text : null;

  const prices = (
    <div className="sheet__group">
      <h3>{single ? 'Preis' : 'Preis je Größe'}</h3>
      <div className="sheet__row">
        {item.variants.map((variant) => {
          const id = priceId(variant.id);
          const wrong = priceErrors.has(variant.id);
          return (
            <div className="field" key={variant.id}>
              <label className="field__label" htmlFor={id}>
                {priceLabel(variant.name, single)}
              </label>
              <input
                className="field__input"
                id={id}
                type="text"
                inputMode="decimal"
                enterKeyHint="done"
                autoComplete="off"
                value={draft.prices[variant.id] ?? ''}
                aria-invalid={wrong ? true : undefined}
                aria-describedby={wrong ? `${id}-err` : undefined}
                onChange={(event) =>
                  change({ prices: { ...draft.prices, [variant.id]: event.target.value } })
                }
                onKeyDown={onFieldKey}
              />
              {wrong ? fieldError(id, AMOUNT_ERROR) : null}
            </div>
          );
        })}
      </div>
      <p className="panel__hint">
        Gilt ab dem Speichern. Aufgenommene Bestellungen behalten ihren Preis.
      </p>
    </div>
  );

  const details = (
    <details
      className="more"
      open={detailsOpen}
      onToggle={(event) => setDetailsOpen(event.currentTarget.open)}
    >
      <summary>
        <DisclosureIcon />
        Name, Nummer und Kategorie
      </summary>
      <div className="more__body">
        <div className="field">
          <label className="field__label" htmlFor={nameId}>
            Name des Gerichts
          </label>
          <input
            className="field__input"
            id={nameId}
            type="text"
            autoComplete="off"
            enterKeyHint="done"
            maxLength={MAX_MENU_ITEM_NAME_LENGTH}
            value={draft.name}
            aria-invalid={nameError === null ? undefined : true}
            aria-describedby={nameError === null ? undefined : `${nameId}-err`}
            onChange={(event) => {
              setNameError(null);
              change({ name: event.target.value });
            }}
            onKeyDown={onFieldKey}
          />
          {fieldError(nameId, nameError)}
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
            value={draft.number}
            aria-invalid={numberError === null ? undefined : true}
            aria-describedby={numberError === null ? undefined : `${numberId}-err`}
            onChange={(event) => change({ number: event.target.value })}
            onKeyDown={onFieldKey}
          />
          {fieldError(numberId, numberError)}
        </div>
        {categories.length === 0 ? null : (
          <ChoiceChips
            title="Kategorie"
            options={categories.map((c) => ({ id: c.id, label: c.name }))}
            isOn={(id) => id === draft.categoryId}
            onPick={(id) => change({ categoryId: id })}
          />
        )}
      </div>
    </details>
  );

  const extrasSection = (
    <ExtrasSection
      item={item}
      removed={facts?.removed_options ?? null}
      values={draft.extras}
      invalid={extraErrors}
      onValue={(key, text) => {
        setExtraErrors((current) => {
          if (!current.has(key)) return current;
          const next = new Set(current);
          next.delete(key);
          return next;
        });
        change({ extras: { ...draft.extras, [key]: text } });
      }}
      open={extrasOpen}
      onToggle={setExtrasOpen}
      blockedReason={blockedReason}
      anyBusy={anyBusy || saving}
      guard={guard}
      onBlocked={onBlocked}
      onExtra={onExtra}
      onFormChange={setExtraFormOpen}
      escapeRef={extraEscapeRef}
      onFieldKey={onFieldKey}
      fieldIdOf={extraId}
      otherFormWhy={ingredientOpen ? DRAFT_WHY : null}
    />
  );

  const legalStand = chosen;
  const legal = (
    <details
      className="more"
      open={legalOpen}
      onToggle={(event) => setLegalOpen(event.currentTarget.open)}
    >
      <summary>
        <DisclosureIcon />
        Allergene und Steuersatz
      </summary>
      <div className="more__body">
        {legalStand === null ? (
          <p className="panel__hint" role="status">
            Allergene und Steuersatz laden gerade nicht.
          </p>
        ) : (
          <>
            <ChoiceChips<Allergen>
              title="Allergene"
              options={ALLERGENS}
              isOn={(id) => legalStand.allergens.includes(id)}
              onPick={(id) =>
                change({
                  legal: { ...legalStand, allergens: toggleAllergen(legalStand.allergens, id) },
                })
              }
              hint={
                <p className="panel__hint">Ohne Angabe sagt die KI „Dazu habe ich keine Angabe“.</p>
              }
            />
            <ChoiceChips<TaxRate>
              title="Steuersatz"
              options={TAX_RATES}
              isOn={(id) => id === legalStand.tax}
              onPick={(id) => change({ legal: { ...legalStand, tax: id } })}
            />
          </>
        )}
      </div>
    </details>
  );

  const archive = (
    <div className="sheet__group">
      <ActButton
        label="Von der Karte nehmen"
        why={blockedReason ?? (anyBusy ? BUSY_WHY : null)}
        popup
        focusKey={ARCHIVE_ASK_KEY}
        counts={guard.counts}
        onBlocked={onBlocked}
        onPress={onAskArchive}
      />
    </div>
  );

  const actions = (
    <>
      {failure?.field !== 'form' ? null : (
        <p className="blocked" role="alert">
          {failure.text}
        </p>
      )}
      <ActButton
        label="Speichern"
        kind="primary"
        big
        why={saveLocked}
        focusKey={SAVE_KEY}
        counts={guard.counts}
        onBlocked={onBlocked}
        onPress={() => void save()}
      />
    </>
  );

  return (
    <IngredientsSheet
      {...sheet}
      onDraftChange={setIngredientOpen}
      onEscape={() => extraEscapeRef.current()}
      otherFormWhy={extraFormOpen ? EXTRA_FORM_WHY : null}
      guard={guard}
      before={
        <>
          {prices}
          {details}
          {extrasSection}
        </>
      }
      after={
        <>
          {legal}
          {archive}
        </>
      }
      actions={extraFormOpen ? undefined : actions}
    />
  );
}
