import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { NewOrderPage } from './NewOrderPage';
import {
  addItem,
  changeQuantity,
  createDraft,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { withExtra } from './draft-lines.test-support';
import { expandExtras, extrasCollapse, extrasToggle } from './extras-list.test-support';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Die Extras des Positionsblatts sind eine aufklappbare Liste (Prototyp annahme-bestellung `pos-extra-toggle`): zu
// ein Knopf im Aussehen der Auswahlliste, der die Wahl nennt; aufgeklappt steht an seiner Stelle, im selben Feld,
// das Suchfeld „Extra suchen“ mit einem Pfeil-Knopf zum Zuklappen, darunter die Kästchen, offen bis zum Zuklappen.
// Das gilt bei jeder Zahl von Extras. Die Suche filtert am Wortanfang mit der Such-Normalisierung der
// Artikelsuche („sal“ trifft „Scharfe Salami“, „ami“ nicht); bei leerer Suche stehen alle da. Gewählte Extras,
// die die Suche nicht trifft, stehen unter „Schon gewählt“ und lassen sich dort abhaken. Die Trefferzeile ist eine
// Statusmeldung und ändert sich erst nach kurzer Ruhe, nicht bei jedem Tastendruck. „Suche leeren“ und Escape
// leeren die Suche, das Blatt bleibt offen. Beim Öffnen eines anderen Gerichts ist die Suche leer. Die Uhr ist
// gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000e7';

const PIZZA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000001';
const MANY_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000041';
const OTHER_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000042';
const FEW_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000043';
const MANY_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000004101';
const OTHER_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000004201';
const FEW_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000004301';
const ONE_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000045';
const ONE_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000004501';
const SIZES_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000044';
const SIZES_SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000004401';
const SIZES_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000004402';
// Ein Extra, das im Entwurf steht, aber nicht mehr auf der Karte.
const GONE_ID = '0b8b0b8b-0b8b-4b8b-8b8b-999999999999';

const MANY = 'Pizza Vielfalt (erfunden)';
const OTHER = 'Pizza Bunt (erfunden)';
const FEW = 'Pizza Schlicht (erfunden)';
const ONE = 'Pizza Einzeln (erfunden)';
const SIZES = 'Pizza Wechsel (erfunden)';

const EXTRA_NAMES = [
  'Scharfe Salami (erfunden)',
  'Salami (erfunden)',
  'Champignons (erfunden)',
  'Extra Käse (erfunden)',
  'Zwiebeln (erfunden)',
  'Paprika (erfunden)',
  'Oliven (erfunden)',
  'Rucola (erfunden)',
] as const;

function optionId(prefix: string, n: number): string {
  return `0b8b0b8b-0b8b-4b8b-8b8b-${prefix}${String(n).padStart(8, '0')}`;
}

function options(prefix: string, variantId: string, count: number) {
  return EXTRA_NAMES.slice(0, count).map((name, n) => ({
    id: optionId(prefix, n),
    name,
    surcharges: [{ variant_id: variantId, surcharge_cents: 100 + n * 10 }],
  }));
}

const ONION_ID = optionId('4100', 4);

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PIZZA_ID,
      name: 'Pizza',
      items: [
        {
          id: MANY_ID,
          name: MANY,
          item_number: '41',
          available: true,
          variants: [{ id: MANY_ONLY, name: 'normal', price_cents: 1200 }],
          options: options('4100', MANY_ONLY, 8),
          ingredients: [],
        },
        {
          id: OTHER_ID,
          name: OTHER,
          item_number: '42',
          available: true,
          variants: [{ id: OTHER_ONLY, name: 'normal', price_cents: 1100 }],
          options: options('4200', OTHER_ONLY, 7),
          ingredients: [],
        },
        {
          id: FEW_ID,
          name: FEW,
          item_number: '43',
          available: true,
          variants: [{ id: FEW_ONLY, name: 'normal', price_cents: 900 }],
          options: options('4300', FEW_ONLY, 2),
          ingredients: [],
        },
        {
          id: ONE_ID,
          name: ONE,
          item_number: '45',
          available: true,
          variants: [{ id: ONE_ONLY, name: 'normal', price_cents: 800 }],
          options: options('4500', ONE_ONLY, 1),
          ingredients: [],
        },
        {
          id: SIZES_ID,
          name: SIZES,
          item_number: '44',
          available: true,
          variants: [
            { id: SIZES_SMALL, name: 'klein', price_cents: 900 },
            { id: SIZES_LARGE, name: 'groß', price_cents: 1300 },
          ],
          // Groß hat alle 8 Extras, klein nur die ersten 6.
          options: options('4400', SIZES_LARGE, 8).map((option, n) =>
            n < 6
              ? {
                  ...option,
                  surcharges: [
                    ...option.surcharges,
                    { variant_id: SIZES_SMALL, surcharge_cents: 80 },
                  ],
                }
              : option,
          ),
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

function answerFor(draft: OrderQuoteDraft): PreviewOrderResult {
  const total = 1234;
  return {
    status: 'ok',
    preview: OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'pickup',
        goods: {
          ok: true,
          lines: draft.items.map((item) => ({
            item_name: MANY,
            item_number: '41',
            variant_name: 'normal',
            quantity: item.quantity,
            unit_price_cents: total,
            tax_rate: 'reduced',
            piece_total_cents: total,
            line_total_cents: total,
            tax_cents: 0,
            options_snapshot: [],
            ...LINE_WITHOUT_REMOVALS,
          })),
          item_totals: itemTotalsFor(draft.items, () => total),
          subtotal_cents: total,
          tax_cents: 0,
        },
        charge: { kind: 'collect', computed_total_cents: total, exceeds_limits: false },
      },
      verdict: { ok: true },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    }),
  };
}

function fakeApi(): NewOrderApi {
  return {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async previewOrder(draft) {
      return answerFor(draft);
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
    async getDeliveryPlaces() {
      return { status: 'ok', places: [], incompleteCount: 0 };
    },
    async searchMenu() {
      return { status: 'ok', suggestions: [] };
    },
    async searchStreets() {
      return { status: 'ok', suggestions: [] };
    },
  };
}

function DraftHolder({ initialDraft }: { readonly initialDraft: OrderDraft }) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={fakeApi()}
      draft={draft}
      onDraftChange={(expected, next) => {
        if (draftRef.current !== expected) return false;
        draftRef.current = next;
        setDraft(next);
        return true;
      }}
      previewDelayMs={DELAY_MS}
      connection="online"
      onSessionExpired={() => undefined}
      onDraftUpdate={() => undefined}
      onBeginSend={() => false}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => undefined}
    />
  );
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function draftOf(...items: readonly (readonly [string, string])[]): OrderDraft {
  let draft = createDraft(DRAFT_ID, 'pickup');
  for (const [itemId, variantId] of items) draft = ok(addItem(draft, itemId, variantId));
  return draft;
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function escape(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

function sheet(): HTMLElement {
  return screen.getByRole('dialog');
}

async function openSheet(label: string): Promise<void> {
  fireEvent.click(
    within(ticket()).getByRole('button', {
      name: new RegExp(`^${escape(label)}.*: Extras und Notiz$`),
    }),
  );
  await advance();
}

async function closeWithDone(): Promise<void> {
  fireEvent.click(within(sheet()).getByRole('button', { name: 'Fertig' }));
  await advance();
}

function searchBox(): HTMLInputElement {
  const box = within(sheet()).getByRole('searchbox', { name: 'Extra suchen' });
  if (!(box instanceof HTMLInputElement)) throw new Error('kein Suchfeld');
  return box;
}

function type(text: string): void {
  fireEvent.change(searchBox(), { target: { value: text } });
}

function extraBox(name: string): HTMLElement {
  return within(sheet()).getByRole('checkbox', { name: new RegExp(`^${escape(name)}`) });
}

// Namen der Kästchen in einer Gruppe, in der Reihenfolge im Blatt.
function namesIn(groupName: string): string[] {
  const group = within(sheet()).getByRole('group', { name: groupName });
  return within(group)
    .getAllByRole('checkbox')
    .map((box) => (box.querySelector('.check__name')?.textContent ?? '').trim());
}

function hitsLine(): HTMLElement {
  const line = within(sheet())
    .getAllByRole('status')
    .find((element) => element.closest('section') !== null);
  if (line === undefined) throw new Error('keine Trefferzeile');
  return line;
}

const MANY_LABEL = `41 ${MANY}`;
const OTHER_LABEL = `42 ${OTHER}`;

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

function toggle(): HTMLElement {
  return extrasToggle(sheet());
}

function collapse(): HTMLElement {
  return extrasCollapse(sheet());
}

// Was gerade auf- oder zuklappt: zu der Knopf mit der Zusammenfassung, offen der Pfeil-Knopf. Je Zustand genau eines.
function expander(): HTMLElement {
  const [only, ...more] = Array.from(sheet().querySelectorAll<HTMLElement>('[aria-expanded]'));
  if (only === undefined || more.length > 0)
    throw new Error('nicht genau ein aufklappendes Element');
  return only;
}

// Der Bereich, den die Knöpfe auf- und zuklappen.
function extrasBody(): HTMLElement {
  const body = document.getElementById(expander().getAttribute('aria-controls') ?? '');
  if (body === null) throw new Error('kein Bereich der Extras');
  return body;
}

function toggleText(): string {
  return (toggle().textContent ?? '').replace(/\s+/g, ' ').trim();
}

const SPICY = EXTRA_NAMES[0];
const ONION = EXTRA_NAMES[4];

describe('Positionsblatt: Extras als aufklappbare Liste', () => {
  it('ist beim Öffnen zu: ein Knopf im Aussehen der Auswahlliste, Kästchen und Suche verborgen', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);

    const button = toggle();
    expect(expander()).toBe(button);
    expect(button.tagName).toBe('BUTTON');
    expect(button.getAttribute('type')).toBe('button');
    expect(button.getAttribute('aria-expanded')).toBe('false');
    expect(button.classList.contains('field__input')).toBe(true);
    expect(button.classList.contains('field__select')).toBe(true);
    expect(button.parentElement?.classList.contains('field__box')).toBe(true);
    expect(button.parentElement?.querySelector('.field__chevron')).not.toBeNull();
    expect(toggleText()).toBe('+ Extra hinzufügen');
    expect(extrasBody().hidden).toBe(true);
    expect(extrasBody().contains(button)).toBe(false);
    expect(within(sheet()).queryAllByRole('checkbox')).toEqual([]);
    expect(within(sheet()).queryByRole('searchbox')).toBeNull();
  });

  it('nennt zu, was gewählt ist, in der Reihenfolge der Karte', async () => {
    const draft = withExtra(
      withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', ONION_ID),
      'p1',
      optionId('4100', 0),
    );
    render(<DraftHolder initialDraft={draft} />);
    await advance();
    await openSheet(MANY_LABEL);

    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(toggleText()).toBe(`2 gewählt: ${SPICY}, ${ONION}`);
  });

  it('zählt und nennt auch ein gewähltes Extra, das nicht mehr auf der Karte steht', async () => {
    const draft = withExtra(
      withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', GONE_ID),
      'p1',
      ONION_ID,
    );
    render(<DraftHolder initialDraft={draft} />);
    await advance();
    await openSheet(MANY_LABEL);

    expect(toggleText()).toBe(`2 gewählt: ${ONION}, Extra nicht mehr auf der Karte`);
  });

  it('zählt bei „Alle“ ein Extra mit, das nur ein Teil der Stücke hat', async () => {
    const draft = ok(
      addItem(withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', ONION_ID), MANY_ID, MANY_ONLY),
    );
    render(<DraftHolder initialDraft={draft} />);
    await advance();
    const [first] = within(ticket()).getAllByRole('button', { name: /: Extras und Notiz$/ });
    if (first === undefined) throw new Error('test setup: keine Position');
    fireEvent.click(first);
    await advance();

    fireEvent.click(within(sheet()).getByRole('button', { name: /^Alle alle 2 gleich ändern$/ }));
    await advance();

    expect(toggleText()).toBe(`1 gewählt: ${ONION}`);
  });

  it('heißt für Vorleser nach der Überschrift „Extras“ und trägt den vollen Text', async () => {
    const draft = withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', ONION_ID);
    render(<DraftHolder initialDraft={draft} />);
    await advance();
    await openSheet(MANY_LABEL);

    expect(within(sheet()).getByRole('button', { name: `Extras 1 gewählt: ${ONION}` })).toBe(
      toggle(),
    );
  });

  it('klappt auf: an der Stelle des Knopfs steht das Suchfeld mit dem Fokus, darunter die Kästchen', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    const box = toggle().parentElement;

    fireEvent.click(toggle());
    await advance();

    expect(
      within(sheet()).queryByRole('button', { name: /^Extras \+ Extra hinzufügen$/ }),
    ).toBeNull();
    const field = searchBox();
    expect(document.activeElement).toBe(field);
    // Derselbe Kasten wie zu, mit Lupe, Suchfeld und Pfeil-Knopf; kein zweites Suchfeld im Bereich darunter.
    expect(field.closest('.field__box')).toBe(box);
    expect(box?.querySelector('.icon')).not.toBeNull();
    expect(box?.contains(collapse())).toBe(true);
    expect(within(sheet()).getAllByRole('searchbox')).toEqual([field]);
    expect(extrasBody().contains(field)).toBe(false);
    expect(field.getAttribute('aria-controls')).toBe(extrasBody().id);
    expect(expander()).toBe(collapse());
    expect(collapse().getAttribute('aria-expanded')).toBe('true');
    expect(collapse().getAttribute('type')).toBe('button');
    expect(extrasBody().hidden).toBe(false);
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
    expect(within(extrasBody()).getByText('Aufpreis für „normal“.')).toBeDefined();
  });

  it('zeigt das Suchfeld bei jeder Zahl von Extras, auch bei zwei, mit dem Fokus darin', async () => {
    render(<DraftHolder initialDraft={draftOf([FEW_ID, FEW_ONLY])} />);
    await advance();
    await openSheet(`43 ${FEW}`);

    fireEvent.click(toggle());
    await advance();

    expect(within(sheet()).getAllByRole('checkbox')).toHaveLength(2);
    expect(document.activeElement).toBe(searchBox());
    type('zwie');
    await advance(DELAY_MS);
    expect(within(sheet()).queryAllByRole('checkbox')).toEqual([]);
    expect(hitsLine().textContent).toBe('Kein Extra mit „zwie“.');
    type('sal');
    await advance(DELAY_MS);
    expect(namesIn('Extras')).toEqual(['Scharfe Salami (erfunden)', 'Salami (erfunden)']);
    expect(hitsLine().textContent).toBe('2 von 2 Extras');
  });

  it('bleibt nach jedem Haken offen und nennt die Wahl nach dem Zuklappen im Knopf', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    await advance();

    fireEvent.click(extraBox(ONION));
    await advance();
    expect(expander()).toBe(collapse());
    fireEvent.click(extraBox(SPICY));
    await advance();

    expect(expander()).toBe(collapse());
    expect(extrasBody().hidden).toBe(false);
    expect(extraBox(ONION).getAttribute('aria-checked')).toBe('true');
    expect(extraBox(SPICY).getAttribute('aria-checked')).toBe('true');

    fireEvent.click(collapse());
    await advance();
    expect(toggleText()).toBe(`2 gewählt: ${SPICY}, ${ONION}`);
  });

  it('klappt über den Pfeil-Knopf zu: Suche leer, Bereich verborgen, Fokus auf dem Knopf mit der Wahl', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    await advance();
    type('sal');
    await advance(DELAY_MS);

    fireEvent.click(collapse());
    await advance(DELAY_MS);

    expect(expander()).toBe(toggle());
    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(extrasBody().hidden).toBe(true);
    expect(document.activeElement).toBe(toggle());
    expect(within(sheet()).queryByRole('searchbox')).toBeNull();
    expect(within(sheet()).queryByRole('button', { name: 'Extras zuklappen' })).toBeNull();

    fireEvent.click(toggle());
    await advance(DELAY_MS);

    expect(searchBox().value).toBe('');
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
    expect(hitsLine().textContent).toBe('8 Extras');
  });

  it('bleibt nach Escape im Suchfeld offen; Escape leert nur die Suche', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    await advance();
    type('sal');
    await advance();

    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(collapse().getAttribute('aria-expanded')).toBe('true');
    expect(searchBox().value).toBe('');
  });

  it('zählt beim zweiten Klick einer Klickfolge auf den Knopf nicht (Tipp-Schutz)', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);

    fireEvent.click(toggle(), { detail: 2 });
    await advance();

    expect(toggle().getAttribute('aria-expanded')).toBe('false');
  });

  it('zählt beim zweiten Klick einer Klickfolge auf den Pfeil-Knopf nicht (Tipp-Schutz)', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    await advance();

    fireEvent.click(collapse(), { detail: 2 });
    await advance();

    expect(collapse().getAttribute('aria-expanded')).toBe('true');
    expect(extrasBody().hidden).toBe(false);
  });

  it('ist beim erneuten Öffnen des Blatts wieder zu, auch mit gewählten Extras', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    await advance();
    fireEvent.click(extraBox(ONION));
    await advance();
    await closeWithDone();

    await openSheet(MANY_LABEL);

    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(extrasBody().hidden).toBe(true);
    expect(toggleText()).toBe(`1 gewählt: ${ONION}`);
  });

  it('ist nach dem Wechsel auf ein anderes Stück wieder zu', async () => {
    render(
      <DraftHolder initialDraft={ok(changeQuantity(draftOf([MANY_ID, MANY_ONLY]), 'p1', 1))} />,
    );
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    await advance();

    fireEvent.click(within(sheet()).getByRole('button', { name: /^Stück 2:/ }));
    await advance();

    expect(toggle().getAttribute('aria-expanded')).toBe('false');
    expect(extrasBody().hidden).toBe(true);
  });
});

describe('Positionsblatt: Suche in den Extras', () => {
  it('steht im Feld über der Liste, beschriftet „Extra suchen“, ohne Autovervollständigen', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());

    const box = searchBox();
    expect(box.type).toBe('search');
    expect(box.autocomplete).toBe('off');
    expect(box.getAttribute('spellcheck')).toBe('false');
    expect(box.closest('.field__box')).not.toBeNull();
    expect(box.getAttribute('aria-describedby')).toBe(hitsLine().id);
    const firstBox = within(sheet()).getAllByRole('checkbox')[0];
    if (firstBox === undefined) throw new Error('keine Kästchen');
    expect(box.compareDocumentPosition(firstBox) & Node.DOCUMENT_POSITION_FOLLOWING).not.toBe(0);
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
  });

  it('steht auch bei wenigen Extras da', async () => {
    render(<DraftHolder initialDraft={draftOf([FEW_ID, FEW_ONLY])} />);
    await advance();
    await openSheet(`43 ${FEW}`);
    expandExtras(sheet());

    expect(searchBox().value).toBe('');
    expect(within(sheet()).getAllByRole('checkbox')).toHaveLength(2);
  });

  it('filtert am Wortanfang: „sal“ trifft „Scharfe Salami“ und „Salami“, „ami“ trifft nichts', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());

    type('sal');
    await advance();
    expect(namesIn('Extras')).toEqual(['Scharfe Salami (erfunden)', 'Salami (erfunden)']);

    type('ami');
    await advance();
    expect(within(sheet()).queryAllByRole('checkbox')).toEqual([]);
  });

  it('sucht wie die Artikelsuche ohne Rücksicht auf Groß- und Kleinschreibung und Rand-Leerraum', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());

    type('  KÄ ');
    await advance();

    expect(namesIn('Extras')).toEqual(['Extra Käse (erfunden)']);
  });

  it('zeigt bei leerer Suche wieder alle Extras', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    type('sal');
    await advance();

    type('');
    await advance();

    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
  });

  it('behält beim Tippen dasselbe Feld mit dem Fokus', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    const box = searchBox();
    box.focus();

    type('s');
    await advance();
    type('sa');
    await advance(DELAY_MS);

    expect(searchBox()).toBe(box);
    expect(document.activeElement).toBe(box);
    expect(box.value).toBe('sa');
  });

  it('hakt aus den Treffern an; Suche, Treffer und Fokus bleiben', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    type('sal');
    await advance();

    fireEvent.click(extraBox('Salami (erfunden)'));
    await advance();
    fireEvent.click(extraBox('Scharfe Salami (erfunden)'));
    await advance();

    expect(searchBox().value).toBe('sal');
    expect(namesIn('Extras')).toEqual(['Scharfe Salami (erfunden)', 'Salami (erfunden)']);
    expect(extraBox('Salami (erfunden)').getAttribute('aria-checked')).toBe('true');
    expect(extraBox('Scharfe Salami (erfunden)').getAttribute('aria-checked')).toBe('true');
    expect(document.activeElement).toBe(extraBox('Scharfe Salami (erfunden)'));
  });

  it('zeigt Gewähltes, das die Suche nicht trifft, unter „Schon gewählt“ zum Abhaken', async () => {
    render(<DraftHolder initialDraft={withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', ONION_ID)} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());

    type('sal');
    await advance();

    expect(namesIn('Extras')).toEqual(['Scharfe Salami (erfunden)', 'Salami (erfunden)']);
    expect(within(sheet()).getByText('Schon gewählt')).toBeDefined();
    expect(namesIn('Schon gewählt')).toEqual(['Zwiebeln (erfunden)']);
    expect(extraBox('Zwiebeln (erfunden)').getAttribute('aria-checked')).toBe('true');

    fireEvent.click(extraBox('Zwiebeln (erfunden)'));
    await advance();

    expect(within(sheet()).queryByRole('checkbox', { name: /^Zwiebeln/ })).toBeNull();
    expect(within(sheet()).queryByText('Schon gewählt')).toBeNull();
    // Die Zeile ist aus der Liste gefallen: Der Fokus geht auf die Überschrift, nicht ins Leere.
    expect(document.activeElement).toBe(within(sheet()).getByRole('heading', { name: 'Extras' }));
    expect((ticket().textContent ?? '').replace(/\s+/g, ' ')).not.toContain('+ Zwiebeln');
  });

  it('nennt ohne Suche kein „Schon gewählt“', async () => {
    render(<DraftHolder initialDraft={withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', ONION_ID)} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());

    expect(within(sheet()).queryByText('Schon gewählt')).toBeNull();
    expect(extraBox('Zwiebeln (erfunden)').getAttribute('aria-checked')).toBe('true');
  });

  it('nennt beim Aufklappen die Zahl der Extras in der Statuszeile, die das Suchfeld beschreibt', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);

    expandExtras(sheet());

    const line = hitsLine();
    expect(line.getAttribute('role')).toBe('status');
    expect(line.textContent).toBe('8 Extras');
    expect(document.activeElement).toBe(searchBox());
    expect(searchBox().getAttribute('aria-describedby')).toBe(line.id);
  });

  it('nennt bei genau einem Extra „1 Extra“', async () => {
    render(<DraftHolder initialDraft={draftOf([ONE_ID, ONE_ONLY])} />);
    await advance();
    await openSheet(`45 ${ONE}`);

    expandExtras(sheet());

    expect(hitsLine().textContent).toBe('1 Extra');
  });

  it('nennt nach dem Leeren der Suche sofort wieder die Gesamtzahl', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    type('sal');
    await advance(DELAY_MS);
    expect(hitsLine().textContent).toBe('2 von 8 Extras');

    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await advance();

    expect(hitsLine().textContent).toBe('8 Extras');
  });

  it('nennt die Trefferzahl als Statusmeldung erst nach kurzer Ruhe, nicht bei jedem Tastendruck', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    const line = hitsLine();
    expect(line.textContent).toBe('8 Extras');
    expect(searchBox().getAttribute('aria-describedby')).toBe(line.id);

    type('s');
    await advance(100);
    type('sa');
    await advance(100);
    type('sal');
    await advance(100);
    expect(hitsLine()).toBe(line);
    expect(line.textContent).toBe('8 Extras');

    await advance(DELAY_MS);
    expect(line.textContent).toBe('2 von 8 Extras');
  });

  it('sagt nach kurzer Ruhe, wenn kein Extra passt', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());

    type('ami');
    await advance(DELAY_MS);

    expect(hitsLine().textContent).toBe('Kein Extra mit „ami“.');
  });

  it('leert mit „Suche leeren“, zeigt alle Extras und setzt den Fokus ins Suchfeld', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    expect(within(sheet()).queryByRole('button', { name: 'Suche leeren' })).toBeNull();
    type('sal');
    await advance(DELAY_MS);

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Suche leeren' }));
    await advance(DELAY_MS);

    expect(searchBox().value).toBe('');
    expect(document.activeElement).toBe(searchBox());
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
    expect(hitsLine().textContent).toBe('8 Extras');
    expect(within(sheet()).queryByRole('button', { name: 'Suche leeren' })).toBeNull();
  });

  it('zählt beim zweiten Klick einer Klickfolge auf „Suche leeren“ nicht (Tipp-Schutz)', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    type('sal');
    await advance();

    fireEvent.click(within(sheet()).getByRole('button', { name: 'Suche leeren' }), { detail: 2 });
    await advance();

    expect(searchBox().value).toBe('sal');
  });

  it('leert mit Escape nur die Suche; das Blatt bleibt offen', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    searchBox().focus();
    type('sal');
    await advance();

    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).not.toBeNull();
    expect(searchBox().value).toBe('');
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
  });

  it('schließt mit Escape bei leerer Suche wie sonst', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    searchBox().focus();

    fireEvent.keyDown(searchBox(), { key: 'Escape' });
    await advance();

    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('ist beim Öffnen eines anderen Gerichts leer', async () => {
    render(<DraftHolder initialDraft={draftOf([MANY_ID, MANY_ONLY], [OTHER_ID, OTHER_ONLY])} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    type('sal');
    await advance();
    await closeWithDone();

    await openSheet(OTHER_LABEL);
    expandExtras(sheet());

    expect(searchBox().value).toBe('');
    expect(namesIn('Extras')).toEqual(EXTRA_NAMES.slice(0, 7));
  });

  it('zählt ein gewähltes Extra, das nicht mehr auf der Karte steht, nicht in „von m Extras“ mit', async () => {
    render(<DraftHolder initialDraft={withExtra(draftOf([MANY_ID, MANY_ONLY]), 'p1', GONE_ID)} />);
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    expect(hitsLine().textContent).toBe('8 Extras');

    type('sal');
    await advance(DELAY_MS);

    expect(hitsLine().textContent).toBe('2 von 8 Extras');
  });

  it('ist nach dem Wechsel auf ein anderes Stück oder „Alle“ leer; der Fokus bleibt auf dem Stück-Knopf', async () => {
    render(
      <DraftHolder initialDraft={ok(changeQuantity(draftOf([MANY_ID, MANY_ONLY]), 'p1', 1))} />,
    );
    await advance();
    await openSheet(MANY_LABEL);
    expandExtras(sheet());
    type('sal');
    await advance(DELAY_MS);

    const second = within(sheet()).getByRole('button', { name: /^Stück 2:/ });
    fireEvent.click(second);
    await advance(DELAY_MS);

    expect(second.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(second);
    expandExtras(sheet());
    expect(searchBox().value).toBe('');
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
    expect(hitsLine().textContent).toBe('8 Extras');

    type('sal');
    await advance(DELAY_MS);
    const all = within(sheet()).getByRole('button', { name: /^Alle alle 2 gleich ändern$/ });
    fireEvent.click(all);
    await advance(DELAY_MS);

    expect(all.getAttribute('aria-pressed')).toBe('true');
    expect(document.activeElement).toBe(all);
    expandExtras(sheet());
    expect(searchBox().value).toBe('');
    expect(namesIn('Extras')).toEqual([...EXTRA_NAMES]);
  });

  it('behält beim Wechsel der Größe Suchfeld und Suchtext; die Treffer folgen den Extras der Größe', async () => {
    render(<DraftHolder initialDraft={draftOf([SIZES_ID, SIZES_LARGE])} />);
    await advance();
    await openSheet(`44 ${SIZES}`);
    expandExtras(sheet());
    type('ru');
    await advance(DELAY_MS);
    expect(namesIn('Extras')).toEqual(['Rucola (erfunden)']);

    const sizeChip = (name: string) =>
      within(within(sheet()).getByRole('group', { name: 'Größe' })).getByRole('button', {
        name: new RegExp(`^${escape(name)}\\s`),
      });
    fireEvent.click(sizeChip('klein'));
    await advance(DELAY_MS);

    expect(collapse().getAttribute('aria-expanded')).toBe('true');
    expect(searchBox().value).toBe('ru');
    expect(within(sheet()).queryAllByRole('checkbox')).toEqual([]);
    expect(hitsLine().textContent).toBe('Kein Extra mit „ru“.');

    fireEvent.click(sizeChip('groß'));
    await advance(DELAY_MS);

    expect(searchBox().value).toBe('ru');
    expect(namesIn('Extras')).toEqual(['Rucola (erfunden)']);
    expect(hitsLine().textContent).toBe('1 von 8 Extras');
  });
});
