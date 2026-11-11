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
  type SetMenuItemSizePriceBody,
  type TaxRate,
} from '@fluvo/schemas';
import { DisclosureIcon } from '../icons';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { ChoiceChips } from './ChoiceChips';
import {
  CHOICE_FORM_WHY,
  ChoicesSection,
  type ChoiceChange,
  type ChoiceResult,
  type ChoiceSource,
} from './ChoicesSection';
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

// Blatt eines Gerichts (Prototyp inhaber-speisekarte, ADR 0054): Preis je Größe der Kategorie (leer heißt: in dieser
// Größe nicht bestellbar; eine neue Größe braucht die Aufpreise der Extras), Name, Nummer und Kategorie, Extras mit
// Aufpreis je Größe, die Pflicht-Auswahl (ADR 0055), die Zutaten, Allergene und Steuersatz und „Von der Karte nehmen“. Beträge werden hier nur vom Text in Cent gewandelt; ob etwas
// gilt, sagt der Server, und was danach dasteht, kommt aus der Karte (Regel 5). Geschickt wird nur, was sich geändert
// hat; Allergene und Steuersatz erst nach der Warnung, die der Aufrufer zeigt.

export const ARCHIVE_ASK_KEY = 'archive-ask';
export const SAVE_KEY = 'item-save';
const NAME_ERROR = 'Bitte einen Namen eingeben.';
const SURCHARGE_ERROR = 'Bitte den Aufpreis eingeben, auch 0,00.';
export const LAST_PRICE =
  'Mindestens ein Preis muss bleiben. Zum Ausblenden „Von der Karte nehmen“.';

export interface PriceChange {
  readonly variant_id: string;
  readonly price_cents: Cents;
}

// Ungespeicherte Eingaben des offenen Gerichts; sie überdauern die Rückfragen, nicht das Schließen.
export interface ItemDraft {
  // Je Preisfeld: bei Größen der Kategorie unter der ID der Größe, sonst unter der ID der Variante.
  readonly prices: Readonly<Record<string, string>>;
  // Aufpreise der Extras für eine Größe, die erst einen Preis bekommt, je `freshKey`.
  readonly fresh: Readonly<Record<string, string>>;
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
  // Größen der Kategorie, die einen Preis bekommen, mit den Aufpreisen aller Extras.
  readonly added: readonly SetMenuItemSizePriceBody[];
  // Größen, deren Preis wegfällt (leeres Feld).
  readonly removed: readonly string[];
  readonly extras: readonly ExtraPriceChange[];
  readonly legal: {
    readonly body: ChangeMenuItemLegalBody;
    readonly lines: readonly string[];
  } | null;
}

// Eine Ablehnung des Servers, die das Blatt zeigt: an der Nummer oder unten am Speichern.
// `prices`: an der Preisgruppe (kein Preis bliebe), `number`: am Feld der Nummer, `form`: über „Speichern“.
export interface SaveFailure {
  readonly field: 'number' | 'prices' | 'form';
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
  // Eine Wahlgruppe oder Option anlegen, ändern, entfernen oder übernehmen; gilt für sich ab dem Speichern.
  readonly onChoice: (change: ChoiceChange) => Promise<ChoiceResult | null>;
  // Andere Gerichte mit Wahlgruppen für „Übernehmen von“.
  readonly choiceSources: readonly ChoiceSource[];
  readonly draft: ItemDraft | null;
  readonly onDraft: (draft: ItemDraft) => void;
  // Ablehnung aus der Warnung heraus; das Blatt zeigt sie beim Öffnen.
  readonly initialFailure: SaveFailure | null;
}

const freshKey = (optionId: string, sizeId: string) => `${optionId}|${sizeId}`;

// Ein Preisfeld: eine Größe der Kategorie (mit oder ohne Preis) oder, ohne Größen, der eine Preis des Gerichts.
interface PriceField {
  readonly key: string;
  readonly name: string;
  readonly sizeId: string | null;
  readonly variant: { readonly id: string; readonly price_cents: Cents } | null;
  // Ein Preis, dessen Größe die Kategorie nicht (mehr) führt; die Beschriftung sagt es.
  readonly outside: boolean;
}

// Felder in der Reihenfolge der Kategorie. Welche Variante zu welcher Größe gehört, sagt die Pflege-Lesung; fehlt sie
// (älterer Server), gilt der gleiche Name. Ohne bekannte Größen bleibt es bei den Preisen des Gerichts.
function priceFields(
  item: ItemSheetProps['item'],
  sizes: readonly { readonly id: string; readonly name: string }[],
  facts: MaintenanceItem | null,
): readonly PriceField[] {
  if (hasNoSizes(item.variants) || sizes.length === 0) {
    return item.variants.map((v) => ({
      key: v.id,
      name: v.name,
      sizeId: null,
      variant: { id: v.id, price_cents: v.price_cents },
      outside: false,
    }));
  }
  const sizeOf = new Map((facts?.sizes ?? []).map((s) => [s.variant_id, s.size_id]));
  const matched = new Set<string>();
  const fields: PriceField[] = sizes.map((size) => {
    const variant = item.variants.find((v) =>
      // Nur ohne Zuordnung aus der Pflege-Lesung (noch nicht da) hilft der gleiche Name.
      facts?.sizes === undefined ? v.name === size.name : sizeOf.get(v.id) === size.id,
    );
    if (variant !== undefined) matched.add(variant.id);
    // Der Schlüssel bleibt der des Preises, solange es ihn gibt: Kommen die Größen erst nach dem Öffnen, passt der
    // Entwurf weiter zu seinem Feld.
    return {
      key: variant === undefined ? `size:${size.id}` : variant.id,
      name: size.name,
      sizeId: size.id,
      variant: variant === undefined ? null : { id: variant.id, price_cents: variant.price_cents },
      outside: false,
    };
  });
  // Ein Preis ohne bekannte Größe der Kategorie bleibt sichtbar und änderbar; kennt die Pflege-Lesung seine Größe, lässt
  // er sich wie jeder andere leeren und damit entfernen.
  for (const v of item.variants) {
    if (matched.has(v.id)) continue;
    fields.push({
      key: v.id,
      name: v.name,
      sizeId: sizeOf.get(v.id) ?? null,
      variant: { id: v.id, price_cents: v.price_cents },
      outside: true,
    });
  }
  return fields;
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
  onChoice,
  choiceSources,
  draft: kept,
  onDraft,
  initialFailure,
  ...sheet
}: ItemSheetProps) {
  const { item, blockedReason, anyBusy, onBlocked } = sheet;
  const baseId = useId();
  const categorySizes = categories.find((c) => c.id === categoryId)?.sizes ?? [];
  const fields = priceFields(item, categorySizes, facts);
  const nameId = `${baseId}-name`;
  const numberId = `${baseId}-no`;
  const guard = useSheetTapGuard();
  const stored = standOf(facts);
  const [draft, setDraft] = useState<ItemDraft>(
    () =>
      kept ?? {
        prices: Object.fromEntries(
          fields.map((f) => [
            f.key,
            f.variant === null ? '' : euroInputText(f.variant.price_cents),
          ]),
        ),
        fresh: {},
        name: item.name,
        number: item.item_number ?? '',
        categoryId,
        extras: {},
        legal: stored,
      },
  );
  const [priceErrors, setPriceErrors] = useState<ReadonlySet<string>>(new Set());
  const [freshErrors, setFreshErrors] = useState<ReadonlySet<string>>(new Set());
  const [extraErrors, setExtraErrors] = useState<ReadonlySet<string>>(new Set());
  const [extrasOpen, setExtrasOpen] = useState(Object.keys(draft.extras).length > 0);
  // Ein Formular der Extras oder eine Zutat ist offen: Dann gibt es kein eigenes „Speichern“ des Blatts.
  const [extraFormOpen, setExtraFormOpen] = useState(false);
  const [ingredientOpen, setIngredientOpen] = useState(false);
  const extraEscapeRef = useRef<() => boolean>(() => false);
  const [choicesOpen, setChoicesOpen] = useState(false);
  const [choiceFormOpen, setChoiceFormOpen] = useState(false);
  const choiceEscapeRef = useRef<() => boolean>(() => false);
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
  const priceId = (key: string) => `${baseId}-${key}`;
  const freshId = (optionId: string, sizeId: string) => `${baseId}-f-${optionId}-${sizeId}`;
  const extraId = (optionId: string, variantId: string) => `${baseId}-x-${optionId}-${variantId}`;
  const { onDraftChange } = sheet;
  const sectionFormOpen = extraFormOpen || choiceFormOpen;
  const anyDraftOpen = sectionFormOpen || ingredientOpen;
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
    const added: SetMenuItemSizePriceBody[] = [];
    const removed: string[] = [];
    const wrongFresh = new Set<string>();
    let firstFresh: string | null = null;
    let kept = 0;
    for (const field of fields) {
      // Ein Feld ohne Eintrag im Entwurf (kam nach dem Öffnen dazu) ist unverändert.
      const typed = draft.prices[field.key];
      const text = (
        typed ?? (field.variant === null ? '' : euroInputText(field.variant.price_cents))
      ).trim();
      // Bei Größen der Kategorie heißt leer: in dieser Größe nicht bestellbar.
      if (text === '' && field.sizeId !== null) {
        if (field.variant !== null) removed.push(field.sizeId);
        continue;
      }
      const cents = parseEuroInput(text);
      if (cents === null) {
        invalid.add(field.key);
        continue;
      }
      kept += 1;
      if (field.variant !== null) {
        if (cents !== field.variant.price_cents) {
          prices.push({ variant_id: field.variant.id, price_cents: cents });
        }
        continue;
      }
      if (field.sizeId === null) continue;
      const surcharges: { option_id: string; surcharge_cents: Cents }[] = [];
      for (const option of item.options) {
        const key = freshKey(option.id, field.sizeId);
        const value = parseEuroInput(draft.fresh[key] ?? '');
        if (value === null) {
          wrongFresh.add(key);
          firstFresh ??= freshId(option.id, field.sizeId);
        } else {
          surcharges.push({ option_id: option.id, surcharge_cents: value });
        }
      }
      added.push({ size_id: field.sizeId, price_cents: cents, surcharges });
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
    setFreshErrors(wrongFresh);
    setExtraErrors(wrongExtras);
    setNameError(name === '' ? NAME_ERROR : null);
    setFailure(null);
    const firstPrice = fields.find((f) => invalid.has(f.key));
    if (firstPrice !== undefined) {
      setFocusKey(priceId(firstPrice.key));
      return null;
    }
    if (firstFresh !== null) {
      setFocusKey(firstFresh);
      return null;
    }
    if (kept === 0) {
      setFailure({ field: 'prices', text: LAST_PRICE });
      const first = fields[0];
      if (first !== undefined) setFocusKey(priceId(first.key));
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
      added,
      removed,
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
    const first = fields[0];
    if (result.field === 'prices' && first !== undefined) setFocusKey(priceId(first.key));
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
  // „Mindestens ein Preis“ gehört zu allen Preisfeldern; es hängt an jedem, die Gruppe zeigt es einmal.
  const pricesError = failure?.field === 'prices' ? failure.text : null;
  const pricesErrorId = `${baseId}-prices-err`;

  const sized = fields.some((f) => f.sizeId !== null);
  const fresh = fields.filter(
    (f) =>
      f.sizeId !== null &&
      f.variant === null &&
      (draft.prices[f.key] ?? '').trim() !== '' &&
      item.options.length > 0,
  );
  const prices = (
    <div className="sheet__group">
      <h3>{single ? 'Preis' : 'Preis je Größe'}</h3>
      <div className="sheet__row">
        {fields.map((field) => {
          const id = priceId(field.key);
          const wrong = priceErrors.has(field.key);
          const describedBy = [
            wrong ? `${id}-err` : null,
            pricesError === null ? null : pricesErrorId,
          ]
            .filter((part) => part !== null)
            .join(' ');
          return (
            <div className="field" key={field.key}>
              <label className="field__label" htmlFor={id}>
                {priceLabel(
                  field.outside ? `${field.name} (nicht mehr in der Kategorie)` : field.name,
                  single,
                )}
              </label>
              <input
                className="field__input"
                id={id}
                type="text"
                inputMode="decimal"
                enterKeyHint="done"
                autoComplete="off"
                value={
                  draft.prices[field.key] ??
                  (field.variant === null ? '' : euroInputText(field.variant.price_cents))
                }
                aria-invalid={wrong || pricesError !== null ? true : undefined}
                aria-describedby={describedBy === '' ? undefined : describedBy}
                onChange={(event) =>
                  change({ prices: { ...draft.prices, [field.key]: event.target.value } })
                }
                onKeyDown={onFieldKey}
              />
              {wrong ? fieldError(id, AMOUNT_ERROR) : null}
            </div>
          );
        })}
      </div>
      {fresh.map((field) => {
        const sizeId = field.sizeId ?? '';
        const titleId = `${baseId}-fresh-${sizeId}`;
        return (
          <div className="sheet__group" role="group" aria-labelledby={titleId} key={sizeId}>
            <h4 id={titleId}>{`Aufpreise ${field.name}`}</h4>
            <div className="sheet__row">
              {item.options.map((option) => {
                const key = freshKey(option.id, sizeId);
                const id = freshId(option.id, sizeId);
                const wrong = freshErrors.has(key);
                return (
                  <div className="field" key={option.id}>
                    <label className="field__label" htmlFor={id}>
                      {`${option.name} in €`}
                    </label>
                    <input
                      className="field__input"
                      id={id}
                      type="text"
                      inputMode="decimal"
                      enterKeyHint="done"
                      autoComplete="off"
                      value={draft.fresh[key] ?? ''}
                      aria-invalid={wrong ? true : undefined}
                      aria-describedby={wrong ? `${id}-err` : undefined}
                      onChange={(event) => {
                        change({ fresh: { ...draft.fresh, [key]: event.target.value } });
                        // Wer tippt, korrigiert: Die Meldung am Feld geht, geprüft wird beim Speichern.
                        if (wrong) {
                          setFreshErrors((current) => {
                            const next = new Set(current);
                            next.delete(key);
                            return next;
                          });
                        }
                      }}
                      onKeyDown={onFieldKey}
                    />
                    {wrong ? fieldError(id, SURCHARGE_ERROR) : null}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
      {pricesError === null ? null : (
        <p className="field__error" id={pricesErrorId} role="alert">
          {pricesError}
        </p>
      )}
      <p className="panel__hint">
        {sized ? 'Leer heißt: in dieser Größe nicht bestellbar. ' : ''}Gilt ab dem Speichern.
        Aufgenommene Bestellungen behalten ihren Preis.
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
      otherFormWhy={ingredientOpen ? DRAFT_WHY : choiceFormOpen ? CHOICE_FORM_WHY : null}
    />
  );

  const choicesSection = (
    <ChoicesSection
      item={item}
      sources={choiceSources}
      open={choicesOpen}
      onToggle={setChoicesOpen}
      blockedReason={blockedReason}
      anyBusy={anyBusy || saving}
      guard={guard}
      onBlocked={onBlocked}
      onChoice={onChoice}
      onFormChange={setChoiceFormOpen}
      escapeRef={choiceEscapeRef}
      otherFormWhy={ingredientOpen ? DRAFT_WHY : extraFormOpen ? EXTRA_FORM_WHY : null}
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
        why={
          blockedReason ??
          (anyBusy
            ? BUSY_WHY
            : extraFormOpen
              ? EXTRA_FORM_WHY
              : choiceFormOpen
                ? CHOICE_FORM_WHY
                : null)
        }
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
      onEscape={() => extraEscapeRef.current() || choiceEscapeRef.current()}
      otherFormWhy={extraFormOpen ? EXTRA_FORM_WHY : choiceFormOpen ? CHOICE_FORM_WHY : null}
      guard={guard}
      before={
        <>
          {prices}
          {details}
          {extrasSection}
          {choicesSection}
        </>
      }
      after={
        <>
          {legal}
          {archive}
        </>
      }
      actions={sectionFormOpen ? undefined : actions}
    />
  );
}
