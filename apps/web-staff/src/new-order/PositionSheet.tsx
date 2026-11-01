import {
  useEffect,
  useId,
  useRef,
  useState,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent,
} from 'react';
import {
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderingMenuVariant,
} from '@fluvo/schemas';
import { keepFocusInside } from '../focus-trap';
import { ChevronIcon, CloseIcon, TrashIcon } from '../icons';
import { formatCents } from '../orders/format';
import { itemLabel } from './MenuPanel';
import type { DraftLine } from './order-draft';
import { useSheetTapGuard } from './use-sheet-tap-guard';

// Positionsblatt (Baustein `PositionSheet`, Prototyp annahme-bestellung `lineSheet`): Extras der
// gewählten Größe und die Positionsnotiz — genau die Felder von `CreateOrderItem`. Angeboten wird nur ein
// Extra mit Aufpreis für diese Größe; der Aufpreis steht aus der Karte da, nur zur Anzeige. Das Blatt
// rechnet nichts: die Summe nennt der Zettel aus der Vorschau des Servers (Regel 5). Ein gewähltes Extra,
// das nicht mehr auf der Karte steht oder für diese Größe keinen Preis hat, steht markiert zum Abwählen
// da (der Server lehnte es sonst ab). Änderungen gelten sofort; „Fertig“, Escape und der Schleier
// schließen. Fokus: beim Öffnen auf der Überschrift; ist nach einer Wahl nichts mehr wählbar, auf dem
// Entfernen-Knopf des eben gewählten Extras; nach dem Entfernen auf dem nächsten Entfernen-Knopf, sonst
// dem vorigen, sonst der Auswahl. Tab kreist im Blatt, die Seite dahinter ist inert. Stücke einzeln und
// „Größe ändern“ folgen in einer eigenen Scheibe; „ohne …“ geht über die Notiz. „Fertig“, „Position
// entfernen“, das Entfernen eines Extras und der Schleier haben den Tipp-Schutz der Blätter
// (`useSheetTapGuard`).

export const ALL_EXTRAS_TEXT = 'Alle Extras gewählt.';
export const EXTRAS_LIMIT_TEXT = `Höchstens ${MAX_POSITION_OPTIONS} Extras je Position.`;
export const GONE_EXTRA_TEXT = 'Extra nicht mehr auf der Karte';

// Platzhalter der Notiz je Kategorie wie im Prototyp: bei Pizza die halbe-halbe-Bestellung.
function notePlaceholder(categoryName: string): string {
  return categoryName.trim().toLowerCase() === 'pizza'
    ? 'z. B. halb Salami, halb Funghi'
    : 'z. B. extra scharf';
}

function surchargeFor(option: OrderingMenuOption, variantId: string): number | null {
  return option.surcharges.find((entry) => entry.variant_id === variantId)?.surcharge_cents ?? null;
}

interface ChosenExtra {
  readonly id: string;
  // `null`: nicht mehr auf der Karte.
  readonly option: OrderingMenuOption | null;
  // `null`: kein Aufpreis für diese Größe (oder nicht mehr auf der Karte).
  readonly surcharge: number | null;
}

type SheetFocus = { readonly remove: string } | 'select' | 'heading';

// Tasten, mit denen eine geschlossene Auswahlliste ihren Wert wechselt, ohne dass gewählt ist: Pfeile,
// Pos1/Ende, Bild auf/ab und Buchstaben (Sprung zum Anfangsbuchstaben). Leertaste und Alt+Pfeil öffnen
// die Liste; dort gilt die Wahl im Popup.
const MOVE_KEYS = new Set(['ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown']);

function movesClosedSelect(event: ReactKeyboardEvent<HTMLSelectElement>): boolean {
  if (event.altKey || event.ctrlKey || event.metaKey) return false;
  return MOVE_KEYS.has(event.key) || (event.key.length === 1 && event.key !== ' ');
}

export function PositionSheet({
  item,
  variant,
  categoryName,
  line,
  onAddOption,
  onRemoveOption,
  onNoteChange,
  onDone,
  onRemove,
}: {
  readonly item: OrderingMenuItem;
  readonly variant: OrderingMenuVariant;
  readonly categoryName: string;
  readonly line: DraftLine;
  // `rest`: Hinweis, wenn danach nichts mehr wählbar ist (für die Ansage), sonst `null`.
  readonly onAddOption: (option: OrderingMenuOption, rest: string | null) => void;
  readonly onRemoveOption: (optionId: string, name: string) => void;
  readonly onNoteChange: (note: string) => void;
  readonly onDone: () => void;
  readonly onRemove: () => void;
}) {
  const titleId = useId();
  const extrasId = useId();
  const extrasHintId = useId();
  const noteId = useId();
  const noteCountId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const pendingFocusRef = useRef<SheetFocus | null>(null);
  // Per Tastatur angesteuert, aber noch nicht gewählt (Enter nimmt es auf); '' = keins.
  const [pending, setPending] = useState('');
  const keyboardMoveRef = useRef(false);
  const onDoneRef = useRef(onDone);
  useEffect(() => {
    onDoneRef.current = onDone;
  }, [onDone]);
  const tapGuard = useSheetTapGuard();
  const onDoneClick = (event: MouseEvent) => {
    if (tapGuard.counts(event)) onDoneRef.current();
  };
  const onRemoveClick = (event: MouseEvent) => {
    if (tapGuard.counts(event)) onRemove();
  };

  useEffect(() => {
    headingRef.current?.focus();
  }, []);

  // Fokus nach einer Wahl oder einem Entfernen, erst wenn die neue Liste gezeichnet ist.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    if (target === 'heading') {
      headingRef.current?.focus();
      return;
    }
    if (target === 'select') {
      (selectRef.current ?? headingRef.current)?.focus();
      return;
    }
    const button = rootRef.current?.querySelector<HTMLElement>(
      `[data-remove-option="${CSS.escape(target.remove)}"]`,
    );
    (button ?? headingRef.current)?.focus();
  });

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      // Eine Kompositionshilfe oder ein Feld, das Escape selbst behandelt hat, geht vor.
      if (event.key !== 'Escape' || event.isComposing || event.defaultPrevented) return;
      onDoneRef.current();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []);

  // In der Reihenfolge der Karte; was nicht mehr auf der Karte steht, zuletzt.
  const known = item.options.filter((option) => line.optionIds.includes(option.id));
  const gone = line.optionIds.filter((id) => !item.options.some((option) => option.id === id));
  const chosen: readonly ChosenExtra[] = [
    ...known.map((option) => ({
      id: option.id,
      option,
      surcharge: surchargeFor(option, variant.id),
    })),
    ...gone.map((id) => ({ id, option: null, surcharge: null })),
  ];
  const open = item.options.flatMap((option) => {
    if (line.optionIds.includes(option.id)) return [];
    const surcharge = surchargeFor(option, variant.id);
    return surcharge === null ? [] : [{ option, surcharge }];
  });
  const full = line.optionIds.length >= MAX_POSITION_OPTIONS;
  const hasExtras = chosen.length > 0 || open.length > 0;

  const choose = (optionId: string) => {
    const picked = open.find((entry) => entry.option.id === optionId);
    if (picked === undefined) return;
    const remaining = open.length - 1;
    const fullAfter = line.optionIds.length + 1 >= MAX_POSITION_OPTIONS;
    const rest = remaining === 0 ? ALL_EXTRAS_TEXT : fullAfter ? EXTRAS_LIMIT_TEXT : null;
    // Danach gibt es keine Auswahl mehr: der Fokus geht auf das eben gewählte Extra.
    if (rest !== null) pendingFocusRef.current = { remove: optionId };
    onAddOption(picked.option, rest);
  };

  const remove = (entry: ChosenExtra) => {
    const at = chosen.findIndex((candidate) => candidate.id === entry.id);
    const next = chosen[at + 1] ?? chosen[at - 1];
    pendingFocusRef.current = next === undefined ? 'select' : { remove: next.id };
    onRemoveOption(entry.id, entry.option?.name ?? GONE_EXTRA_TEXT);
  };

  return (
    <>
      <div
        className="scrim"
        aria-hidden="true"
        onPointerDown={tapGuard.onPointerDown}
        onClick={onDoneClick}
      />
      {/* eslint-disable-next-line jsx-a11y/no-noninteractive-element-interactions -- nur der Fokus-Einschluss des modalen Dialogs (Tab) und das Merken einer Berührung für den Tipp-Schutz, keine eigene Bedienung */}
      <div
        ref={rootRef}
        className="sheet sheet--line"
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        onKeyDown={keepFocusInside}
        onPointerDown={tapGuard.onPointerDown}
      >
        <div className="sheet__head">
          <h2 id={titleId} ref={headingRef} tabIndex={-1}>
            {itemLabel(item)}
          </h2>
        </div>
        {hasExtras ? (
          <section className="pos" aria-labelledby={extrasId}>
            <h3 className="form__title" id={extrasId}>
              Extras
            </h3>
            {chosen.length > 0 ? (
              <ul className="pos__extras" aria-label="Gewählte Extras">
                {chosen.map((entry) => {
                  const name = entry.option?.name ?? GONE_EXTRA_TEXT;
                  return (
                    <li key={entry.id}>
                      <span className="pos__extra-name">
                        {entry.option === null ? name : `+ ${name}`}
                      </span>
                      <span>
                        {entry.option === null
                          ? null
                          : entry.surcharge === null
                            ? `für „${variant.name}“ kein Preis — abwählen`
                            : formatCents(entry.surcharge)}
                      </span>
                      <button
                        type="button"
                        className="btn"
                        data-remove-option={entry.id}
                        onClick={(event) => {
                          if (tapGuard.counts(event)) remove(entry);
                        }}
                      >
                        <CloseIcon />
                        <span className="visually-hidden">{name} entfernen</span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
            {open.length > 0 && !full ? (
              <div className="field__box">
                <select
                  ref={selectRef}
                  className="field__input field__select"
                  aria-labelledby={extrasId}
                  aria-describedby={extrasHintId}
                  value={pending}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter') {
                      if (pending === '') return;
                      event.preventDefault();
                      setPending('');
                      choose(pending);
                      return;
                    }
                    keyboardMoveRef.current = movesClosedSelect(event);
                  }}
                  onChange={(event) => {
                    // Blättern auf der geschlossenen Liste wählt nichts; die Wahl im Popup (Zeiger,
                    // Finger, Tastatur im Popup) nimmt sofort auf.
                    if (keyboardMoveRef.current) {
                      keyboardMoveRef.current = false;
                      setPending(event.target.value);
                      return;
                    }
                    setPending('');
                    choose(event.target.value);
                  }}
                  onBlur={() => {
                    keyboardMoveRef.current = false;
                  }}
                >
                  <option value="">+ Extra hinzufügen</option>
                  {open.map(({ option, surcharge }) => (
                    <option key={option.id} value={option.id}>
                      {`${option.name} · ${formatCents(surcharge)}`}
                    </option>
                  ))}
                </select>
                <ChevronIcon />
              </div>
            ) : (
              <p className="form__hint">{full ? EXTRAS_LIMIT_TEXT : ALL_EXTRAS_TEXT}</p>
            )}
            <p className="form__hint" id={extrasHintId}>
              Aufpreis für „{variant.name}“.
              <span className="visually-hidden">
                {' '}
                Mit den Pfeiltasten wählen, mit Enter aufnehmen.
              </span>
            </p>
          </section>
        ) : null}
        <section className="pos">
          <label className="form__title" htmlFor={noteId}>
            Notiz <span className="field__opt">(freiwillig)</span>
          </label>
          <textarea
            id={noteId}
            className="field__input field__input--area"
            rows={2}
            maxLength={MAX_POSITION_NOTE_LENGTH}
            placeholder={notePlaceholder(categoryName)}
            aria-describedby={noteCountId}
            value={line.note}
            onChange={(event) => onNoteChange(event.target.value)}
          />
          <p className="field__hint" id={noteCountId}>
            {line.note.length} von {MAX_POSITION_NOTE_LENGTH} Zeichen
          </p>
        </section>
        <div className="sheet__actions">
          <button type="button" className="btn btn--primary btn--big" onClick={onDoneClick}>
            Fertig
          </button>
          <div className="secondary">
            <button type="button" className="btn" onClick={onRemoveClick}>
              <TrashIcon />
              Position entfernen
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
