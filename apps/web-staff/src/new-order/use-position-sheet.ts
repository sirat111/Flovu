import {
  MAX_POSITION_NOTE_LENGTH,
  type OrderingMenuIngredient,
  type OrderingMenuItem,
  type OrderingMenuOption,
} from '@fluvo/schemas';
import { itemLabel, unavailableHint } from './MenuPanel';
import {
  addPiece,
  addPieceOption,
  addPieceRemoval,
  changePieceVariant,
  closePieces,
  removeAllPieces,
  removePiece,
  removePieceOption,
  removePieceRemoval,
  selectPiece,
  setPieceChoice,
  setPieceNote,
  shownPieceOf,
  type DraftEdit,
  type DraftEditFailure,
  type OrderDraft,
  type PieceEdit,
  type PieceGroup,
  type PieceRemoval,
} from './order-draft';
import { PIECE_LIMIT_TEXT, pieceExtrasLimitText, pieceScopeText } from './PositionSheet';
import { pieceRemovalsLimitText } from './WithoutSection';

// Positionsblatt auf „Neue Bestellung“: Verdrahtung zwischen Blatt und Entwurf, damit die Seite nicht weiter
// wächst. Die Regeln stehen in den Reducern (`order-draft.ts`); hier entscheidet sich nur, was nach einer
// Änderung gesagt und gezeigt wird. Ansagen nennen nie einen Betrag.

const NOTE_LIMIT_TEXT = `Notiz: höchstens ${MAX_POSITION_NOTE_LENGTH} Zeichen erreicht.`;
// Der Entwurf hat die Änderung aus dem Blatt nicht angenommen, weil er sich inzwischen geändert hat.
export const SHEET_STALE_TEXT =
  'Die Eingabe hat sich gerade geändert. Bitte noch einmal versuchen.';

// Wohin der Fokus geht, wenn das Blatt zu ist.
export type PositionSheetFocus = { readonly edit: string } | 'ticket';

export interface PositionSheetHandlers {
  readonly onSelectPiece: (pieceId: string | null) => void;
  // Pflicht-Auswahl (ADR 0055): `groupChoiceIds` die Optionen der Gruppe; `false`: nichts geändert.
  readonly onChoose: (choiceId: string, groupChoiceIds: readonly string[], said: string) => boolean;
  readonly onAddPiece: () => boolean;
  readonly onRemovePiece: (pieceId: string) => void;
  readonly onChangeVariant: (
    variantId: string,
    pricedOptionIds: readonly string[],
    sentence: string,
  ) => boolean;
  readonly onAddOption: (option: OrderingMenuOption, rest: string | null) => boolean;
  readonly onRemoveOption: (optionId: string, name: string) => void;
  readonly onAddRemoval: (ingredient: OrderingMenuIngredient) => boolean;
  readonly onRemoveRemoval: (ingredientId: string, name: string) => void;
  readonly onNoteChange: (note: string) => void;
  readonly onDone: () => void;
  readonly onRemove: () => void;
}

export function usePositionSheet({
  draft,
  group,
  item,
  onDraftChange,
  onGroupChange,
  onClosed,
  say,
  setNotice,
  limitText,
  labelOf,
}: {
  readonly draft: OrderDraft;
  // Arbeitsstand des offenen Blatts; `null`: keins offen.
  readonly group: PieceGroup | null;
  // Das Gericht aus der Karte; `undefined`: nicht darauf, dann schließt die Seite das Blatt.
  readonly item: OrderingMenuItem | undefined;
  readonly onDraftChange: (expected: OrderDraft, next: OrderDraft) => boolean;
  readonly onGroupChange: (next: PieceGroup) => void;
  readonly onClosed: (focus: PositionSheetFocus) => void;
  readonly say: (text: string) => void;
  readonly setNotice: (text: string | null) => void;
  readonly limitText: (reason: DraftEditFailure) => string;
  // Name der Position an dieser Stelle des Zettels.
  readonly labelOf: (index: number) => string;
}): PositionSheetHandlers {
  // Hinter dem Schleier läse niemand den Hinweis am Zettel: Das Blatt zeigt ihn mit.
  const refuse = (text: string) => {
    setNotice(text);
    say(text);
  };

  // Eine Änderung aus dem Blatt in den Entwurf. Bleibt der Zettel gleich (Rand-Leerraum, gleiche Größe), ist
  // der Entwurf derselbe, und es gibt keine neue Fassung. `false`: nichts geändert, der Grund ist genannt.
  const applyFromSheet = (edit: DraftEdit | PieceEdit | PieceRemoval): boolean => {
    if (!edit.ok) {
      const piece = 'piece' in edit ? edit.piece : undefined;
      if (edit.reason === 'option_limit' && piece !== undefined) {
        refuse(pieceExtrasLimitText(piece));
      } else if (edit.reason === 'removal_limit' && piece !== undefined) {
        refuse(pieceRemovalsLimitText(piece));
      } else {
        refuse(limitText(edit.reason));
      }
      return false;
    }
    if (edit.draft !== draft && !onDraftChange(draft, edit.draft)) {
      refuse(SHEET_STALE_TEXT);
      return false;
    }
    setNotice(null);
    return true;
  };

  // Der Arbeitsstand des Blatts folgt nur, wenn der Entwurf die Änderung angenommen hat.
  const applyPieces = (edit: PieceEdit): boolean => {
    if (!applyFromSheet(edit) || !edit.ok) return false;
    onGroupChange(edit.group);
    return true;
  };

  return {
    onChoose: (choiceId, groupChoiceIds, said) => {
      if (group === null || item === undefined) return false;
      if (!item.available) {
        say(unavailableHint(item));
        return false;
      }
      const order = item.choice_groups.flatMap((g) => g.choices.map((c) => c.id));
      if (!applyPieces(setPieceChoice(draft, group, choiceId, groupChoiceIds, order))) return false;
      say(said);
      return true;
    },

    onSelectPiece: (pieceId) => {
      if (group === null) return;
      const next = selectPiece(group, pieceId);
      setNotice(null);
      onGroupChange(next);
      say(pieceScopeText(next));
    },

    // Wie beim Aufnehmen von der Karte: Ein Artikel „momentan aus“ kommt nicht dazu. Die Grenze steht im Blatt.
    onAddPiece: () => {
      if (group === null || item === undefined) return false;
      if (!item.available) {
        say(unavailableHint(item));
        return false;
      }
      const edit = addPiece(draft, group);
      if (!edit.ok && edit.reason === 'quantity_limit') {
        say(PIECE_LIMIT_TEXT);
        return false;
      }
      if (!applyPieces(edit)) return false;
      say(`Stück ${group.pieces.length + 1} dazu`);
      return true;
    },

    onRemovePiece: (pieceId) => {
      if (group === null) return;
      const edit = removePiece(draft, group, pieceId);
      if (!applyFromSheet(edit) || !edit.ok) return;
      say('Stück entfernt');
      if (edit.group === null) onClosed('ticket');
      else onGroupChange(edit.group);
    },

    // Bei einem Artikel „momentan aus“ bleibt die Größe; der Server lehnte ihn in jeder ab.
    onChangeVariant: (variantId, pricedOptionIds, sentence) => {
      if (group === null || item === undefined) return false;
      if (!item.available) {
        say(unavailableHint(item));
        return false;
      }
      if (!applyPieces(changePieceVariant(draft, group, variantId, pricedOptionIds))) return false;
      say(sentence);
      return true;
    },

    // `rest`: ist danach nichts mehr wählbar, sagt die Ansage es gleich mit.
    onAddOption: (option, rest) => {
      if (group === null || item === undefined) return false;
      const order = item.options.map((candidate) => candidate.id);
      if (!applyPieces(addPieceOption(draft, group, option.id, order))) return false;
      say(rest === null ? `${option.name} dazu` : `${option.name} dazu. ${rest}`);
      return true;
    },

    onRemoveOption: (optionId, name) => {
      if (group === null) return;
      if (applyPieces(removePieceOption(draft, group, optionId))) say(`${name} entfernt`);
    },

    onAddRemoval: (ingredient) => {
      if (group === null || item === undefined) return false;
      const order = item.ingredients.map((candidate) => candidate.id);
      if (!applyPieces(addPieceRemoval(draft, group, ingredient.id, order))) return false;
      say(`ohne ${ingredient.name}`);
      return true;
    },

    onRemoveRemoval: (ingredientId, name) => {
      if (group === null) return;
      if (applyPieces(removePieceRemoval(draft, group, ingredientId))) say(`${name} wieder dabei`);
    },

    // Die Grenze der Notiz einmal ansagen, wenn sie erreicht wird.
    onNoteChange: (note) => {
      if (group === null) return;
      const before = shownPieceOf(group)?.note.length ?? 0;
      if (!applyPieces(setPieceNote(draft, group, note))) return;
      if (note.length === MAX_POSITION_NOTE_LENGTH && before < note.length) say(NOTE_LIMIT_TEXT);
    },

    // Schließen: gleiche Stücke sind eine Position, Fokus auf die erste des Gerichts (wie im Prototyp). Lehnt der
    // Entwurf ab, bleibt es still: Jede Änderung steht längst im Entwurf, hier fasst nur noch Ordnung zusammen,
    // was beim Öffnen schon gleich dastand, und das Blatt ist danach zu.
    onDone: () => {
      setNotice(null);
      if (group === null) return;
      const closed = closePieces(draft, group);
      const next =
        closed.ok && closed.draft !== draft && onDraftChange(draft, closed.draft)
          ? closed.draft
          : draft;
      const first = next.lines.find((line) => line.itemId === group.itemId);
      onClosed(first === undefined ? 'ticket' : { edit: first.lineId });
    },

    onRemove: () => {
      if (group === null || item === undefined) return;
      const index = draft.lines.findIndex((line) => line.itemId === group.itemId);
      const count = group.pieces.length;
      const label = count === 1 ? labelOf(index) : `${count} × ${itemLabel(item)}`;
      if (!applyFromSheet(removeAllPieces(draft, group))) return;
      say(`${label} entfernt`);
      onClosed('ticket');
    },
  };
}
