import {
  useEffect,
  useId,
  useRef,
  useState,
  type ComponentProps,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import type {
  ArchivedMenuItem,
  Cents,
  SetMenuItemSinglePriceBody,
  SetMenuItemSizePriceBody,
} from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { parseEuroInput } from '../new-order/money-input';
import { useSheetTapGuard } from '../new-order/use-sheet-tap-guard';
import { ActButton } from './ActButton';
import { AMOUNT_ERROR, BUSY_WHY, priceLabel } from './menu-text';
import { BlockedLine, SheetReasonScope } from '../operator/write-lock';
import { SheetHeadRow } from '../SheetHead';

// Blatt „Preis eintragen“ eines von der Karte genommenen Gerichts ohne Preis (Prototyp inhaber-speisekarte, ADR 0054
// Nachtrag): je Größe seiner Kategorie ein Preis (leer heißt: in dieser Größe nicht bestellbar) oder, ohne Größen, ein
// Preis, dazu je Preis die Aufpreise seiner aktiven Extras; danach kommt es zurück auf die Karte. Beträge werden hier nur
// vom Text in Cent gewandelt; ob etwas gilt, sagt der Server. Während des Sendens bleibt alles stehen, auch „Zurück“:
// Das Ergebnis gilt für genau das Gesendete.

const SURCHARGE_ERROR = 'Bitte den Aufpreis eingeben, auch 0,00.';
const PRICE_REQUIRED = 'Bitte mindestens einen Preis eintragen.';
// Schlüssel des einen Preisfelds einer Kategorie ohne Größen.
const SINGLE = 'single';

export type ArchivedPricePlan =
  | { readonly kind: 'sizes'; readonly prices: readonly SetMenuItemSizePriceBody[] }
  | { readonly kind: 'single'; readonly body: SetMenuItemSinglePriceBody };

// Der Grund der Sperre im Kopf gilt für das ganze Blatt, auch für die Verweise, die der Rumpf ausrechnet.
export function ArchivedPriceSheet(props: ComponentProps<typeof ArchivedPriceSheetBody>) {
  return (
    <SheetReasonScope>
      <ArchivedPriceSheetBody {...props} />
    </SheetReasonScope>
  );
}

function ArchivedPriceSheetBody({
  item,
  sizes,
  why,
  sending,
  said,
  onSave,
  onClose,
  onBlocked,
}: {
  readonly item: ArchivedMenuItem;
  // Größen der Kategorie des Gerichts; leer heißt: ein Preis für alles.
  readonly sizes: readonly { readonly id: string; readonly name: string }[];
  readonly why: string | null;
  readonly sending: boolean;
  readonly said: { readonly id: number; readonly text: string } | null;
  // Die Meldung einer Ablehnung, die das Blatt zeigt; `null`: erledigt oder anderswo angesagt.
  readonly onSave: (plan: ArchivedPricePlan) => Promise<string | null>;
  readonly onClose: () => void;
  readonly onBlocked: (why: string) => void;
}) {
  const baseId = useId();
  const titleId = `${baseId}-title`;
  const guard = useSheetTapGuard();
  const options = item.options ?? [];
  const fields = sizes.length === 0 ? [{ id: SINGLE, name: '' }] : sizes;
  const single = sizes.length === 0;
  const [prices, setPrices] = useState<Readonly<Record<string, string>>>({});
  const [extras, setExtras] = useState<Readonly<Record<string, string>>>({});
  const [errors, setErrors] = useState<Readonly<Record<string, string>>>({});
  const [failure, setFailure] = useState<string | null>(null);
  const focusRef = useRef<string | null>(null);
  const priceId = (key: string) => `${baseId}-p-${key}`;
  const extraKey = (optionId: string, sizeKey: string) => `${optionId}|${sizeKey}`;
  const extraId = (optionId: string, sizeKey: string) => `${baseId}-x-${optionId}-${sizeKey}`;
  const locked = why ?? (sending ? BUSY_WHY : null);
  const onCloseRef = useRef(onClose);
  const sendingRef = useRef(sending);
  useEffect(() => {
    onCloseRef.current = onClose;
    sendingRef.current = sending;
  });

  useEffect(() => {
    const first = fields[0];
    if (first !== undefined) document.getElementById(priceId(first.id))?.focus();
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !sendingRef.current) onCloseRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
    // Nur beim Öffnen: der Erstfokus und der eine Tastatur-Abgriff des Blatts.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useEffect(() => {
    const id = focusRef.current;
    if (id === null) return;
    focusRef.current = null;
    document.getElementById(id)?.focus();
  });

  const filled = fields.filter((f) => (prices[f.id] ?? '').trim() !== '');

  const plan = (): ArchivedPricePlan | null => {
    const next: Record<string, string> = {};
    let firstWrong: string | null = null;
    const bodies: {
      sizeId: string;
      cents: Cents;
      surcharges: { option_id: string; surcharge_cents: Cents }[];
    }[] = [];
    for (const field of filled) {
      const cents = parseEuroInput(prices[field.id] ?? '');
      if (cents === null) {
        next[field.id] = AMOUNT_ERROR;
        firstWrong ??= priceId(field.id);
        continue;
      }
      const surcharges: { option_id: string; surcharge_cents: Cents }[] = [];
      for (const option of options) {
        const key = extraKey(option.id, field.id);
        const value = parseEuroInput(extras[key] ?? '');
        if (value === null) {
          next[key] = SURCHARGE_ERROR;
          firstWrong ??= extraId(option.id, field.id);
        } else {
          surcharges.push({ option_id: option.id, surcharge_cents: value });
        }
      }
      bodies.push({ sizeId: field.id, cents, surcharges });
    }
    setErrors(next);
    setFailure(filled.length === 0 ? PRICE_REQUIRED : null);
    if (filled.length === 0) {
      const first = fields[0];
      if (first !== undefined) focusRef.current = priceId(first.id);
      return null;
    }
    if (firstWrong !== null) {
      focusRef.current = firstWrong;
      return null;
    }
    const only = bodies[0];
    if (single && only !== undefined) {
      return { kind: 'single', body: { price_cents: only.cents, surcharges: only.surcharges } };
    }
    return {
      kind: 'sizes',
      prices: bodies.map((b) => ({
        size_id: b.sizeId,
        price_cents: b.cents,
        surcharges: b.surcharges,
      })),
    };
  };

  const save = async () => {
    if (locked !== null) {
      onBlocked(locked);
      return;
    }
    const next = plan();
    if (next === null) return;
    const result = await onSave(next);
    if (result !== null) setFailure(result);
  };

  const onFieldKey = (event: ReactKeyboardEvent<HTMLInputElement>) => {
    if (event.key !== 'Enter') return;
    event.preventDefault();
    void save();
  };

  const close = (event: MouseEvent) => {
    if (!guard.counts(event)) return;
    if (sending) {
      onBlocked(BUSY_WHY);
      return;
    }
    onClose();
  };

  const amountField = (
    id: string,
    label: string,
    value: string,
    error: string | undefined,
    onChange: (text: string) => void,
  ) => (
    <div className="field" key={id}>
      <label className="field__label" htmlFor={id}>
        {label}
      </label>
      <input
        className="field__input"
        id={id}
        type="text"
        inputMode="decimal"
        enterKeyHint="done"
        autoComplete="off"
        value={value}
        readOnly={sending}
        aria-readonly={sending ? true : undefined}
        aria-invalid={error === undefined ? undefined : true}
        aria-describedby={error === undefined ? undefined : `${id}-err`}
        onChange={(event) => {
          if (!sending) onChange(event.target.value);
        }}
        onKeyDown={onFieldKey}
      />
      {error === undefined ? null : (
        <p className="field__error" id={`${id}-err`} role="alert">
          {error}
        </p>
      )}
    </div>
  );

  const clearError = (key: string) =>
    setErrors((current) => {
      if (current[key] === undefined) return current;
      const next = { ...current };
      delete next[key];
      return next;
    });

  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={guard.onPointerDown}
        onClick={close}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        className="sheet owner-sheet"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
        onPointerDown={guard.onPointerDown}
      >
        <SheetHeadRow>
          <h2 id={titleId}>{`Preis für ${item.name}`}</h2>
          <button
            type="button"
            className="btn sheet__close"
            aria-disabled={sending ? true : undefined}
            onClick={close}
          >
            Zurück
            {sending ? <span className="visually-hidden">. Gesperrt. {BUSY_WHY}</span> : null}
          </button>
        </SheetHeadRow>
        <div className="sheet__body">
          <div className="sheet__group">
            <h3>{single ? 'Preis' : 'Preis je Größe'}</h3>
            <div className="sheet__row">
              {fields.map((field) =>
                amountField(
                  priceId(field.id),
                  priceLabel(field.name, single),
                  prices[field.id] ?? '',
                  errors[field.id],
                  (text) => {
                    setPrices((current) => ({ ...current, [field.id]: text }));
                    setFailure(null);
                    clearError(field.id);
                  },
                ),
              )}
            </div>
            {options.length === 0
              ? null
              : filled.map((field) => {
                  const groupId = `${baseId}-g-${field.id}`;
                  return (
                    <div
                      className="sheet__group"
                      role="group"
                      aria-labelledby={groupId}
                      key={field.id}
                    >
                      <h4 id={groupId}>{single ? 'Aufpreise' : `Aufpreise ${field.name}`}</h4>
                      <div className="sheet__row">
                        {options.map((option) => {
                          const key = extraKey(option.id, field.id);
                          return amountField(
                            extraId(option.id, field.id),
                            `${option.name} in €`,
                            extras[key] ?? '',
                            errors[key],
                            (text) => {
                              setExtras((current) => ({ ...current, [key]: text }));
                              clearError(key);
                            },
                          );
                        })}
                      </div>
                    </div>
                  );
                })}
            <p className="panel__hint">
              {single ? '' : 'Leer heißt: in dieser Größe nicht bestellbar; mindestens ein Preis. '}
              {`Danach ist ${item.name} wieder auf der Karte.`}
            </p>
          </div>
        </div>
        <div className="sheet__actions">
          <BlockedLine why={why} />
          {failure === null ? null : (
            <p className="blocked" role="alert">
              {failure}
            </p>
          )}
          <ActButton
            label="Speichern und zurückholen"
            kind="primary"
            big
            why={locked}
            busy={sending}
            focusKey="archived-price-save"
            counts={guard.counts}
            onBlocked={onBlocked}
            onPress={() => void save()}
          />
        </div>
        <p className="visually-hidden" role="status">
          {said === null ? null : <span key={said.id}>{said.text}</span>}
        </p>
      </div>
    </>
  );
}
