import { describe, expect, it } from 'vitest';
import type { OrderingMenuChoiceGroup } from '@fluvo/schemas';
import {
  addItem,
  addPiece,
  createDraft,
  missingChoiceGroup,
  withKnownChoices,
  openPieces,
  quoteDraftOf,
  sameLine,
  setPieceChoice,
  shownPieceOf,
  type DraftEdit,
  type OrderDraft,
  type PieceEdit,
  type PieceGroup,
} from './order-draft';

// Pflicht-Auswahl am Gericht (ADR 0055) im Entwurf: Ein Gericht mit Wahl fasst nie still eine neue Zeile mit einer
// alten zusammen, die Wahl gehört zum Vergleich gleicher Stücke, je Gruppe gilt eine Option, ein neues Stück erbt
// die Wahl nicht, und Vorschau wie Body nennen nur die IDs. Erfundene IDs.

const DRAFT = '0a1a0a1a-0a1a-4a1a-8a1a-0000000000d9';
const PASTA = '0b2b0b2b-0b2b-4b2b-8b2b-000000000009';
const PASTA_ONLY = '0c3c0c3c-0c3c-4c3c-8c3c-000000000901';
const NOODLE = '0d4d0d4d-0d4d-4d4d-8d4d-000000000001';
const SAUCE = '0d4d0d4d-0d4d-4d4d-8d4d-000000000002';
const SPAGHETTI = '0e5e0e5e-0e5e-4e5e-8e5e-000000000001';
const RIGATONI = '0e5e0e5e-0e5e-4e5e-8e5e-000000000002';
const TOMATO = '0e5e0e5e-0e5e-4e5e-8e5e-000000000003';

const GROUPS: readonly OrderingMenuChoiceGroup[] = [
  {
    id: NOODLE,
    name: 'Nudelsorte',
    choices: [
      { id: SPAGHETTI, name: 'Spaghetti', surcharge_cents: 0 },
      { id: RIGATONI, name: 'Rigatoni', surcharge_cents: 0 },
    ],
  },
  { id: SAUCE, name: 'Sauce', choices: [{ id: TOMATO, name: 'Tomate', surcharge_cents: 0 }] },
];
const CARD = GROUPS.flatMap((g) => g.choices.map((c) => c.id));
const noodles = GROUPS[0]?.choices.map((c) => c.id) ?? [];
const sauces = GROUPS[1]?.choices.map((c) => c.id) ?? [];

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function piecesOk(edit: PieceEdit): { draft: OrderDraft; group: PieceGroup } {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return { draft: edit.draft, group: edit.group };
}

function opened(draft: OrderDraft, lineId: string): PieceGroup {
  const opening = openPieces(draft, lineId);
  if (!opening.ok) throw new Error('test setup');
  return opening.group;
}

describe('mandatory choice in the draft', () => {
  it('adds a new line for a dish with a choice instead of raising an open one', () => {
    const once = ok(addItem(createDraft(DRAFT, 'pickup'), PASTA, PASTA_ONLY, true));
    const twice = ok(addItem(once, PASTA, PASTA_ONLY, true));
    expect(twice.lines.map((l) => [l.quantity, l.choiceIds])).toEqual([
      [1, []],
      [1, []],
    ]);
  });

  it('keeps one choice per group, in the order of the card, and names the first open group', () => {
    const draft = ok(addItem(createDraft(DRAFT, 'pickup'), PASTA, PASTA_ONLY, true));
    const line = draft.lines[0];
    if (line === undefined) throw new Error('test setup');
    expect(missingChoiceGroup(line, GROUPS)?.name).toBe('Nudelsorte');
    let step = piecesOk(setPieceChoice(draft, opened(draft, line.lineId), TOMATO, sauces, CARD));
    step = piecesOk(setPieceChoice(step.draft, step.group, SPAGHETTI, noodles, CARD));
    step = piecesOk(setPieceChoice(step.draft, step.group, RIGATONI, noodles, CARD));
    const chosen = shownPieceOf(step.group);
    expect(chosen?.choiceIds).toEqual([RIGATONI, TOMATO]);
    expect(chosen === undefined ? 'x' : missingChoiceGroup(chosen, GROUPS)).toBeNull();
    expect(quoteDraftOf(step.draft)?.items).toEqual([
      { item_id: PASTA, variant_id: PASTA_ONLY, quantity: 1, choice_ids: [RIGATONI, TOMATO] },
    ]);
  });

  it('drops a choice that is no longer on the card when choosing in another group', () => {
    const GONE = '0e5e0e5e-0e5e-4e5e-8e5e-000000000099';
    const start = ok(addItem(createDraft(DRAFT, 'pickup'), PASTA, PASTA_ONLY, true));
    const draft = {
      ...start,
      lines: start.lines.map((l) => ({ ...l, choiceIds: [GONE] })),
    };
    const lineId = draft.lines[0]?.lineId ?? '';
    const step = piecesOk(setPieceChoice(draft, opened(draft, lineId), TOMATO, sauces, CARD));
    expect(shownPieceOf(step.group)?.choiceIds).toEqual([TOMATO]);
  });

  it('drops choices whose option or group left the card, and keeps the draft otherwise', () => {
    const start = ok(addItem(createDraft(DRAFT, 'pickup'), PASTA, PASTA_ONLY, true));
    const draft = {
      ...start,
      lines: start.lines.map((l) => ({ ...l, choiceIds: [SPAGHETTI, TOMATO] })),
    };
    expect(withKnownChoices(draft, () => CARD)).toBe(draft);
    // Spaghetti ist nicht mehr auf der Karte, die Gruppe „Sauce“ ganz weg.
    const pruned = withKnownChoices(draft, () => [RIGATONI]);
    expect(pruned.lines.map((l) => l.choiceIds)).toEqual([[]]);
    // Ohne Karte für dieses Gericht bleibt alles, wie es ist.
    expect(withKnownChoices(draft, () => undefined)).toBe(draft);
  });

  it('counts the choice when comparing pieces, and gives a new piece no choice', () => {
    const draft = ok(addItem(createDraft(DRAFT, 'pickup'), PASTA, PASTA_ONLY, true));
    const lineId = draft.lines[0]?.lineId ?? '';
    const chosen = piecesOk(setPieceChoice(draft, opened(draft, lineId), RIGATONI, noodles, CARD));
    const more = piecesOk(addPiece(chosen.draft, chosen.group));
    const [first, second] = more.group.pieces;
    expect(second?.choiceIds).toEqual([]);
    expect(first !== undefined && second !== undefined && sameLine(first, second)).toBe(false);
  });
});
