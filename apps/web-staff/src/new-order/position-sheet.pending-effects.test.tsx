import { fireEvent, screen } from '@testing-library/react';
import { useState } from 'react';
import { describe, expect, it } from 'vitest';
import { OrderingMenuSchema, type OrderingMenuItem } from '@fluvo/schemas';
import { renderForPendingEffects } from '../../test/pending-effects';
import { PositionSheet } from './PositionSheet';
import { expandExtras, extrasCollapse, extrasToggle } from './extras-list.test-support';
import type { DraftLine } from './order-draft';

// Fokus im Positionsblatt, wenn beim Tipp noch Effekte eines früheren Zeichnens ausstehen (etwa nach einer neuen
// Vorschau): Er geht trotzdem auf das Ziel, das erst durch den Tipp entsteht, und nie ins Leere. Erfundene
// Testdaten.

const ITEM_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const SIZE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const CHEESE = '0b8b0b8b-0b8b-4b8b-8b8b-000000000001';
const SALAMI = '0b8b0b8b-0b8b-4b8b-8b8b-000000000002';
const GONE_OPTION = '0b8b0b8b-0b8b-4b8b-8b8b-999999999999';
const ONION = '0c9c0c9c-0c9c-4c9c-8c9c-000000000001';
const GONE_INGREDIENT = '0c9c0c9c-0c9c-4c9c-8c9c-999999999999';

interface Card {
  readonly options?: boolean;
  readonly ingredients?: boolean;
}

function itemOf({ options = false, ingredients = false }: Card): OrderingMenuItem {
  const menu = OrderingMenuSchema.parse({
    categories: [
      {
        id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000001',
        name: 'Pizza',
        items: [
          {
            id: ITEM_ID,
            name: 'Pizza Funghi (erfunden)',
            item_number: '23',
            available: true,
            variants: [{ id: SIZE, name: 'groß', price_cents: 1150 }],
            options: options
              ? [
                  {
                    id: CHEESE,
                    name: 'Käse (erfunden)',
                    surcharges: [{ variant_id: SIZE, surcharge_cents: 150 }],
                  },
                  {
                    id: SALAMI,
                    name: 'Salami (erfunden)',
                    surcharges: [{ variant_id: SIZE, surcharge_cents: 150 }],
                  },
                ]
              : [],
            ingredients: ingredients
              ? [{ id: ONION, name: 'Zwiebeln (erfunden)', credit_cents: 0 }]
              : [],
          },
        ],
      },
    ],
    incomplete: [],
  });
  const item = menu.categories[0]?.items[0];
  if (item === undefined) throw new Error('test setup: Karte');
  return item;
}

function piece(lineId: string, over: Partial<DraftLine> = {}): DraftLine {
  return {
    lineId,
    itemId: ITEM_ID,
    variantId: SIZE,
    quantity: 1,
    choiceIds: [],
    optionIds: [],
    removedIngredientIds: [],
    note: '',
    ...over,
  };
}

// Das Blatt mit echtem Stand: Was ein Tipp ändert, steht danach da.
function Sheet({
  item,
  initial,
}: {
  readonly item: OrderingMenuItem;
  readonly initial: readonly DraftLine[];
}) {
  const [pieces, setPieces] = useState(initial);
  const [selected, setSelected] = useState(initial[0]?.lineId ?? null);
  const line = pieces.find((p) => p.lineId === selected) ?? pieces[0];
  const variant = item.variants[0];
  if (line === undefined || variant === undefined) throw new Error('test setup: Stück');
  const patch = (change: (line: DraftLine) => Partial<DraftLine>) =>
    setPieces((all) => all.map((p) => (p.lineId === line.lineId ? { ...p, ...change(p) } : p)));
  return (
    <PositionSheet
      item={item}
      variant={variant}
      categoryName="Pizza"
      group={{ itemId: ITEM_ID, pieces, selected: line.lineId, nextLineNo: pieces.length + 1 }}
      line={line}
      preview={{ kind: 'pending' }}
      amounts={null}
      notice={null}
      onSelectPiece={setSelected}
      onChoose={() => false}
      onAddPiece={() => {
        const added = piece(`line-${pieces.length + 1}`);
        setPieces([...pieces, added]);
        setSelected(added.lineId);
        return true;
      }}
      onRemovePiece={(pieceId) => {
        const left = pieces.filter((p) => p.lineId !== pieceId);
        setPieces(left);
        setSelected(left[0]?.lineId ?? null);
      }}
      onChangeVariant={() => true}
      onAddOption={(option) => {
        patch((p) => ({ optionIds: [...p.optionIds, option.id] }));
        return true;
      }}
      onRemoveOption={(id) => patch((p) => ({ optionIds: p.optionIds.filter((o) => o !== id) }))}
      onAddRemoval={(ingredient) => {
        patch((p) => ({ removedIngredientIds: [...p.removedIngredientIds, ingredient.id] }));
        return true;
      }}
      onRemoveRemoval={(id) =>
        patch((p) => ({ removedIngredientIds: p.removedIngredientIds.filter((i) => i !== id) }))
      }
      onNoteChange={() => undefined}
      onDone={() => undefined}
      onRemove={() => undefined}
    />
  );
}

function setup(card: Card, initial: readonly DraftLine[]) {
  const item = itemOf(card);
  return renderForPendingEffects(() => <Sheet item={item} initial={initial} />);
}

function sheetHeading(): HTMLElement {
  return screen.getByRole('heading', { name: /Pizza Funghi/ });
}

describe('Fokus im Positionsblatt mit ausstehenden Effekten', () => {
  it('geht beim Zuklappen der Extras auf ihren Knopf', async () => {
    const { tapBeforeEffects } = setup({ options: true }, [piece('line-1')]);
    expandExtras(document.body);

    await tapBeforeEffects(() => extrasCollapse(document.body).click());

    expect(document.activeElement).toBe(extrasToggle(document.body));
  });

  it('geht nach dem Abhaken auf die Überschrift, wenn die Zeile dabei wegfällt', async () => {
    const { tapBeforeEffects } = setup({ options: true }, [
      piece('line-1', { optionIds: [GONE_OPTION] }),
    ]);
    expandExtras(document.body);
    const gone = screen.getByRole('checkbox', { name: /nicht mehr auf der Karte/ });

    await tapBeforeEffects(() => gone.click());

    expect(gone.isConnected).toBe(false);
    expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Extras' }));
  });

  it('geht mit dem letzten Extra, das es nicht mehr gibt, auf die Überschrift des Blatts', async () => {
    const { tapBeforeEffects } = setup({}, [piece('line-1', { optionIds: [GONE_OPTION] })]);
    expandExtras(document.body);

    await tapBeforeEffects(() =>
      screen.getByRole('checkbox', { name: /nicht mehr auf der Karte/ }).click(),
    );

    expect(document.activeElement).toBe(sheetHeading());
  });

  it('geht mit „Noch ein Stück“ auf das neue Stück', async () => {
    const { tapBeforeEffects } = setup({}, [piece('line-1')]);

    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Noch ein Stück' }).click());

    expect(document.activeElement).toBe(screen.getByRole('button', { name: /^Stück 2:/ }));
  });

  it('geht nach dem Entfernen des gewählten Stücks auf das verbleibende', async () => {
    const { tapBeforeEffects } = setup({}, [piece('line-1'), piece('line-2'), piece('line-3')]);

    await tapBeforeEffects(() => screen.getByRole('button', { name: 'Stück 1 entfernen' }).click());

    const chosen = document.querySelector('.piece[aria-pressed="true"]');
    expect(chosen).not.toBeNull();
    expect(document.activeElement).toBe(chosen);
  });

  it('geht mit der letzten Zutat unter „Ohne“ auf ihre Zeile', async () => {
    const { tapBeforeEffects } = setup({ ingredients: true }, [piece('line-1')]);

    await tapBeforeEffects(() =>
      fireEvent.change(screen.getByRole('combobox', { name: 'Ohne' }), {
        target: { value: ONION },
      }),
    );

    expect(document.activeElement).toBe(
      screen.getByRole('button', { name: 'ohne Zwiebeln (erfunden) zurücknehmen' }),
    );
  });

  it('geht nach dem Zurücknehmen der letzten Zutat auf die Auswahl', async () => {
    const { tapBeforeEffects } = setup({ ingredients: true }, [
      piece('line-1', { removedIngredientIds: [ONION] }),
    ]);

    await tapBeforeEffects(() =>
      screen.getByRole('button', { name: 'ohne Zwiebeln (erfunden) zurücknehmen' }).click(),
    );

    expect(document.activeElement).toBe(screen.getByRole('combobox', { name: 'Ohne' }));
  });

  it('geht mit der letzten Zutat, die es nicht mehr gibt, auf die Überschrift des Blatts', async () => {
    const { tapBeforeEffects } = setup({}, [
      piece('line-1', { removedIngredientIds: [GONE_INGREDIENT] }),
    ]);

    await tapBeforeEffects(() =>
      screen.getByRole('button', { name: /nicht mehr auf der Karte entfernen$/ }).click(),
    );

    expect(document.activeElement).toBe(sheetHeading());
  });
});
