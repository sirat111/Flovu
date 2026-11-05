import { useEffect, useId, useRef, useState, type MouseEvent } from 'react';
import {
  MAX_POSITION_NOTE_LENGTH,
  MAX_POSITION_OPTIONS,
  MAX_POSITION_QUANTITY,
  type OrderingMenuIngredient,
  type OrderingMenuItem,
  type OrderingMenuOption,
  type OrderingMenuVariant,
} from '@fluvo/schemas';
import { movesClosedSelect } from './closed-select';
import { keepFocusInside } from '../focus-trap';
import { ChevronIcon, CloseIcon, PlusIcon, TickIcon, TrashIcon } from '../icons';
import { formatCents } from '../orders/format';
import { itemLabel, UNAVAILABLE_TEXT, unavailableHint } from './MenuPanel';
import { sameLine, targetPiecesOf, type DraftLine, type PieceGroup } from './order-draft';
import type { PieceAmounts } from './piece-amounts';
import type { OrderPreviewState } from './use-order-preview';
import { useSheetTapGuard } from './use-sheet-tap-guard';
import { removalLabels, WithoutSection } from './WithoutSection';

// Positionsblatt (Baustein `PositionSheet`, Prototyp annahme-bestellung `lineSheet`): die Stücke aller
// Positionen eines Gerichts, darunter Größe, Extras der gewählten Größe, „Ohne“ und die Notiz — genau die Felder von
// `CreateOrderItem`. Größe, Extras, „Ohne“ und Notiz wirken auf das gewählte Stück oder bei „Alle“ auf jedes; gezeigt
// werden die Werte des gewählten, bei „Alle“ des ersten Stücks. Der Arbeitsstand der Stücke gehört der Seite
// (`PieceGroup`), das Blatt bleibt beim Stückwechsel eingehängt. Der Preis steht fest über den Aktionen, anders
// als im Prototyp, wo er mitscrollt: Die Zeile trägt auch „Keinen Betrag nennen“ und darf bei wenig Höhe nie
// hinter den festen Knöpfen liegen. Die Stückliste scrollt mit dem Inhalt. Die Größe steht nur bei mehr als
// einer da, je Knopf mit dem Preis aus der Karte; ein Artikel „momentan aus“ wechselt sie nicht und bekommt
// kein weiteres Stück, die Knöpfe sind `aria-disabled` und der Grund steht darunter. Fällt mit der neuen Größe
// ein Extra weg, nennt ein Satz im Blatt und in der Ansage, welches. Angeboten wird nur ein Extra mit Aufpreis
// für diese Größe; der Aufpreis steht aus der Karte da, nur zur Anzeige. Das Blatt rechnet nichts (Regel 5):
// Stückpreise und Summe kommen fertig aus der Antwort des Servers (`PieceAmounts`), ohne passende Antwort steht
// statt der Summe der Stand da und kein Stückpreis, auch nie der zuletzt berechnete. Ein gewähltes Extra, das
// nicht mehr auf der Karte steht oder für diese Größe keinen Preis hat, steht markiert zum Abwählen da (der
// Server lehnte es sonst ab). Änderungen gelten sofort; „Fertig“, Escape und der Schleier schließen. Fokus: beim
// Öffnen, nach „Noch ein Stück“ und nach „Stück entfernen“ auf dem gewählten Stück, wie im Prototyp; nach einer
// Größe und einer Stückwahl auf deren Knopf; ist nach einer Wahl nichts mehr wählbar, auf dem Entfernen-Knopf
// des eben gewählten Extras; nach dem Entfernen eines Extras auf dem nächsten Entfernen-Knopf, sonst dem vorigen,
// sonst der Auswahl. Tab kreist im Blatt, die Seite dahinter ist inert. „Ohne“ ist ein eigener Baustein
// (`WithoutSection`). Alle Knöpfe und der Schleier haben den Tipp-Schutz der Blätter (`useSheetTapGuard`).

export const ALL_EXTRAS_TEXT = 'Alle Extras gewählt.';
export const EXTRAS_LIMIT_TEXT = `Höchstens ${MAX_POSITION_OPTIONS} Extras je Position.`;
export const GONE_EXTRA_TEXT = 'Extra nicht mehr auf der Karte';
export const PIECE_LIMIT_TEXT = `Höchstens ${MAX_POSITION_QUANTITY} Stück.`;
const GONE_VARIANT_TEXT = 'Größe nicht mehr auf der Karte';

export function pieceExtrasLimitText(piece: number): string {
  return `Stück ${piece} hat schon ${MAX_POSITION_OPTIONS} Extras. Nichts geändert.`;
}

// Worauf eine Änderung wirkt: derselbe Satz im Blatt und in der Ansage. Bei „Alle“ warnt er, wenn die Stücke
// verschieden sind, denn die Änderung gleicht sie an.
export function pieceScopeText(group: PieceGroup): string {
  const { pieces, selected } = group;
  if (selected !== null) {
    const number = pieces.findIndex((piece) => piece.lineId === selected) + 1;
    return `Änderungen gelten für Stück ${number}.`;
  }
  const [first] = pieces;
  const differ = first !== undefined && pieces.some((piece) => !sameLine(piece, first));
  const warning = differ ? ', auch wenn sie bisher verschieden sind' : '';
  return `Änderungen gelten für alle ${pieces.length} Stück${warning}.`;
}

// Beschreibung eines Stücks (`pieceLabel` im Prototyp): Größe nur, wenn es mehrere gibt; Weggelassenes vor den
// Extras, sonst „normal“; bei einer Notiz nur „mit Notiz“, nie ihr Text.
export function pieceLabel(piece: DraftLine, item: OrderingMenuItem): string {
  const extras = piece.optionIds.map((id) => {
    const name = item.options.find((option) => option.id === id)?.name ?? GONE_EXTRA_TEXT;
    return `+ ${name}`;
  });
  const size =
    item.variants.length > 1
      ? (item.variants.find((candidate) => candidate.id === piece.variantId)?.name ??
        GONE_VARIANT_TEXT)
      : null;
  const what = [...removalLabels(item, piece.removedIngredientIds), ...extras].join(', ');
  return [size, what || 'normal', piece.note.trim() === '' ? null : 'mit Notiz']
    .filter((part) => part !== null)
    .join(' · ');
}

// Stand des Preises ohne passende Antwort des Servers, im Stil des Zettels: nie ein Betrag.
function priceStatusText(preview: OrderPreviewState): string {
  switch (preview.kind) {
    case 'pending':
    // Nach der Bremse fragt die Seite von selbst neu.
    case 'rate_limited':
      return 'Preis wird berechnet …';
    case 'offline':
      return 'Preis ohne Verbindung nicht verfügbar. Keinen Betrag nennen.';
    case 'empty':
    case 'expired':
    case 'failed':
    case 'invalid':
    case 'ready':
      return 'Preis nicht verfügbar. Keinen Betrag nennen.';
  }
}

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

type SheetFocus = { readonly remove: string } | 'select' | 'piece' | 'heading';

export function PositionSheet({
  item,
  variant,
  categoryName,
  group,
  line,
  preview,
  amounts,
  notice,
  onSelectPiece,
  onAddPiece,
  onRemovePiece,
  onChangeVariant,
  onAddOption,
  onRemoveOption,
  onAddRemoval,
  onRemoveRemoval,
  onNoteChange,
  onDone,
  onRemove,
}: {
  readonly item: OrderingMenuItem;
  readonly variant: OrderingMenuVariant;
  readonly categoryName: string;
  readonly group: PieceGroup;
  // Das gezeigte Stück: das gewählte, bei „Alle“ das erste.
  readonly line: DraftLine;
  readonly preview: OrderPreviewState;
  // Beträge der Stücke, nur wenn die Rechnung zum Zettel passt.
  readonly amounts: PieceAmounts | null;
  // Grenze aus der letzten Änderung; hinter dem Schleier läse sie niemand. `null` = keine.
  readonly notice: string | null;
  // `null`: „Alle“.
  readonly onSelectPiece: (pieceId: string | null) => void;
  // `false`: kein Stück kam dazu.
  readonly onAddPiece: () => boolean;
  readonly onRemovePiece: (pieceId: string) => void;
  // `pricedOptionIds`: die Extras mit Aufpreis in dieser Größe; `said`: der Satz für die Ansage. `false`:
  // die Größe blieb.
  readonly onChangeVariant: (
    variantId: string,
    pricedOptionIds: readonly string[],
    said: string,
  ) => boolean;
  // `rest`: Hinweis, wenn danach nichts mehr wählbar ist (für die Ansage), sonst `null`. `false`: nichts
  // geändert.
  readonly onAddOption: (option: OrderingMenuOption, rest: string | null) => boolean;
  readonly onRemoveOption: (optionId: string, name: string) => void;
  // `false`: nichts geändert.
  readonly onAddRemoval: (ingredient: OrderingMenuIngredient) => boolean;
  readonly onRemoveRemoval: (ingredientId: string, name: string) => void;
  readonly onNoteChange: (note: string) => void;
  readonly onDone: () => void;
  readonly onRemove: () => void;
}) {
  const titleId = useId();
  const piecesId = useId();
  const addPieceHintId = useId();
  const sizeId = useId();
  const extrasId = useId();
  const extrasHintId = useId();
  const noteId = useId();
  const noteCountId = useId();
  const rootRef = useRef<HTMLDivElement>(null);
  const headingRef = useRef<HTMLHeadingElement>(null);
  const selectRef = useRef<HTMLSelectElement>(null);
  const pendingFocusRef = useRef<SheetFocus | null>('piece');
  // Per Tastatur angesteuert, aber noch nicht gewählt (Enter nimmt es auf); '' = keins.
  const [pending, setPending] = useState('');
  // Satz über die zuletzt mit einer Größe weggefallenen Extras; `null`: keiner, oder er stimmt nicht mehr.
  const [removedText, setRemovedText] = useState<string | null>(null);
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

  // Fokus nach einer Wahl oder einem Entfernen, erst wenn die neue Liste gezeichnet ist.
  useEffect(() => {
    const target = pendingFocusRef.current;
    if (target === null) return;
    pendingFocusRef.current = null;
    if (target === 'piece') {
      const chosen = rootRef.current?.querySelector<HTMLElement>('.piece[aria-pressed="true"]');
      (chosen ?? headingRef.current)?.focus();
      return;
    }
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

  const { pieces } = group;
  const count = pieces.length;
  const allChosen = group.selected === null;
  const atPieceLimit = count >= MAX_POSITION_QUANTITY;
  const noMorePieces = atPieceLimit || !item.available;

  // Hinweise zum vorigen Stück und ein angesteuertes Extra stimmen für das nächste nicht mehr.
  const forgetForNextPiece = () => {
    setPending('');
    setRemovedText(null);
  };

  const choosePiece = (event: MouseEvent<HTMLButtonElement>, pieceId: string | null) => {
    if (!tapGuard.counts(event)) return;
    // Beim Tippen setzt nicht jeder Browser den Fokus auf den Knopf.
    event.currentTarget.focus();
    if (pieceId === group.selected) return;
    forgetForNextPiece();
    onSelectPiece(pieceId);
  };

  const addPiece = (event: MouseEvent) => {
    if (!tapGuard.counts(event)) return;
    if (!onAddPiece()) return;
    forgetForNextPiece();
    pendingFocusRef.current = 'piece';
  };

  const removePiece = (event: MouseEvent, pieceId: string) => {
    if (!tapGuard.counts(event)) return;
    forgetForNextPiece();
    pendingFocusRef.current = 'piece';
    onRemovePiece(pieceId);
  };

  const chooseVariant = (event: MouseEvent<HTMLButtonElement>, next: OrderingMenuVariant) => {
    if (!tapGuard.counts(event)) return;
    // Beim Tippen setzt nicht jeder Browser den Fokus auf den Knopf.
    event.currentTarget.focus();
    const targets = targetPiecesOf(group);
    if (targets.every((piece) => piece.variantId === next.id)) return;
    const priced = item.options
      .filter((option) => surchargeFor(option, next.id) !== null)
      .map((option) => option.id);
    // Bei „Alle“ jedes wegfallende Extra einmal, in der Reihenfolge der Karte; was nicht mehr darauf steht,
    // zuletzt.
    const held = new Set(targets.flatMap((piece) => piece.optionIds));
    const removed = [
      ...item.options
        .filter((option) => held.has(option.id) && !priced.includes(option.id))
        .map((option) => option.name),
      ...[...held]
        .filter((id) => !item.options.some((option) => option.id === id))
        .map(() => GONE_EXTRA_TEXT),
    ];
    const size = `Größe ${next.name}.`;
    const sentence = removed.length === 0 ? size : `${size} Entfernt: ${removed.join(', ')}.`;
    if (!onChangeVariant(next.id, priced, sentence)) return;
    setRemovedText(removed.length === 0 ? null : sentence);
    // Ein angesteuertes Extra stand mit dem Aufpreis der alten Größe da.
    setPending('');
  };

  const choose = (optionId: string) => {
    const picked = open.find((entry) => entry.option.id === optionId);
    if (picked === undefined) return;
    const remaining = open.length - 1;
    const fullAfter = line.optionIds.length + 1 >= MAX_POSITION_OPTIONS;
    const rest = remaining === 0 ? ALL_EXTRAS_TEXT : fullAfter ? EXTRAS_LIMIT_TEXT : null;
    if (!onAddOption(picked.option, rest)) return;
    setRemovedText(null);
    // Danach gibt es keine Auswahl mehr: der Fokus geht auf das eben gewählte Extra.
    if (rest !== null) pendingFocusRef.current = { remove: optionId };
  };

  const remove = (entry: ChosenExtra) => {
    const at = chosen.findIndex((candidate) => candidate.id === entry.id);
    const next = chosen[at + 1] ?? chosen[at - 1];
    pendingFocusRef.current = next === undefined ? 'select' : { remove: next.id };
    setRemovedText(null);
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
        <section className="pos" aria-labelledby={piecesId}>
          <h3 className="form__title" id={piecesId}>
            Stücke ({count})
          </h3>
          <ul className="pieces">
            {count > 1 ? (
              <li>
                <button
                  type="button"
                  className="piece"
                  aria-pressed={allChosen}
                  onClick={(event) => choosePiece(event, null)}
                >
                  {allChosen ? <TickIcon /> : null}
                  <b>Alle</b> <span>alle {count} gleich ändern</span>
                </button>
              </li>
            ) : null}
            {pieces.map((piece, index) => {
              const unitCents = amounts?.unitCents.get(piece.lineId);
              const active = piece.lineId === group.selected;
              return (
                <li key={piece.lineId} className="piece-row">
                  <button
                    type="button"
                    className="piece"
                    aria-pressed={active}
                    onClick={(event) => choosePiece(event, piece.lineId)}
                  >
                    {active ? <TickIcon /> : null}
                    <span className="visually-hidden">Stück</span> <b>{index + 1}</b>
                    <span className="visually-hidden">:</span>{' '}
                    <span>{pieceLabel(piece, item)}</span>{' '}
                    <span className="piece__sum">
                      {unitCents === undefined ? null : formatCents(unitCents)}
                    </span>
                  </button>
                  {count > 1 ? (
                    <button
                      type="button"
                      className="btn piece__rm"
                      onClick={(event) => removePiece(event, piece.lineId)}
                    >
                      <CloseIcon />
                      <span className="visually-hidden">Stück {index + 1} entfernen</span>
                    </button>
                  ) : null}
                </li>
              );
            })}
          </ul>
          <button
            type="button"
            className="btn"
            aria-disabled={noMorePieces ? true : undefined}
            aria-describedby={noMorePieces ? addPieceHintId : undefined}
            onClick={addPiece}
          >
            <PlusIcon />
            Noch ein Stück
          </button>
          {item.available ? null : (
            <p className="blocked" id={addPieceHintId}>
              {unavailableHint(item)}
            </p>
          )}
          {item.available && atPieceLimit ? (
            <p className="form__hint" id={addPieceHintId}>
              {PIECE_LIMIT_TEXT}
            </p>
          ) : null}
          {notice === null ? null : <p className="blocked">{notice}</p>}
        </section>
        <p className="pos__for">{pieceScopeText(group)}</p>
        {item.variants.length > 1 ? (
          <section className="pos" aria-labelledby={sizeId}>
            <h3 className="form__title" id={sizeId}>
              Größe
            </h3>
            <div className="chips" role="group" aria-labelledby={sizeId}>
              {item.variants.map((candidate) => {
                const active = candidate.id === variant.id;
                return (
                  <button
                    key={candidate.id}
                    type="button"
                    className="btn"
                    aria-pressed={active}
                    aria-disabled={item.available ? undefined : true}
                    onClick={(event) => chooseVariant(event, candidate)}
                  >
                    {active ? <TickIcon /> : null}
                    {candidate.name} {formatCents(candidate.price_cents)}
                    {item.available ? null : (
                      <span className="visually-hidden">, {UNAVAILABLE_TEXT}</span>
                    )}
                  </button>
                );
              })}
            </div>
            {removedText === null ? null : <p className="form__hint">{removedText}</p>}
          </section>
        ) : null}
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
        {item.ingredients.length > 0 || line.removedIngredientIds.length > 0 ? (
          <WithoutSection
            // Eine angesteuerte Zutat gilt nur für dieses Stück.
            key={group.selected ?? 'all'}
            item={item}
            line={line}
            serverLine={amounts?.lines.get(line.lineId)}
            countsTap={tapGuard.counts}
            onAdd={onAddRemoval}
            onRemove={(ingredientId, name) => {
              // Mit der letzten nicht mehr vorhandenen Zutat verschwindet der Baustein samt Fokus-Ziel.
              if (item.ingredients.length === 0 && line.removedIngredientIds.length === 1) {
                pendingFocusRef.current = 'heading';
              }
              onRemoveRemoval(ingredientId, name);
            }}
          />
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
          <p className="pos__price">
            <span>{count} Stück</span>
            {amounts === null ? (
              <span>{priceStatusText(preview)}</span>
            ) : (
              <b>{formatCents(amounts.totalCents)}</b>
            )}
          </p>
          <button type="button" className="btn btn--primary btn--big" onClick={onDoneClick}>
            Fertig
          </button>
          <div className="secondary">
            <button type="button" className="btn" onClick={onRemoveClick}>
              <TrashIcon />
              {count > 1 ? `Alle ${count} entfernen` : 'Position entfernen'}
            </button>
          </div>
        </div>
      </div>
    </>
  );
}
