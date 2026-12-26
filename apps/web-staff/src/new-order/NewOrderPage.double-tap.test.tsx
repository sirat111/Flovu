import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { useRef, useState } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  OrderingMenuSchema,
  OrderPreviewResponseSchema,
  type CreateOrderBody,
  type OrderingMenu,
  type OrderQuoteDraft,
} from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { fingerTap } from '../../test/finger-tap';
import { historySettled } from '../../test/history-settle';
import { NewOrderPage } from './NewOrderPage';
import { addItem, createDraft, setStep, type OrderDraft } from './order-draft';
import { itemTotalsFor, LINE_WITHOUT_REMOVALS } from './preview-fixtures.test-support';

// Der zweite Tipp eines Doppeltipps trifft auf „Neue Bestellung“ dieselbe Stelle, und dort liegt nach „Weiter“ oder
// einem geschlossenen Blatt „Bestellung anlegen“: Eine vollständige Eingabe ginge ohne Rückfrage an die Küche. Schnelle
// Tipps auf Mengen und Artikel zählen weiter alle. Die Uhr ist gefälscht. Erfundene Testdaten.

const DELAY_MS = 400;
const FIRST_DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d1';
const SECOND_DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000d2';
const FUNGHI_ID = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const FUNGHI_LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const FUNGHI = 'Pizza Funghi (erfunden)';

const MENU: OrderingMenu = OrderingMenuSchema.parse({
  categories: [
    {
      id: '0f6f0f6f-0f6f-4f6f-8f6f-000000000001',
      name: 'Pizza',
      items: [
        {
          id: FUNGHI_ID,
          name: FUNGHI,
          item_number: '23',
          available: true,
          variants: [{ id: FUNGHI_LARGE, name: 'groß', price_cents: 1150 }],
          options: [],
          ingredients: [],
        },
      ],
    },
  ],
  incomplete: [],
});

function accepted(draft: OrderQuoteDraft): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'takeaway',
      goods: {
        ok: true,
        lines: draft.items.map((item) => ({
          item_name: FUNGHI,
          item_number: '23',
          variant_name: 'groß',
          quantity: item.quantity,
          unit_price_cents: 1150,
          tax_rate: 'reduced',
          piece_total_cents: 1150,
          line_total_cents: 1150 * item.quantity,
          tax_cents: 0,
          options_snapshot: [],
          ...LINE_WITHOUT_REMOVALS,
        })),
        item_totals: itemTotalsFor(draft.items, (item) => 1150 * item.quantity),
        subtotal_cents: 1150,
        tax_cents: 0,
      },
      charge: { kind: 'collect', computed_total_cents: 1150, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: false,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total: null,
  });
  return { status: 'ok', preview };
}

function fakeApi() {
  const created: CreateOrderBody[] = [];
  const api: NewOrderApi = {
    getMenu: async () => ({ status: 'ok', menu: MENU }),
    getDeliveryPlaces: async () => ({ status: 'ok', places: [], incompleteCount: 0 }),
    searchMenu: async () => ({ status: 'ok', suggestions: [] }),
    searchStreets: async () => ({ status: 'ok', suggestions: [] }),
    previewOrder: async (draft) => accepted(draft),
    async createOrder(body) {
      created.push(body);
      return { status: 'unclear' };
    },
    getOrderDetail: async () => ({ status: 'not_found' }),
  };
  return { api, created };
}

// Zum Mitnehmen, mit einer Position: Es fehlt nichts, „Bestellung anlegen“ fragt nicht nach.
function complete(id: string, step: 'items' | 'customer'): OrderDraft {
  const added = addItem(createDraft(id, 'takeaway'), FUNGHI_ID, FUNGHI_LARGE);
  if (!added.ok) throw new Error(added.reason);
  return setStep(added.draft, step);
}

// Hält die offenen Eingaben wie die Hülle; „Verwerfen“ zeigt die nächste.
function Host({ api, drafts }: { readonly api: NewOrderApi; readonly drafts: OrderDraft[] }) {
  const [open, setOpen] = useState(drafts);
  const openRef = useRef(drafts);
  const commit = (next: OrderDraft[]) => {
    openRef.current = next;
    setOpen(next);
  };
  const replace = (expected: OrderDraft, next: OrderDraft) => {
    if (openRef.current[0] !== expected) return false;
    commit([next, ...openRef.current.slice(1)]);
    return true;
  };
  const [draft] = open;
  if (draft === undefined) return null;
  return (
    <NewOrderPage
      timezone="Europe/Berlin"
      api={api}
      draft={draft}
      onDraftChange={replace}
      onBeginSend={(_id, expected, sending) => replace(expected, sending)}
      onDraftUpdate={(_id, change) => {
        const [current] = openRef.current;
        if (current !== undefined) replace(current, change(current));
      }}
      previewDelayMs={DELAY_MS}
      onSessionExpired={() => undefined}
      onNewOrder={() => undefined}
      onShowOverview={() => undefined}
      onDiscard={() => commit(openRef.current.slice(1))}
    />
  );
}

async function advance(ms = 0): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

async function show(...drafts: OrderDraft[]) {
  const fake = fakeApi();
  render(<Host api={fake.api} drafts={drafts} />);
  await advance(DELAY_MS);
  return fake;
}

const HERE = { x: 1000, y: 640 };
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const createButton = () => button('Bestellung anlegen');
const inSheet = (name: string) => within(screen.getByRole('dialog')).getByRole('button', { name });

beforeEach(() => {
  vi.useFakeTimers();
  window.history.replaceState(null, '', '/neu');
});

afterEach(async () => {
  vi.useRealTimers();
  await historySettled();
  window.history.replaceState(null, '', '/');
});

describe('NewOrderPage: Doppeltipp', () => {
  it.each([
    { name: 'Weiter', open: () => undefined, target: () => button(/^Weiter/), step: 'items' },
    {
      name: 'Fertig',
      open: () => fireEvent.click(button(/: Extras und Notiz$/)),
      target: () => inSheet('Fertig'),
      step: 'customer',
    },
    {
      name: 'Übernehmen',
      open: () => {
        fireEvent.click(button(/Gesamtpreis ändern$/));
        fireEvent.change(screen.getByRole('textbox', { name: /^Gesamtpreis in Euro/ }), {
          target: { value: '9,50' },
        });
      },
      target: () => inSheet('Übernehmen'),
      step: 'customer',
    },
    {
      name: 'Weiter aufnehmen',
      open: () => fireEvent.click(button('Eingabe verwerfen')),
      target: () => inSheet('Weiter aufnehmen'),
      step: 'customer',
    },
  ] as const)(
    'legt mit dem zweiten Tipp auf „$name“ keine Bestellung an',
    async ({ open, target, step }) => {
      const { created } = await show(complete(FIRST_DRAFT_ID, step));
      open();
      await advance();
      fingerTap(target(), { detail: 1, ...HERE, atMs: 1000 });
      await advance(DELAY_MS);
      expect(screen.queryByRole('dialog')).toBeNull();
      fingerTap(createButton(), { detail: 1, ...HERE, atMs: 1200 });
      await advance();
      expect(created).toEqual([]);

      // Danach zählt ein Tipp wieder.
      fingerTap(createButton(), { detail: 1, ...HERE, atMs: 2000 });
      await advance();
      expect(created).toHaveLength(1);
    },
  );

  it('legt mit dem zweiten Tipp auf „Verwerfen“ nicht die nächste offene Eingabe an', async () => {
    const { created } = await show(
      complete(FIRST_DRAFT_ID, 'customer'),
      complete(SECOND_DRAFT_ID, 'customer'),
    );
    fireEvent.click(button('Eingabe verwerfen'));
    fingerTap(inSheet('Verwerfen'), { detail: 1, ...HERE, atMs: 1000 });
    await advance(DELAY_MS);
    fingerTap(createButton(), { detail: 1, ...HERE, atMs: 1200 });
    await advance();
    expect(created).toEqual([]);

    fingerTap(createButton(), { detail: 1, ...HERE, atMs: 2000 });
    await advance();
    expect(created).toHaveLength(1);
  });

  it('zählt schnelle Tipps auf denselben Artikel und auf „Eins mehr“ alle', async () => {
    await show(complete(FIRST_DRAFT_ID, 'items'));
    const quantity = () =>
      within(screen.getByRole('group', { name: /^Menge 23 / })).getByText(/^\d+$/).textContent;
    for (const [index, detail] of [1, 2, 3].entries()) {
      fingerTap(button(/^23 .*, groß /), { detail, ...HERE, atMs: 1000 + index * 150 });
    }
    expect(quantity()).toBe('4');
    for (const [index, detail] of [1, 2, 3].entries()) {
      fingerTap(button(/^Eins mehr/), { detail, ...HERE, atMs: 1450 + index * 150 });
    }
    expect(quantity()).toBe('7');
  });
});
