import { useId, useState, type KeyboardEvent as ReactKeyboardEvent } from 'react';
import type { Cents } from '@fluvo/schemas';
import type { ItemCommandOutcome } from '../api/owner-menu';
import { euroInputText, parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import {
  ingredientFailureText,
  IngredientsSheet,
  type IngredientsSheetProps,
} from './IngredientsSheet';
import { AMOUNT_ERROR, BUSY_WHY, hasNoSizes, priceLabel } from './menu-text';

// Blatt eines Gerichts (Prototyp inhaber-speisekarte): Preis je Größe, die Zutaten und „Von der Karte nehmen“. Der
// Preis wird hier nur vom Text in Cent gewandelt; ob er gilt, sagt der Server, und was danach dasteht, kommt aus der
// Karte (Regel 5). Geschickt wird nur, was sich geändert hat.

export const ARCHIVE_ASK_KEY = 'archive-ask';
const SAVE_KEY = 'prices-save';

export interface PriceChange {
  readonly variant_id: string;
  readonly price_cents: Cents;
}

export interface ItemSheetProps extends IngredientsSheetProps {
  // Für dieses Gericht läuft gerade das Speichern der Preise.
  readonly saving: boolean;
  readonly onSavePrices: (changes: readonly PriceChange[]) => Promise<ItemCommandOutcome | null>;
  readonly onAskArchive: () => void;
  // Ungespeicherte Preiseingaben, die das Blatt überdauern sollen (Rückfrage „Von der Karte nehmen?“ und zurück).
  readonly draftTexts: Readonly<Record<string, string>> | null;
  readonly onDraftTexts: (texts: Readonly<Record<string, string>>) => void;
}

export function ItemSheet({
  saving,
  onSavePrices,
  onAskArchive,
  draftTexts,
  onDraftTexts,
  ...sheet
}: ItemSheetProps) {
  const { item, blockedReason, anyBusy, onBlocked } = sheet;
  const baseId = useId();
  const guard = useSheetTapGuard();
  const [texts, setTexts] = useState<Readonly<Record<string, string>>>(
    () =>
      draftTexts ??
      Object.fromEntries(item.variants.map((v) => [v.id, euroInputText(v.price_cents)])),
  );
  const [errors, setErrors] = useState<ReadonlySet<string>>(new Set());
  const [formError, setFormError] = useState<string | null>(null);
  const single = hasNoSizes(item.variants);
  const fieldId = (variantId: string) => `${baseId}-${variantId}`;
  const saveLocked = blockedReason ?? (anyBusy || saving ? BUSY_WHY : null);

  const save = async () => {
    if (saveLocked !== null) {
      onBlocked(saveLocked);
      return;
    }
    const changes: PriceChange[] = [];
    const invalid = new Set<string>();
    for (const variant of item.variants) {
      const cents = parseEuroInput(texts[variant.id] ?? '');
      if (cents === null) invalid.add(variant.id);
      else if (cents !== variant.price_cents) {
        changes.push({ variant_id: variant.id, price_cents: cents });
      }
    }
    setErrors(invalid);
    setFormError(null);
    const first = item.variants.find((v) => invalid.has(v.id));
    if (first !== undefined) {
      document.getElementById(fieldId(first.id))?.focus();
      return;
    }
    const outcome = await onSavePrices(changes);
    if (
      outcome === null ||
      outcome.status === 'ok' ||
      outcome.status === 'session_expired' ||
      outcome.status === 'not_found'
    ) {
      return;
    }
    setFormError(ingredientFailureText(outcome));
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  };

  const prices = (
    <div className="sheet__group">
      <h3>{single ? 'Preis' : 'Preis je Größe'}</h3>
      <div className="sheet__row">
        {item.variants.map((variant) => {
          const id = fieldId(variant.id);
          const wrong = errors.has(variant.id);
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
                value={texts[variant.id] ?? ''}
                aria-invalid={wrong ? true : undefined}
                aria-describedby={wrong ? `${id}-err` : undefined}
                onChange={(event) => {
                  const next = { ...texts, [variant.id]: event.target.value };
                  setTexts(next);
                  onDraftTexts(next);
                  setFormError(null);
                }}
                onKeyDown={onFieldKey}
              />
              {wrong ? (
                <p className="field__error" id={`${id}-err`} role="alert">
                  {AMOUNT_ERROR}
                </p>
              ) : null}
            </div>
          );
        })}
      </div>
      <p className="panel__hint">
        Gilt ab dem Speichern. Aufgenommene Bestellungen behalten ihren Preis.
      </p>
    </div>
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
      {formError === null ? null : (
        <p className="blocked" role="alert">
          {formError}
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
    <IngredientsSheet {...sheet} guard={guard} before={prices} after={archive} actions={actions} />
  );
}
