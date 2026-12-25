import {
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
} from 'react';
import {
  MAX_ITEM_NUMBER_LENGTH,
  MAX_MENU_ITEM_NAME_LENGTH,
  type Cents,
  type ChangeMenuItemDetailsBody,
  type ChangeMenuItemLegalBody,
  type MaintenanceCategory,
  type MaintenanceItem,
  type SetMenuItemSizePriceBody,
} from '@fluvo/schemas';
import { DisclosureIcon } from '../icons';
import {
  describedByOf,
  SheetReasonScope,
  useWriteLock,
  useWriteLockReasonId,
} from '../operator/write-lock';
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
import { ItemLegalSection } from './ItemLegalSection';
import { inListOrder, legalChangeLines, sameAllergens, type LegalStand } from './legal-text';
import { AMOUNT_ERROR, BUSY_WHY, hasNoSizes, priceLabel } from './menu-text';
import { formatCents } from '../orders/format';

// Blatt eines Gerichts (Prototyp inhaber-speisekarte, ADR 0054): Preis je Größe der Kategorie (leer heißt: in dieser
// Größe nicht bestellbar; eine neue Größe braucht die Aufpreise der Extras), Name, Nummer und Kategorie, Extras mit
// Aufpreis je Größe, die Pflicht-Auswahl (ADR 0055), die Zutaten, Allergene und Steuersatz und „Von der Karte nehmen“.
// Beträge werden hier nur vom Text in Cent gewandelt; ob etwas gilt, sagt der Server, und was danach dasteht, kommt aus
// der Karte (Regel 5). Geschickt wird nur, was sich geändert hat; Allergene und Steuersatz erst nach der Warnung, die
// der Aufrufer zeigt.
//
// ADR 0054 Nachtrag: Ein Einheitspreis in einer Kategorie mit Größen kann Preis einer Größe werden („Preis gilt für“).
// Beim Wechsel der Kategorie gelten bis dahin die alten Preise (die Felder stehen fest); was dabei wegfiele, nennt der
// Server, und das Blatt fragt genau das nach. Welche Größe wohin gehört, entscheidet nur der Server.

export const ARCHIVE_ASK_KEY = 'archive-ask';
export const SAVE_KEY = 'item-save';
const NAME_ERROR = 'Bitte einen Namen eingeben.';
const SURCHARGE_ERROR = 'Bitte den Aufpreis eingeben, auch 0,00.';
export const LAST_PRICE =
  'Mindestens ein Preis muss bleiben. Zum Ausblenden „Von der Karte nehmen“.';
export const MOVE_CONFIRM_KEY = 'move-confirm';
const PRICES_FIRST = 'Erst die geänderten Preise speichern oder zurücksetzen.';
const QUESTION_FIRST = 'Erst die Rückfrage beantworten.';
const MORE_DROPPED = 'Inzwischen fällt mehr weg. Bitte prüfen.';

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
  // Einheitspreis in einer Kategorie mit Größen: die Größe, deren Preis er werden soll; `null`: Er gilt weiter für alle.
  readonly priceSize: string | null;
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
  // Der Einheitspreis wird Preis dieser Größe.
  readonly assign: string | null;
  readonly extras: readonly ExtraPriceChange[];
  readonly legal: {
    readonly body: ChangeMenuItemLegalBody;
    readonly lines: readonly string[];
  } | null;
}

// Eine Ablehnung des Servers, die das Blatt zeigt: an der Nummer oder unten am Speichern.
// `prices`: an der Preisgruppe (kein Preis bliebe), `number`: am Feld der Nummer, `form`: über „Speichern“, `move`: beim
// Wechsel in diese Kategorie fielen diese Preise weg (vom Server genannt); das Blatt fragt nach.
export type SaveFailure =
  | { readonly field: 'number' | 'prices' | 'form'; readonly text: string }
  | {
      readonly field: 'move';
      readonly categoryId: string;
      readonly dropped: readonly string[];
    };

export interface ItemSheetProps extends Omit<IngredientsSheetProps, 'dirty'> {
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

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die das Gericht oberhalb des Dialogs
// (`IngredientsSheet`) ausrechnet.
export function ItemSheet(props: ItemSheetProps) {
  return (
    <SheetReasonScope>
      <ItemSheetBody {...props} />
    </SheetReasonScope>
  );
}

// Etwas im Blatt ist geändert und wird nicht gerade gespeichert. `opened`: der Entwurf beim Öffnen; hat ihn seitdem
// niemand angefasst, gibt es nichts zu verlieren, auch wenn ein anderes Gerät das Gericht inzwischen geändert hat.
// `others`: was das Blatt schon selbst berechnet hat.
function isUnsaved(
  saving: boolean,
  opened: { readonly draft: ItemDraft; readonly untouched: boolean },
  draft: ItemDraft,
  item: ItemSheetProps['item'],
  others: readonly boolean[],
): boolean {
  if (saving || (opened.untouched && draft === opened.draft)) return false;
  const numberChanged = draft.number !== (item.item_number ?? '');
  return draft.name !== item.name || numberChanged || others.includes(true);
}

function ItemSheetBody({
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
        priceSize: null,
        extras: {},
        legal: stored,
      },
  );
  const [opened] = useState({ draft, untouched: kept === null });
  const [priceErrors, setPriceErrors] = useState<ReadonlySet<string>>(new Set());
  const [freshErrors, setFreshErrors] = useState<ReadonlySet<string>>(new Set());
  const [extraErrors, setExtraErrors] = useState<ReadonlySet<string>>(new Set());
  const [extrasOpen, setExtrasOpen] = useState(Object.keys(draft.extras).length > 0);
  // Ein Formular der Extras oder eine Zutat ist offen: Dann gibt es kein eigenes „Speichern“ des Blatts.
  const [extraFormOpen, setExtraFormOpen] = useState(false);
  const [ingredientOpen, setIngredientOpen] = useState(false);
  const [choicesOpen, setChoicesOpen] = useState(false);
  const [choiceFormOpen, setChoiceFormOpen] = useState(false);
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
  // Wohin der Fokus nach dem nächsten Zeichnen soll: Ein Feld in einem zugeklappten Abschnitt ist erst dann da. Eine ID
  // oder ein `data-focus-key`. `guarded`: Der Wunsch kommt aus einer Antwort; er gilt nur, wenn der Fokus noch im Blatt
  // oder auf dem Dokument liegt.
  const focusRef = useRef<{ readonly id: string; readonly guarded: boolean } | null>(
    initialFailure?.field === 'number'
      ? { id: numberId, guarded: false }
      : initialFailure?.field === 'move'
        ? { id: MOVE_CONFIRM_KEY, guarded: true }
        : null,
  );
  const setFocusKey = (id: string) => {
    focusRef.current = { id, guarded: false };
  };
  const focusAfter = (id: string) => {
    focusRef.current = { id, guarded: true };
  };
  const single = hasNoSizes(item.variants);
  // Die Kategorie wechselt: Bis dahin gelten die Preise der alten Größen, ändern geht erst danach.
  // Die gewählte Zielkategorie gibt es nach einem Neuladen nicht mehr: Dann gilt wieder die eigene Kategorie (der
  // Wechsel samt Rückfrage ist weg). Nicht, solange die eigene Antwort aussteht.
  const chosenGone =
    draft.categoryId !== null &&
    draft.categoryId !== categoryId &&
    categories.length > 0 &&
    !categories.some((c) => c.id === draft.categoryId) &&
    !saving;
  const chosenCategoryId = chosenGone ? categoryId : draft.categoryId;
  const moving = chosenCategoryId !== null && chosenCategoryId !== categoryId;
  // Im Betreiber-Zugriff (ADR 0075) ohne Befugnis zeigt das Blatt nur, was gespeichert ist: Die Felder nehmen nichts an
  // und verweisen auf den Grund im Kopf des Blatts.
  const writeLock = useWriteLock('menu');
  const readOnly = writeLock !== null;
  const lockId = useWriteLockReasonId(writeLock);
  const targetName = categories.find((c) => c.id === chosenCategoryId)?.name ?? '';
  const moveLockId = `${baseId}-move-lock`;
  const chipId = (id: string) => `${baseId}-cat-${id}`;
  // Die Rückfrage gilt nur für die Kategorie, für die der Server sie gestellt hat.
  const question =
    failure?.field === 'move' && failure.categoryId === chosenCategoryId ? failure : null;
  // Nach einer Bestätigung nannte der Server eine andere Liste: Die Rückfrage sagt es.
  const [moreDropped, setMoreDropped] = useState(false);
  // Preise und Kategorie ändern sich nie im selben Speichern: Weicht ein Preis, „Preis gilt für“ oder ein Aufpreis vom
  // gespeicherten Stand ab, ist der Wechsel gesperrt; ist ein Wechsel gewählt, stehen Preise und Aufpreise fest.
  const storedPriceText = (field: PriceField) =>
    field.variant === null ? '' : euroInputText(field.variant.price_cents);
  const pricesDirty =
    fields.some(
      (field) =>
        (draft.prices[field.key] ?? storedPriceText(field)).trim() !== storedPriceText(field),
    ) ||
    draft.priceSize !== null ||
    item.options.some((option) =>
      item.variants.some(
        (variant) =>
          extraPriceText(item, draft.extras, option.id, variant.id).trim() !==
          extraPriceText(item, {}, option.id, variant.id),
      ),
    );
  const categoryLockedWhy =
    question !== null ? QUESTION_FIRST : !moving && pricesDirty ? PRICES_FIRST : null;
  // Die zuletzt bekannte Zielkategorie, für die Ansage, wenn sie verschwindet.
  const lastTargetRef = useRef<string>('');
  const draftTargetName = categories.find((c) => c.id === draft.categoryId)?.name ?? '';
  useEffect(() => {
    if (draftTargetName !== '') lastTargetRef.current = draftTargetName;
  });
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

  // Im Layout-Effekt: Ein `useEffect` eines früheren Zeichnens kann beim Tipp noch ausstehen und verbrauchte das Ziel,
  // bevor es dasteht.
  useLayoutEffect(() => {
    const wish = focusRef.current;
    if (wish === null) return;
    focusRef.current = null;
    const active = document.activeElement;
    if (
      wish.guarded &&
      active !== null &&
      active !== document.body &&
      active.closest('[role="dialog"]') === null
    ) {
      return;
    }
    const target =
      document.getElementById(wish.id) ??
      document.querySelector<HTMLElement>(`[data-focus-key="${CSS.escape(wish.id)}"]`);
    target?.focus();
  });

  const change = (next: Partial<ItemDraft>) => {
    const merged = { ...draft, ...next };
    setDraft(merged);
    onDraft(merged);
    setFailure(null);
    setMoreDropped(false);
  };

  // Einmal ansagen, dass die gewählte Zielkategorie fehlt; der Fokus geht auf die eigene, wenn er im Blatt lag.
  const goneAnnouncedRef = useRef<string | null>(null);
  useEffect(() => {
    if (!chosenGone || categoryId === null || goneAnnouncedRef.current === draft.categoryId) return;
    goneAnnouncedRef.current = draft.categoryId;
    onBlocked(`${lastTargetRef.current} gibt es nicht mehr.`);
    const active = document.activeElement;
    if (active === null || active === document.body || active.closest('[role="dialog"]') !== null) {
      document.getElementById(chipId(categoryId))?.focus();
    }
  });

  // `confirmed`: die Preise, die beim Wechsel der Kategorie wegfallen dürfen (aus der Rückfrage des Servers).
  const plan = (confirmed?: readonly string[]): ItemPlan | null => {
    const name = draft.name.trim();
    const invalid = new Set<string>();
    const prices: PriceChange[] = [];
    const added: SetMenuItemSizePriceBody[] = [];
    const removed: string[] = [];
    const wrongFresh = new Set<string>();
    let firstFresh: string | null = null;
    let kept = 0;
    // Beim Wechsel der Kategorie stehen die Preise fest; geschickt wird nur der Wechsel.
    for (const field of moving ? [] : fields) {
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
    // Die Bestätigung der Rückfrage lässt sie stehen, bis die Antwort da ist.
    if (confirmed === undefined) setFailure(null);
    const firstPrice = fields.find((f) => invalid.has(f.key));
    if (firstPrice !== undefined) {
      setFocusKey(priceId(firstPrice.key));
      return null;
    }
    if (firstFresh !== null) {
      setFocusKey(firstFresh);
      return null;
    }
    if (kept === 0 && !moving) {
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
      ...(chosenCategoryId === null || !moving
        ? {}
        : { category_id: chosenCategoryId, dropped_variant_ids: [...(confirmed ?? [])] }),
    };
    const assign =
      !moving &&
      single &&
      draft.priceSize !== null &&
      categorySizes.some((size) => size.id === draft.priceSize)
        ? draft.priceSize
        : null;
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
      assign,
      extras,
      legal,
    };
  };

  const save = async (confirmed?: readonly string[]) => {
    if (saveLocked !== null) {
      onBlocked(saveLocked);
      return;
    }
    const next = plan(confirmed);
    if (next === null) return;
    const result = await onSave(next);
    if (result === null) return;
    setFailure(result);
    setMoreDropped(
      result.field === 'move' &&
        confirmed !== undefined &&
        (result.dropped.length !== confirmed.length ||
          result.dropped.some((id) => !confirmed.includes(id))),
    );
    if (result.field === 'move') {
      setDetailsOpen(true);
      focusAfter(MOVE_CONFIRM_KEY);
      return;
    }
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
          const describedBy = describedByOf(
            wrong ? `${id}-err` : null,
            pricesError === null ? null : pricesErrorId,
            moving ? moveLockId : null,
            lockId,
          );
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
                aria-describedby={describedBy}
                readOnly={moving || readOnly}
                aria-readonly={moving ? true : undefined}
                onChange={(event) => {
                  if (!moving) {
                    change({ prices: { ...draft.prices, [field.key]: event.target.value } });
                  }
                }}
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
                      readOnly={readOnly}
                      aria-invalid={wrong ? true : undefined}
                      aria-describedby={describedByOf(wrong ? `${id}-err` : null, lockId)}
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
      {moving ? (
        <p className="panel__hint" id={moveLockId}>
          {`Die Preise ändern sich erst nach dem Wechsel nach ${targetName}.`}
        </p>
      ) : null}
      <p className="panel__hint">
        {sized ? 'Leer heißt: in dieser Größe nicht bestellbar. ' : ''}Gilt ab dem Speichern.
        Aufgenommene Bestellungen behalten ihren Preis.
      </p>
    </div>
  );

  // Einheitspreis in einer Kategorie mit Größen: Er kann Preis einer ihrer Größen werden.
  const chosenSize = categorySizes.find((size) => size.id === draft.priceSize) ?? null;
  const priceSize =
    single && !moving && categorySizes.length > 0 ? (
      <ChoiceChips
        title="Preis gilt für"
        permission="menu"
        options={[
          { id: '', label: 'Alle Größen' },
          ...categorySizes.map((size) => ({ id: size.id, label: size.name })),
        ]}
        isOn={(id) => id === (chosenSize?.id ?? '')}
        onPick={(id) => change({ priceSize: id === '' ? null : id })}
        lockedWhy={saving ? BUSY_WHY : null}
        onBlocked={onBlocked}
        hint={
          <p className="panel__hint">
            {chosenSize === null
              ? 'Ein Preis für alle Größen. Für Preise je Größe hier eine Größe wählen.'
              : `Gilt dann nur für ${chosenSize.name}. Die anderen Größen sind erst bestellbar, wenn sie einen Preis haben.`}
          </p>
        }
      />
    ) : null;

  const questionTitleId = `${baseId}-move-title`;
  const questionHintId = `${baseId}-move-hint`;
  const moveQuestion =
    question === null ? null : (
      <div
        className="ingform"
        role="group"
        aria-labelledby={questionTitleId}
        aria-describedby={questionHintId}
      >
        <p className="form__title" id={questionTitleId}>
          {`Nach ${targetName} wechseln?`}
        </p>
        {moreDropped ? (
          <p className="blocked" role="alert">
            {MORE_DROPPED}
          </p>
        ) : null}
        <ul className="consequences">
          {item.variants
            .filter((v) => !question.dropped.includes(v.id))
            .map((v) => (
              <li key={v.id}>{`Geht mit: ${v.name}, ${formatCents(v.price_cents)}`}</li>
            ))}
          {item.variants
            .filter((v) => question.dropped.includes(v.id))
            .map((v) => (
              <li key={v.id}>{`Fällt weg: ${v.name}, ${formatCents(v.price_cents)}`}</li>
            ))}
        </ul>
        <p className="panel__hint" id={questionHintId}>
          {`${targetName} hat dafür keine Größe. ${
            question.dropped.length === 1
              ? 'Der Preis wird entfernt; aufgenommene Bestellungen behalten ihn.'
              : 'Die Preise werden entfernt; aufgenommene Bestellungen behalten sie.'
          }`}
        </p>
        <div className="ingform__acts">
          <ActButton
            label={
              question.dropped.length === 1
                ? 'Wechseln, Preis entfernen'
                : 'Wechseln, Preise entfernen'
            }
            kind="primary"
            why={saveLocked}
            busy={saving}
            focusKey={MOVE_CONFIRM_KEY}
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => void save(question.dropped)}
          />
          <ActButton
            label="Abbrechen"
            why={saving ? BUSY_WHY : null}
            focusKey="move-cancel"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => {
              if (categoryId === null) return;
              change({ categoryId });
              setFocusKey(chipId(categoryId));
            }}
          />
        </div>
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
            readOnly={readOnly}
            aria-invalid={nameError === null ? undefined : true}
            aria-describedby={describedByOf(nameError === null ? null : `${nameId}-err`, lockId)}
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
            readOnly={readOnly}
            aria-invalid={numberError === null ? undefined : true}
            aria-describedby={describedByOf(
              numberError === null ? null : `${numberId}-err`,
              lockId,
            )}
            onChange={(event) => change({ number: event.target.value })}
            onKeyDown={onFieldKey}
          />
          {fieldError(numberId, numberError)}
        </div>
        {categories.length === 0 ? null : (
          <ChoiceChips
            title="Kategorie"
            permission="menu"
            options={categories.map((c) => ({ id: c.id, label: c.name }))}
            isOn={(id) => id === chosenCategoryId}
            onPick={(id) => {
              if (!saving) change({ categoryId: id });
            }}
            idOf={chipId}
            lockedWhy={categoryLockedWhy}
            onBlocked={onBlocked}
          />
        )}
        {moveQuestion}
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
      onFieldKey={onFieldKey}
      fieldIdOf={extraId}
      otherFormWhy={ingredientOpen ? DRAFT_WHY : choiceFormOpen ? CHOICE_FORM_WHY : null}
      surchargesLocked={moving || readOnly}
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
      otherFormWhy={ingredientOpen ? DRAFT_WHY : extraFormOpen ? EXTRA_FORM_WHY : null}
    />
  );

  const legal = (
    <ItemLegalSection
      open={legalOpen}
      onToggle={setLegalOpen}
      stand={chosen}
      onChange={(stand) => change({ legal: stand })}
      onBlocked={onBlocked}
    />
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
      dirty={isUnsaved(saving, opened, draft, item, [moving, pricesDirty, legalChanged])}
      otherFormWhy={extraFormOpen ? EXTRA_FORM_WHY : choiceFormOpen ? CHOICE_FORM_WHY : null}
      guard={guard}
      before={
        <>
          {prices}
          {priceSize}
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
      actions={sectionFormOpen || question !== null ? undefined : actions}
    />
  );
}
