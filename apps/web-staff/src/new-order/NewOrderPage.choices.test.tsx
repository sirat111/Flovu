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
import { createDraft, type OrderDraft } from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Pflicht-Auswahl am Gericht (ADR 0055) auf „Neue Bestellung“: Antippen einer Pasta mit Wahlgruppe öffnet gleich
// das Positionsblatt mit der Wahl oben (Radiogruppe, Aufpreis nur angezeigt). Ohne Wahl ist die Position markiert
// („Nudelsorte wählen“), und „Weiter“ wie „Bestellung anlegen“ sind gesperrt. Gewählt steht nur der Name der Option
// am Zettel; Vorschau und Body nennen die ID. Ein neues Stück erbt die Wahl nicht. Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000c9';
const PASTA_CAT = '0f6f0f6f-0f6f-4f6f-8f6f-000000000003';
const PASTA_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000009';
const PASTA_ONLY = '0a7a0a7a-0a7a-4a7a-8a7a-000000000901';
const NOODLE = '0c9c0c9c-0c9c-4c9c-8c9c-000000000001';
const SPAGHETTI = '0d1d0d1d-0d1d-4d1d-8d1d-000000000001';
const RIGATONI = '0d1d0d1d-0d1d-4d1d-8d1d-000000000002';
const TAGLIATELLE = '0d1d0d1d-0d1d-4d1d-8d1d-000000000003';
const PASTA = 'Pasta della Casa (erfunden)';

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: PASTA_CAT,
      name: 'Pasta',
      items: [
        {
          id: PASTA_ID,
          name: PASTA,
          item_number: '9',
          available: true,
          variants: [{ id: PASTA_ONLY, name: 'Standard', price_cents: 990 }],
          options: [],
          ingredients: [],
          choice_groups: [
            {
              id: NOODLE,
              name: 'Nudelsorte',
              choices: [
                { id: SPAGHETTI, name: 'Spaghetti', surcharge_cents: 0 },
                { id: RIGATONI, name: 'Rigatoni', surcharge_cents: 0 },
                { id: TAGLIATELLE, name: 'Tagliatelle', surcharge_cents: 50 },
              ],
            },
          ],
        },
      ],
    },
  ],
  incomplete: [],
});

function answerFor(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: {
        ok: true,
        lines: draft.items.map((item) => ({
          item_name: PASTA,
          item_number: '9',
          variant_name: null,
          quantity: item.quantity,
          unit_price_cents: 990,
          tax_rate: 'reduced',
          piece_total_cents: 990,
          line_total_cents: 990 * item.quantity,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: itemTotalsFor(draft.items, (item) => 990 * item.quantity),
        subtotal_cents: 990,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: 990, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function fakeApi(preview?: (draft: OrderQuoteDraft) => PreviewOrderResult) {
  const previews: OrderQuoteDraft[] = [];
  const api: NewOrderApi = {
    async getMenu() {
      return { status: 'ok', menu: MENU };
    },
    async previewOrder(draft) {
      previews.push(draft);
      return preview === undefined ? answerFor(draft) : preview(draft);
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
  return { api, previews };
}

function DraftHolder({ api, initialDraft }: { api: NewOrderApi; initialDraft: OrderDraft }) {
  const [draft, setDraft] = useState(initialDraft);
  const draftRef = useRef(initialDraft);
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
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

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function ticket(): HTMLElement {
  return screen.getByRole('complementary', { name: 'Bestellzettel' });
}

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
  window.history.replaceState(null, '', '/');
});

// Wie ein Finger am Tablet: erst eine Berührung im Blatt, dann ein einfacher Klick.
function tap(element: HTMLElement): void {
  const dialog = element.closest<HTMLElement>('[role="dialog"]');
  if (dialog !== null) fireEvent.pointerDown(dialog);
  fireEvent.click(element, { detail: 1 });
}

async function addPasta(): Promise<void> {
  fireEvent.click(screen.getByRole('button', { name: /^9 Pasta della Casa.*aufnehmen$/ }));
  await advance();
}

describe('NewOrderPage: Pflicht-Auswahl am Gericht', () => {
  it('öffnet beim Aufnehmen das Blatt mit der Wahl oben, markiert die offene Position und sperrt „Weiter“', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    const dialog = screen.getByRole('dialog');
    const group = within(dialog).getByRole('radiogroup', { name: 'Nudelsorte' });
    expect(
      within(group)
        .getAllByRole('radio')
        .map((r) => r.textContent?.replace(/\s+/g, ' ').trim()),
    ).toEqual(['Spaghetti', 'Rigatoni', 'Tagliatelle +0,50 €']);
    expect(
      within(group)
        .getAllByRole('radio')
        .every((r) => r.getAttribute('aria-checked') === 'false'),
    ).toBe(true);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Fertig' }));
    await advance(DELAY_MS);
    expect(within(ticket()).getByText('Nudelsorte wählen')).toBeTruthy();
    const next = within(ticket()).getByRole('button', { name: /^Weiter/ });
    expect(next.getAttribute('aria-disabled')).toBe('true');
    expect(
      within(ticket()).getByText('Erst wählen: Nudelsorte bei Pasta della Casa (erfunden).'),
    ).toBeTruthy();
  });

  it('nimmt die Wahl in Vorschau und Zettel auf und lässt ein neues Stück ohne Wahl', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    tap(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Rigatoni' }));
    await advance(DELAY_MS);
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: PASTA_ID, variant_id: PASTA_ONLY, quantity: 1, choice_ids: [RIGATONI] },
    ]);
    expect(
      within(screen.getByRole('dialog'))
        .getByRole('radio', { name: 'Rigatoni' })
        .getAttribute('aria-checked'),
    ).toBe('true');
    fireEvent.click(
      within(screen.getByRole('dialog')).getByRole('button', { name: /Noch ein Stück/ }),
    );
    await advance(DELAY_MS);
    expect(
      within(screen.getByRole('dialog'))
        .getByRole('radio', { name: 'Rigatoni' })
        .getAttribute('aria-checked'),
    ).toBe('false');
    tap(within(screen.getByRole('dialog')).getByRole('radio', { name: 'Spaghetti' }));
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fertig' }));
    await advance(DELAY_MS);
    // Die Wahl steht nur mit ihrem Namen hinter Gericht und Größe, ohne „+“.
    expect(within(ticket()).getByText('9 Pasta della Casa (erfunden), Rigatoni')).toBeTruthy();
    expect(within(ticket()).getByText('9 Pasta della Casa (erfunden), Spaghetti')).toBeTruthy();
    expect(within(ticket()).queryByText('Nudelsorte wählen')).toBeNull();
    expect(
      within(ticket())
        .getByRole('button', { name: /^Weiter/ })
        .getAttribute('aria-disabled'),
    ).toBeNull();
  });

  it('wählt bei „Alle“ erst, wenn nicht alle Stücke die Option schon haben, und zeigt sie nur dann gewählt', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    const dialog = () => screen.getByRole('dialog');
    tap(within(dialog()).getByRole('radio', { name: 'Rigatoni' }));
    fireEvent.click(within(dialog()).getByRole('button', { name: /Noch ein Stück/ }));
    fireEvent.click(
      within(dialog()).getByRole('button', { name: /^Alle alle \d+ gleich ändern$/ }),
    );
    await advance(DELAY_MS);
    const rigatoni = within(dialog()).getByRole('radio', { name: 'Rigatoni' });
    expect(rigatoni.getAttribute('aria-checked')).toBe('false');
    // Ein Stück ohne Wahl: Die Gruppe gilt als offen und bittet um die Wahl.
    expect(within(dialog()).getByText('Bitte Nudelsorte wählen.')).toBeTruthy();
    tap(rigatoni);
    await advance(DELAY_MS);
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: PASTA_ID, variant_id: PASTA_ONLY, quantity: 2, choice_ids: [RIGATONI] },
    ]);
    expect(
      within(dialog()).getByRole('radio', { name: 'Rigatoni' }).getAttribute('aria-checked'),
    ).toBe('true');
  });

  it('sperrt den Reiter „Kunde“ wie „Weiter“, solange eine Wahl offen ist', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fertig' }));
    await advance(DELAY_MS);
    const tab = screen.getByRole('tab', { name: /Kunde/ });
    expect(tab.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(tab);
    await advance();
    expect(screen.getByRole('tab', { name: /Artikel/ }).getAttribute('aria-selected')).toBe('true');
  });

  it('führt die Wahl wie eine Radiogruppe: ein Tab-Halt, Pfeile wählen, Enter nicht, Leertaste schon', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    const group = within(screen.getByRole('dialog')).getByRole('radiogroup', {
      name: 'Nudelsorte',
    });
    expect(group.getAttribute('aria-required')).toBe('true');
    const radios = () => within(group).getAllByRole('radio');
    expect(radios().map((r) => r.tabIndex)).toEqual([0, -1, -1]);
    // Beim Öffnen steht der Fokus auf der Überschrift der ersten offenen Gruppe; eine zweite Leertaste wählt nichts.
    expect(document.activeElement).toBe(
      within(screen.getByRole('dialog')).getByRole('heading', { name: 'Nudelsorte' }),
    );
    fireEvent.keyDown(document.activeElement as HTMLElement, { key: ' ' });
    fireEvent.keyUp(document.activeElement as HTMLElement, { key: ' ' });
    expect(radios().every((r) => r.getAttribute('aria-checked') === 'false')).toBe(true);
    (radios()[0] as HTMLElement).focus();
    fireEvent.keyDown(radios()[0] as HTMLElement, { key: 'ArrowRight' });
    await advance(DELAY_MS);
    expect(document.activeElement).toBe(radios()[1]);
    expect(radios()[1]?.getAttribute('aria-checked')).toBe('true');
    expect(radios().map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    expect(fake.previews.at(-1)?.items[0]?.choice_ids).toEqual([RIGATONI]);
    fireEvent.keyDown(radios()[1] as HTMLElement, { key: 'End' });
    expect(document.activeElement).toBe(radios()[2]);
    expect(radios()[2]?.getAttribute('aria-checked')).toBe('true');
    fireEvent.keyDown(radios()[2] as HTMLElement, { key: 'Home' });
    expect(radios()[0]?.getAttribute('aria-checked')).toBe('true');
    // Enter wählt nicht; die Leertaste (Klick ohne Zeiger) schon.
    const enter = fireEvent.keyDown(radios()[1] as HTMLElement, { key: 'Enter' });
    expect(enter).toBe(false);
    fireEvent.click(radios()[1] as HTMLElement, { detail: 0 });
    expect(radios()[1]?.getAttribute('aria-checked')).toBe('true');
  });

  it('nimmt einen echten Tipp an, aber keinen Klick ohne Berührung im frisch geöffneten Blatt', async () => {
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    const dialog = screen.getByRole('dialog');
    const rigatoni = within(dialog).getByRole('radio', { name: 'Rigatoni' });
    fireEvent.click(rigatoni, { detail: 1 });
    expect(rigatoni.getAttribute('aria-checked')).toBe('false');
    // Der zweite Klick eines Doppeltipps zählt nie.
    fireEvent.pointerDown(dialog);
    fireEvent.click(rigatoni, { detail: 2 });
    expect(rigatoni.getAttribute('aria-checked')).toBe('false');
    fireEvent.click(rigatoni, { detail: 1 });
    expect(
      within(dialog).getByRole('radio', { name: 'Rigatoni' }).getAttribute('aria-checked'),
    ).toBe('true');
    expect(document.activeElement).toBe(within(dialog).getByRole('radio', { name: 'Rigatoni' }));
  });

  it('nennt eine offene Wahl am Zettel nur einmal, auch wenn der Server sie meldet', async () => {
    const fake = fakeApi((draft) => {
      const base = answerFor(draft);
      if (base.status !== 'ok') return base;
      const preview = OrderPreviewResponseSchema.parse({
        ...base.preview,
        quote: {
          ...base.preview.quote,
          goods: { ok: false, error: 'choice_missing', item_index: 0 },
          charge: null,
        },
        verdict: { ok: false, error: 'choice_missing' },
      });
      return { status: 'ok', preview };
    });
    render(<DraftHolder api={fake.api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    await addPasta();
    expect(within(screen.getByRole('dialog')).getByText('Bitte Nudelsorte wählen.')).toBeTruthy();
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Fertig' }));
    await advance(DELAY_MS);
    expect(within(ticket()).getAllByText(/wählen|Wahl fehlt/)).toHaveLength(2);
    expect(within(ticket()).queryByText('Wahl fehlt')).toBeNull();
  });
});

describe('NewOrderPage: Wahl, die es auf der Karte nicht mehr gibt', () => {
  it('lässt eine entfallene Option nach dem Laden der Karte weg und zeigt die Wahl wieder offen', async () => {
    const GONE = '0d1d0d1d-0d1d-4d1d-8d1d-000000000099';
    const start = createDraft(DRAFT_ID, 'pickup');
    const draft: OrderDraft = {
      ...start,
      lines: [
        {
          lineId: 'p1',
          itemId: PASTA_ID,
          variantId: PASTA_ONLY,
          quantity: 1,
          choiceIds: [GONE],
          optionIds: [],
          removedIngredientIds: [],
          note: '',
        },
      ],
      nextLineNo: 2,
    };
    const fake = fakeApi();
    render(<DraftHolder api={fake.api} initialDraft={draft} />);
    // Karte laden, dann die Vorschau nach der Tipp-Pause.
    await advance();
    await advance(DELAY_MS);
    expect(within(ticket()).getByText('Nudelsorte wählen')).toBeTruthy();
    expect(fake.previews.at(-1)?.items).toEqual([
      { item_id: PASTA_ID, variant_id: PASTA_ONLY, quantity: 1 },
    ]);
  });
});

describe('NewOrderPage: Pflicht-Auswahl, Rand', () => {
  it('nennt keine Größe „Standard“ am Knopf der Karte', async () => {
    render(<DraftHolder api={fakeApi().api} initialDraft={createDraft(DRAFT_ID, 'pickup')} />);
    await advance();
    const button = screen.getByRole('button', { name: /^9 Pasta della Casa.*aufnehmen$/ });
    expect(button.textContent).not.toContain('Standard');
  });

  it('lässt den Tab-Halt beim Fokus, wenn ein „momentan aus“-Gericht die Wahl ablehnt', async () => {
    const off: OrderingMenu = OrderingMenuSchema.parse({
      ...MENU,
      categories: MENU.categories.map((c) => ({
        ...c,
        items: c.items.map((i) => ({ ...i, available: false })),
      })),
    });
    const api: NewOrderApi = {
      ...fakeApi().api,
      getMenu: async () => ({ status: 'ok', menu: off }),
    };
    const start = createDraft(DRAFT_ID, 'pickup');
    const draft: OrderDraft = {
      ...start,
      lines: [
        {
          lineId: 'p1',
          itemId: PASTA_ID,
          variantId: PASTA_ONLY,
          quantity: 1,
          choiceIds: [],
          optionIds: [],
          removedIngredientIds: [],
          note: '',
        },
      ],
      nextLineNo: 2,
    };
    render(<DraftHolder api={api} initialDraft={draft} />);
    await advance();
    fireEvent.click(within(ticket()).getByRole('button', { name: /: Extras und Notiz$/ }));
    await advance();
    const group = within(screen.getByRole('dialog')).getByRole('radiogroup', {
      name: 'Nudelsorte',
    });
    const radios = within(group).getAllByRole('radio');
    expect(radios[0]?.getAttribute('aria-disabled')).toBe('true');
    (radios[0] as HTMLElement).focus();
    fireEvent.keyDown(radios[0] as HTMLElement, { key: 'ArrowRight' });
    const after = within(group).getAllByRole('radio');
    expect(document.activeElement).toBe(after[1]);
    expect(after.map((r) => r.tabIndex)).toEqual([-1, 0, -1]);
    expect(after[1]?.getAttribute('aria-checked')).toBe('false');
  });
});
