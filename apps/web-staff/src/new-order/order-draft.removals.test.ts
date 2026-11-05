import { describe, expect, it } from 'vitest';
import { MAX_POSITION_REMOVALS } from '@fluvo/schemas';
import {
  addItem,
  addPiece,
  addPieceOption,
  addPieceRemoval,
  changePieceVariant,
  changeQuantity,
  closePieces,
  createDraft,
  openPieces,
  quoteDraftOf,
  removePieceRemoval,
  sameLine,
  selectPiece,
  submitDraft,
  type DraftEdit,
  type OrderDraft,
  type PieceEdit,
  type PieceGroup,
} from './order-draft';

// „Ohne“ im Entwurf: nur die Auswahl, nie ein Betrag (ADR 0049). Eine Änderung gilt für das gewählte Stück oder
// bei „Alle“ für jedes, alles oder nichts. Ungleich Weggelassenes bleibt eine eigene Position. Erfundene IDs.

const DRAFT_ID = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000e1';
const ITEM = '0b2b0b2b-0b2b-4b2b-8b2b-000000000023';
const SMALL = '0c3c0c3c-0c3c-4c3c-8c3c-000000002301';
const LARGE = '0c3c0c3c-0c3c-4c3c-8c3c-000000002302';
const CHEESE = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const SAUCE = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const MUSHROOMS = '0f6f0f6f-0f6f-4f6f-8f6f-000000000002';
const CARD_ORDER = [SAUCE, MUSHROOMS];

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function done(edit: PieceEdit): { readonly draft: OrderDraft; readonly group: PieceGroup } {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit;
}

function opened(draft: OrderDraft, lineId = 'p1'): PieceGroup {
  const result = openPieces(draft, lineId);
  if (!result.ok) throw new Error(`test setup: ${result.reason}`);
  return result.group;
}

function single(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, 'pickup'), ITEM, SMALL));
}

function twoPieces(): OrderDraft {
  return ok(changeQuantity(single(), 'p1', 1));
}

describe('removing ingredients on the pieces', () => {
  it('starts a new position with nothing removed', () => {
    expect(single().lines[0]?.removedIngredientIds).toEqual([]);
  });

  it('removes an ingredient from the chosen piece only', () => {
    const draft = twoPieces();
    const { draft: next, group } = done(
      addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER),
    );
    expect(group.pieces.map((piece) => piece.removedIngredientIds)).toEqual([[MUSHROOMS], []]);
    expect(next.lines.map((line) => [line.quantity, line.removedIngredientIds])).toEqual([
      [1, [MUSHROOMS]],
      [1, []],
    ]);
  });

  it('applies to every piece under „Alle“', () => {
    const draft = twoPieces();
    const all = selectPiece(opened(draft), null);
    const { draft: next, group } = done(addPieceRemoval(draft, all, MUSHROOMS, CARD_ORDER));
    expect(group.pieces.map((piece) => piece.removedIngredientIds)).toEqual([
      [MUSHROOMS],
      [MUSHROOMS],
    ]);
    expect(next.lines).toHaveLength(1);
    expect(next.lines[0]?.quantity).toBe(2);
    expect(next.lines[0]?.removedIngredientIds).toEqual([MUSHROOMS]);
  });

  it('keeps the order of the menu, whatever order they were picked in', () => {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const second = done(addPieceRemoval(first.draft, first.group, SAUCE, CARD_ORDER));
    expect(second.draft.lines[0]?.removedIngredientIds).toEqual([SAUCE, MUSHROOMS]);
  });

  it('removes the same ingredient only once', () => {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const second = done(addPieceRemoval(first.draft, first.group, MUSHROOMS, CARD_ORDER));
    expect(second.draft).toBe(first.draft);
    expect(second.draft.lines[0]?.removedIngredientIds).toEqual([MUSHROOMS]);
  });

  it('takes a removal back', () => {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const back = done(removePieceRemoval(first.draft, first.group, MUSHROOMS));
    expect(back.draft.lines[0]?.removedIngredientIds).toEqual([]);
  });

  it('changes nothing under „Alle“ when one piece is at the limit', () => {
    const many = Array.from(
      { length: MAX_POSITION_REMOVALS },
      (_, n) => `0f6f0f6f-0f6f-4f6f-8f6f-${String(100 + n).padStart(12, '0')}`,
    );
    let step = done({ ok: true, draft: twoPieces(), group: opened(twoPieces()) });
    for (const id of many) step = done(addPieceRemoval(step.draft, step.group, id, many));
    const all = selectPiece(step.group, null);
    const edit = addPieceRemoval(step.draft, all, MUSHROOMS, [...many, MUSHROOMS]);
    expect(edit).toEqual({ ok: false, reason: 'removal_limit', piece: 1 });
  });

  it('keeps removals when the size changes, they are not bound to one', () => {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const large = done(changePieceVariant(first.draft, first.group, LARGE, []));
    expect(large.draft.lines[0]).toMatchObject({
      variantId: LARGE,
      removedIngredientIds: [MUSHROOMS],
    });
  });

  it('gives a further piece no removals', () => {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const more = done(addPiece(first.draft, first.group));
    expect(more.group.pieces.map((piece) => piece.removedIngredientIds)).toEqual([[MUSHROOMS], []]);
  });

  it('does not count a position with removals as plain when the item comes again', () => {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const again = ok(addItem(first.draft, ITEM, SMALL));
    expect(again.lines.map((line) => line.quantity)).toEqual([1, 1]);
    expect(again.lines[1]?.removedIngredientIds).toEqual([]);
  });

  it('treats removals as a set when comparing lines, and different removals as different', () => {
    const base = single().lines[0];
    if (base === undefined) throw new Error('test setup');
    const oneWay = { ...base, removedIngredientIds: [SAUCE, MUSHROOMS] };
    const otherWay = { ...base, removedIngredientIds: [MUSHROOMS, SAUCE] };
    const fewer = { ...base, removedIngredientIds: [SAUCE] };
    expect(sameLine(oneWay, otherWay)).toBe(true);
    expect(sameLine(oneWay, fewer)).toBe(false);
    expect(sameLine(base, fewer)).toBe(false);
  });

  it('bundles equal pieces again when the sheet closes', () => {
    const draft = twoPieces();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    const second = selectPiece(first.group, first.group.pieces[1]?.lineId ?? null);
    const both = done(addPieceRemoval(first.draft, second, MUSHROOMS, CARD_ORDER));
    const closed = ok(closePieces(both.draft, both.group));
    expect(closed.lines).toHaveLength(1);
    expect(closed.lines[0]).toMatchObject({ quantity: 2, removedIngredientIds: [MUSHROOMS] });
  });
});

describe('what goes to the server', () => {
  function withRemoval(): OrderDraft {
    const draft = single();
    const first = done(addPieceRemoval(draft, opened(draft), MUSHROOMS, CARD_ORDER));
    return done(addPieceOption(first.draft, first.group, CHEESE, [CHEESE])).draft;
  }

  it('sends the ids in the preview, never an amount', () => {
    expect(quoteDraftOf(withRemoval())?.items).toEqual([
      {
        item_id: ITEM,
        variant_id: SMALL,
        quantity: 1,
        option_ids: [CHEESE],
        removed_ingredient_ids: [MUSHROOMS],
      },
    ]);
  });

  it('sends the same ids when creating', () => {
    const submit = submitDraft(withRemoval(), null);
    if (!submit.ok) throw new Error(submit.reason);
    expect(submit.body.items[0]).toMatchObject({ removed_ingredient_ids: [MUSHROOMS] });
  });

  it('leaves the field out when nothing is removed', () => {
    const draft = single();
    expect(quoteDraftOf(draft)?.items[0]).not.toHaveProperty('removed_ingredient_ids');
    const submit = submitDraft(draft, null);
    if (!submit.ok) throw new Error(submit.reason);
    expect(submit.body.items[0]).not.toHaveProperty('removed_ingredient_ids');
  });
});
