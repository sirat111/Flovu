import { fireEvent, render, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it, vi } from 'vitest';
import { OrderingMenuSchema, type OrderingMenu } from '@fluvo/schemas';
import { PositionSheet } from './PositionSheet';
import type { DraftLine } from './order-draft';
import { extrasCollapse, extrasToggle, showExtras } from './extras-list.test-support';

// Tipp-Schutz des Positionsblatts, wie bei der Rückfrage: Ein Klick auf „Fertig“, „Position entfernen“,
// das Kästchen eines Extras, eine Größe, ein Stück, „Alle“, „Noch ein Stück“, „Stück … entfernen“ oder den
// Schleier zählt nur, wenn seit dem Einhängen ein
// `pointerdown` im Blatt kam (gleich welcher Zeiger), und nie als zweiter Klick einer Klickfolge (`detail` > 1). So löst
// der zweite Tipp eines Doppeltipps auf die Position, die das Blatt öffnet, nichts im Blatt aus. Ein
// Klick über die Tastatur (`detail` 0) oder einer Bedienhilfe (`pointerId` < 0) bleibt frei; die
// `pointerId` eines Fingers wird nicht abgeglichen. Erfundene Testdaten.

const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const FUNGHI_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';
const CHEESE = '0b8b0b8b-0b8b-4b8b-8b8b-000000000001';
const CHEESE_NAME = 'Extra Käse (erfunden)';
const ONION = '0b8b0b8b-0b8b-4b8b-8b8b-000000000002';
const ONION_NAME = 'Zwiebeln (erfunden)';

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000001',
      name: 'Pizza',
      items: [
        {
          id: FUNGHI_ID,
          name: 'Pizza Funghi (erfunden)',
          item_number: '23',
          available: true,
          variants: [
            { id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 },
            { id: FUNGHI_SMALL, name: 'klein', price_cents: 850 },
          ],
          options: [
            {
              id: CHEESE,
              name: CHEESE_NAME,
              surcharges: [{ variant_id: FUNGHI_LARGE, surcharge_cents: 150 }],
            },
            {
              id: ONION,
              name: ONION_NAME,
              surcharges: [{ variant_id: FUNGHI_LARGE, surcharge_cents: 80 }],
            },
          ],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

// Position mit gewähltem Extra: Das Kästchen „Extra Käse (erfunden)“ ist angehakt, „Zwiebeln (erfunden)“ nicht.
const LINE: DraftLine = {
  lineId: 'line-1',
  itemId: FUNGHI_ID,
  variantId: FUNGHI_LARGE,
  quantity: 1,
  choiceIds: [],
  optionIds: [CHEESE],
  removedIngredientIds: [],
  note: '',
};

// Ein zweites Stück: das Blatt zeigt dazu „Alle“ und „Stück 2 entfernen“.
const SECOND_PIECE: DraftLine = { ...LINE, lineId: 'line-2', optionIds: [] };

function Opener({
  onDone,
  onRemove,
  onAddOption,
  onRemoveOption,
  onChangeVariant,
  onSelectPiece,
  onAddPiece,
  onRemovePiece,
  pieces = [LINE],
}: {
  readonly onDone: () => void;
  readonly onRemove: () => void;
  readonly onAddOption?: (optionId: string) => void;
  readonly onRemoveOption: (optionId: string) => void;
  readonly onChangeVariant: (variantId: string) => void;
  readonly onSelectPiece?: (pieceId: string | null) => void;
  readonly onAddPiece?: () => void;
  readonly onRemovePiece?: (pieceId: string) => void;
  readonly pieces?: readonly DraftLine[];
}) {
  const [open, setOpen] = useState(false);
  const item = MENU.categories[0]?.items[0];
  const variant = item?.variants[0];
  if (item === undefined || variant === undefined) throw new Error('test setup: Karte');
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Position öffnen
      </button>
      {open ? (
        <PositionSheet
          item={item}
          variant={variant}
          categoryName="Pizza"
          group={{ itemId: FUNGHI_ID, pieces, selected: LINE.lineId, nextLineNo: 3 }}
          line={LINE}
          preview={{ kind: 'pending' }}
          amounts={null}
          notice={null}
          onSelectPiece={(pieceId) => onSelectPiece?.(pieceId)}
          onChoose={() => false}
          onAddPiece={() => {
            onAddPiece?.();
            return true;
          }}
          onRemovePiece={(pieceId) => onRemovePiece?.(pieceId)}
          onChangeVariant={(variantId) => {
            onChangeVariant(variantId);
            return true;
          }}
          onAddOption={(option) => {
            onAddOption?.(option.id);
            return true;
          }}
          onRemoveOption={(optionId) => onRemoveOption(optionId)}
          onAddRemoval={() => true}
          onRemoveRemoval={() => undefined}
          onNoteChange={() => undefined}
          onDone={() => {
            onDone();
            setOpen(false);
          }}
          onRemove={onRemove}
        />
      ) : null}
    </>
  );
}

// Blatt mit zwei Stücken: `Alle`, je Stück ein Knopf und „Stück 2 entfernen“.
function setupPieces() {
  const onSelectPiece = vi.fn();
  const onAddPiece = vi.fn();
  const onRemovePiece = vi.fn();
  render(
    <Opener
      onDone={vi.fn()}
      onRemove={vi.fn()}
      onRemoveOption={vi.fn()}
      onChangeVariant={vi.fn()}
      onSelectPiece={onSelectPiece}
      onAddPiece={onAddPiece}
      onRemovePiece={onRemovePiece}
      pieces={[LINE, SECOND_PIECE]}
    />,
  );
  return { onSelectPiece, onAddPiece, onRemovePiece };
}

function secondPiece(): HTMLElement {
  return screen.getByRole('button', { name: /^Stück 2:/ });
}

function allPieces(): HTMLElement {
  return screen.getByRole('button', { name: /^Alle alle 2/ });
}

function addPieceButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Noch ein Stück' });
}

function removePieceButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Stück 2 entfernen' });
}

function setup() {
  const onDone = vi.fn();
  const onRemove = vi.fn();
  const onAddOption = vi.fn();
  const onRemoveOption = vi.fn();
  const onChangeVariant = vi.fn();
  render(
    <Opener
      onDone={onDone}
      onRemove={onRemove}
      onAddOption={onAddOption}
      onRemoveOption={onRemoveOption}
      onChangeVariant={onChangeVariant}
    />,
  );
  return { onDone, onRemove, onAddOption, onRemoveOption, onChangeVariant };
}

function doneButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Fertig' });
}

function removeButton(): HTMLElement {
  return screen.getByRole('button', { name: 'Position entfernen' });
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

// Die Kästchen stehen erst in der aufgeklappten Liste. Aufgeklappt wird über die Tastatur (`detail` 0): Das zählt
// ohne Berührung und lässt den Stand des Tipp-Schutzes, wie er ist.
function extraButton(name: string): HTMLElement {
  showExtras(document.body);
  return screen.getByRole('checkbox', { name: new RegExp(`^${escape(name)}`) });
}

// Angehakt: Ein Tipp hakt ab.
function removeExtraButton(): HTMLElement {
  return extraButton(CHEESE_NAME);
}

// Nicht angehakt: Ein Tipp hakt an.
function addExtraButton(): HTMLElement {
  return extraButton(ONION_NAME);
}

function extrasToggleButton(): HTMLElement {
  return extrasToggle(document.body);
}

function extrasCollapseButton(): HTMLElement {
  return extrasCollapse(document.body);
}

function sizeButton(): HTMLElement {
  return screen.getByRole('button', { name: /^klein\s/ });
}

function scrim(): HTMLElement {
  const el = document.querySelector('.scrim');
  if (!(el instanceof HTMLElement)) throw new Error('kein Schleier');
  return el;
}

// Der Tipp, der das Blatt öffnet: `pointerdown` vor dem Einhängen, `click` mit `detail` 1.
function openByTap(): void {
  const opener = screen.getByRole('button', { name: 'Position öffnen' });
  fireEvent.pointerDown(opener, { pointerId: 1, pointerType: 'touch', isPrimary: true });
  fireEvent.click(opener, { detail: 1 });
}

function touchDown(el: Element, pointerId = 1, isPrimary = true): void {
  fireEvent.pointerDown(el, { pointerId, pointerType: 'touch', isPrimary });
}

// Klick, wie ihn Chrome liefert: als PointerEvent mit der `pointerId` des auslösenden Zeigers.
function pointerClick(el: Element, init: { readonly detail: number; readonly pointerId: number }) {
  fireEvent(
    el,
    new PointerEvent('click', {
      bubbles: true,
      cancelable: true,
      composed: true,
      button: 0,
      pointerType: init.pointerId < 0 ? '' : 'touch',
      isPrimary: init.pointerId >= 0,
      ...init,
    }),
  );
}

describe('PositionSheet — Tipp-Schutz', () => {
  it('der zweite Klick einer Klickfolge auf „Position entfernen“ entfernt nichts', () => {
    const { onRemove } = setup();
    openByTap();

    touchDown(removeButton());
    fireEvent.click(removeButton(), { detail: 2 });

    expect(onRemove).not.toHaveBeenCalled();
  });

  it('ein Klick ohne pointerdown im Blatt nach dem Öffnen entfernt nichts und schließt nicht', () => {
    const { onDone, onRemove } = setup();
    openByTap();

    fireEvent.click(removeButton(), { detail: 1 });
    fireEvent.click(doneButton(), { detail: 1 });

    expect(onRemove).not.toHaveBeenCalled();
    expect(onDone).not.toHaveBeenCalled();
  });

  it('ein Klick auf den Schleier ohne pointerdown im Blatt schließt nicht', () => {
    const { onDone } = setup();
    openByTap();

    fireEvent.click(scrim(), { detail: 1 });

    expect(onDone).not.toHaveBeenCalled();
  });

  it('der zweite Klick einer Klickfolge auf ein angehaktes Extra hakt es nicht ab', () => {
    const { onRemoveOption } = setup();
    openByTap();

    touchDown(removeExtraButton());
    fireEvent.click(removeExtraButton(), { detail: 2 });

    expect(onRemoveOption).not.toHaveBeenCalled();
  });

  it('ein Klick ohne pointerdown im Blatt auf ein angehaktes Extra hakt es nicht ab', () => {
    const { onRemoveOption } = setup();
    openByTap();

    fireEvent.click(removeExtraButton(), { detail: 1 });

    expect(onRemoveOption).not.toHaveBeenCalled();
  });

  it('der zweite Klick einer Klickfolge auf ein offenes Extra hakt es nicht an', () => {
    const { onAddOption } = setup();
    openByTap();

    touchDown(addExtraButton());
    fireEvent.click(addExtraButton(), { detail: 2 });

    expect(onAddOption).not.toHaveBeenCalled();
  });

  it('ein Klick ohne pointerdown im Blatt auf ein offenes Extra hakt es nicht an', () => {
    const { onAddOption } = setup();
    openByTap();

    fireEvent.click(addExtraButton(), { detail: 1 });

    expect(onAddOption).not.toHaveBeenCalled();
  });

  it('ein normaler Tipp auf ein offenes Extra hakt es an', () => {
    const { onAddOption } = setup();
    openByTap();

    touchDown(addExtraButton());
    fireEvent.click(addExtraButton(), { detail: 1 });

    expect(onAddOption).toHaveBeenCalledWith(ONION);
  });

  it('ein normaler Tipp (pointerdown und click nach dem Öffnen) wirkt auf Extra, „Position entfernen“ und „Fertig“', () => {
    const { onDone, onRemove, onRemoveOption } = setup();
    openByTap();

    touchDown(removeExtraButton());
    fireEvent.click(removeExtraButton(), { detail: 1 });
    touchDown(removeButton());
    fireEvent.click(removeButton(), { detail: 1 });
    touchDown(doneButton());
    fireEvent.click(doneButton(), { detail: 1 });

    expect(onRemoveOption).toHaveBeenCalledWith(CHEESE);
    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('ein Tipp auf den Schleier nach pointerdown schließt', () => {
    const { onDone } = setup();
    openByTap();

    touchDown(scrim());
    fireEvent.click(scrim(), { detail: 1 });

    expect(onDone).toHaveBeenCalledTimes(1);
  });

  it('ein Klick über die Tastatur (detail 0) wirkt ohne pointerdown', () => {
    const { onDone, onRemove } = setup();
    openByTap();

    fireEvent.click(removeButton(), { detail: 0 });
    fireEvent.click(doneButton(), { detail: 0 });

    expect(onRemove).toHaveBeenCalledTimes(1);
    expect(onDone).toHaveBeenCalledTimes(1);
  });

  for (const [label, target, expected] of [
    ['„Fertig“', doneButton, 'done'],
    ['„Position entfernen“', removeButton, 'remove'],
    ['ein angehaktes Extra', removeExtraButton, 'removeOption'],
    ['ein offenes Extra', addExtraButton, 'addOption'],
    ['den Schleier', scrim, 'done'],
  ] as const) {
    it(`ein Klick einer Bedienhilfe (detail 1, pointerId -1) auf ${label} wirkt ohne pointerdown`, () => {
      const handlers = setup();
      openByTap();

      pointerClick(target(), { detail: 1, pointerId: -1 });

      expect(handlers.onDone).toHaveBeenCalledTimes(expected === 'done' ? 1 : 0);
      expect(handlers.onRemove).toHaveBeenCalledTimes(expected === 'remove' ? 1 : 0);
      expect(handlers.onRemoveOption).toHaveBeenCalledTimes(expected === 'removeOption' ? 1 : 0);
      expect(handlers.onAddOption).toHaveBeenCalledTimes(expected === 'addOption' ? 1 : 0);
    });
  }

  it('der zweite Klick einer Klickfolge zählt nie, auch mit pointerId -1', () => {
    const { onRemove } = setup();
    openByTap();

    pointerClick(removeButton(), { detail: 2, pointerId: -1 });

    expect(onRemove).not.toHaveBeenCalled();
  });

  it('der zweite Klick einer Klickfolge auf „Fertig“ oder den Schleier schließt nicht, auch nach pointerdown', () => {
    const { onDone } = setup();
    openByTap();

    touchDown(doneButton());
    fireEvent.click(doneButton(), { detail: 2 });
    touchDown(scrim());
    fireEvent.click(scrim(), { detail: 2 });

    expect(onDone).not.toHaveBeenCalled();
  });

  it('ein Klick über die Tastatur (detail 0) auf ein Extra wirkt ohne pointerdown', () => {
    const { onAddOption, onRemoveOption } = setup();
    openByTap();

    fireEvent.click(removeExtraButton(), { detail: 0 });
    fireEvent.click(addExtraButton(), { detail: 0 });

    expect(onRemoveOption).toHaveBeenCalledWith(CHEESE);
    expect(onAddOption).toHaveBeenCalledWith(ONION);
  });

  it('ein Klick ohne pointerdown im Blatt auf den Knopf der Extras klappt nicht auf', () => {
    setup();
    openByTap();

    fireEvent.click(extrasToggleButton(), { detail: 1 });

    expect(extrasToggleButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('der zweite Klick einer Klickfolge auf den Knopf der Extras klappt nicht auf, auch nach pointerdown', () => {
    setup();
    openByTap();

    touchDown(extrasToggleButton());
    fireEvent.click(extrasToggleButton(), { detail: 2 });

    expect(extrasToggleButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('ein normaler Tipp auf den Knopf der Extras klappt auf, einer auf den Pfeil-Knopf wieder zu', () => {
    setup();
    openByTap();

    touchDown(extrasToggleButton());
    fireEvent.click(extrasToggleButton(), { detail: 1 });
    expect(extrasCollapseButton().getAttribute('aria-expanded')).toBe('true');

    touchDown(extrasCollapseButton());
    fireEvent.click(extrasCollapseButton(), { detail: 1 });
    expect(extrasToggleButton().getAttribute('aria-expanded')).toBe('false');
  });

  it('ein Klick ohne pointerdown im Blatt auf den Pfeil-Knopf klappt nicht zu', () => {
    setup();
    openByTap();
    // Über die Tastatur aufgeklappt: Das zählt ohne Berührung und lässt den Tipp-Schutz, wie er ist.
    fireEvent.click(extrasToggleButton(), { detail: 0 });

    fireEvent.click(extrasCollapseButton(), { detail: 1 });

    expect(extrasCollapseButton().getAttribute('aria-expanded')).toBe('true');
  });

  it('der zweite Klick einer Klickfolge auf den Pfeil-Knopf klappt nicht zu, auch nach pointerdown', () => {
    setup();
    openByTap();
    fireEvent.click(extrasToggleButton(), { detail: 0 });

    touchDown(extrasCollapseButton());
    fireEvent.click(extrasCollapseButton(), { detail: 2 });

    expect(extrasCollapseButton().getAttribute('aria-expanded')).toBe('true');
  });

  it('ein Klick mit pointerId 0 und detail 1 ohne pointerdown zählt nicht (bewusst: Zeiger ohne Antippen im Blatt)', () => {
    const { onRemove } = setup();
    openByTap();

    pointerClick(removeButton(), { detail: 1, pointerId: 0 });

    expect(onRemove).not.toHaveBeenCalled();
  });

  it('ein Tipp mit nicht primärem Zeiger wirkt (der Handballen lag zuerst auf)', () => {
    const { onRemove } = setup();
    openByTap();

    touchDown(removeButton(), 2, false);
    pointerClick(removeButton(), { detail: 1, pointerId: 2 });

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('ein Klick mit anderer pointerId als das pointerdown wirkt (kein Aussperren)', () => {
    const { onRemove } = setup();
    openByTap();

    touchDown(removeButton(), 2);
    pointerClick(removeButton(), { detail: 1, pointerId: 1 });

    expect(onRemove).toHaveBeenCalledTimes(1);
  });

  it('nach Schließen und erneutem Öffnen zählt ein Klick ohne pointerdown nicht', () => {
    const { onDone, onRemove } = setup();
    openByTap();
    touchDown(doneButton());
    fireEvent.click(doneButton(), { detail: 1 });
    expect(onDone).toHaveBeenCalledTimes(1);

    openByTap();
    fireEvent.click(removeButton(), { detail: 1 });

    expect(onRemove).not.toHaveBeenCalled();
  });

  it('der zweite Klick einer Klickfolge auf eine Größe wechselt nicht, auch nach pointerdown', () => {
    const { onChangeVariant } = setup();
    openByTap();

    touchDown(sizeButton());
    fireEvent.click(sizeButton(), { detail: 2 });

    expect(onChangeVariant).not.toHaveBeenCalled();
  });

  it('ein Klick ohne pointerdown im Blatt auf eine Größe wechselt nicht', () => {
    const { onChangeVariant } = setup();
    openByTap();

    fireEvent.click(sizeButton(), { detail: 1 });

    expect(onChangeVariant).not.toHaveBeenCalled();
  });

  it('ein normaler Tipp (pointerdown und click nach dem Öffnen) wechselt die Größe', () => {
    const { onChangeVariant } = setup();
    openByTap();

    touchDown(sizeButton());
    fireEvent.click(sizeButton(), { detail: 1 });

    expect(onChangeVariant).toHaveBeenCalledTimes(1);
    expect(onChangeVariant).toHaveBeenCalledWith(FUNGHI_SMALL);
  });

  it('ein Klick über die Tastatur (detail 0) wechselt die Größe ohne pointerdown', () => {
    const { onChangeVariant } = setup();
    openByTap();

    fireEvent.click(sizeButton(), { detail: 0 });

    expect(onChangeVariant).toHaveBeenCalledWith(FUNGHI_SMALL);
  });

  it('ein Klick einer Bedienhilfe (detail 1, pointerId -1) wechselt die Größe ohne pointerdown', () => {
    const { onChangeVariant } = setup();
    openByTap();

    pointerClick(sizeButton(), { detail: 1, pointerId: -1 });

    expect(onChangeVariant).toHaveBeenCalledWith(FUNGHI_SMALL);
  });

  describe('Stücke', () => {
    const buttons: readonly (readonly [string, () => HTMLElement])[] = [
      ['ein Stück', secondPiece],
      ['„Alle“', allPieces],
      ['„Noch ein Stück“', addPieceButton],
      ['„Stück 2 entfernen“', removePieceButton],
    ];

    for (const [label, target] of buttons) {
      it(`ein Klick ohne pointerdown im Blatt auf ${label} wirkt nicht`, () => {
        const { onSelectPiece, onAddPiece, onRemovePiece } = setupPieces();
        openByTap();

        fireEvent.click(target(), { detail: 1 });

        expect(onSelectPiece).not.toHaveBeenCalled();
        expect(onAddPiece).not.toHaveBeenCalled();
        expect(onRemovePiece).not.toHaveBeenCalled();
      });

      it(`der zweite Klick einer Klickfolge auf ${label} wirkt nicht, auch nach pointerdown`, () => {
        const { onSelectPiece, onAddPiece, onRemovePiece } = setupPieces();
        openByTap();
        touchDown(target());

        fireEvent.click(target(), { detail: 2 });

        expect(onSelectPiece).not.toHaveBeenCalled();
        expect(onAddPiece).not.toHaveBeenCalled();
        expect(onRemovePiece).not.toHaveBeenCalled();
      });
    }

    it('ein normaler Tipp wirkt auf Stück, „Alle“, „Noch ein Stück“ und „Stück 2 entfernen“', () => {
      const { onSelectPiece, onAddPiece, onRemovePiece } = setupPieces();
      openByTap();

      touchDown(secondPiece());
      fireEvent.click(secondPiece(), { detail: 1 });
      expect(onSelectPiece).toHaveBeenLastCalledWith(SECOND_PIECE.lineId);

      touchDown(allPieces());
      fireEvent.click(allPieces(), { detail: 1 });
      expect(onSelectPiece).toHaveBeenLastCalledWith(null);

      touchDown(addPieceButton());
      fireEvent.click(addPieceButton(), { detail: 1 });
      expect(onAddPiece).toHaveBeenCalledTimes(1);

      touchDown(removePieceButton());
      fireEvent.click(removePieceButton(), { detail: 1 });
      expect(onRemovePiece).toHaveBeenCalledWith(SECOND_PIECE.lineId);
    });

    it('ein Klick über die Tastatur (detail 0) und einer Bedienhilfe (pointerId -1) wirken ohne pointerdown', () => {
      const { onSelectPiece, onAddPiece } = setupPieces();
      openByTap();

      fireEvent.click(allPieces(), { detail: 0 });
      expect(onSelectPiece).toHaveBeenLastCalledWith(null);

      pointerClick(addPieceButton(), { detail: 1, pointerId: -1 });
      expect(onAddPiece).toHaveBeenCalledTimes(1);
    });
  });
});
