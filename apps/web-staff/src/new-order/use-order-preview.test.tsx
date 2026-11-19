import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderPreviewResponseSchema, type OrderQuoteDraft } from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import { addItem, createDraft, setPlace, type OrderDraft } from './order-draft';
import { createPreviewMemo, useOrderPreview } from './use-order-preview';

// Vorschau des Servers zu einem Entwurf: Nach einer sicheren Ablehnung beim Anlegen darf keine alte
// Summe stehen bleiben (Regel 5) — auch nicht, während der Server bremst (429), und auch nicht aus
// dem Zwischenspeicher der Eingabe. Die Uhr ist gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000a1';
const ITEM = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';
const SMALL = '0a7a0a7a-0a7a-4a7a-8a7a-000000002301';

function accepted(): PreviewOrderResult {
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 1400, tax_cents: 0 },
      charge: { kind: 'collect', computed_total_cents: 1400, exceeds_limits: false },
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

function draftWith(variant: string): OrderDraft {
  const edit = addItem(createDraft(DRAFT_ID, 'pickup'), ITEM, variant);
  if (!edit.ok) throw new Error('test setup');
  return edit.draft;
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useOrderPreview: Antwort verwerfen nach einer Ablehnung', () => {
  it('retry während der Bremse: verwirft die stehende Summe und den gemerkten Eintrag; fragt erst nach der Frist', async () => {
    const calls: OrderQuoteDraft[] = [];
    let releaseFirst: (value: PreviewOrderResult) => void = () => undefined;
    const api: NewOrderApi = {
      async getMenu() {
        return { status: 'error' };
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
      previewOrder(draft) {
        calls.push(draft);
        if (calls.length === 1) {
          return new Promise<PreviewOrderResult>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return Promise.resolve(accepted());
      },
      async createOrder() {
        return { status: 'unclear' };
      },
      async getOrderDetail() {
        return { status: 'not_found' };
      },
    };
    const memo = createPreviewMemo(() => 1_000_000);
    const { result, rerender } = renderHook(
      ({ draft }: { draft: OrderDraft }) =>
        useOrderPreview(api, draft, () => undefined, DELAY_MS, memo),
      { initialProps: { draft: draftWith(LARGE) } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
    // Der Zettel ändert sich, die Antwort dazu steht; die überholte erste Anfrage wird gebremst.
    rerender({ draft: draftWith(SMALL) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
    expect(result.current.state.kind).toBe('ready');
    await act(async () => {
      releaseFirst({ status: 'rate_limited', retryAfterSeconds: 30 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state.kind).toBe('ready');
    expect(memo.entries.has(DRAFT_ID)).toBe(true);

    act(() => {
      result.current.retry();
    });

    expect(result.current.state.kind).toBe('rate_limited');
    expect(memo.entries.has(DRAFT_ID)).toBe(false);
    expect(calls).toHaveLength(2);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(30_000);
    });
    expect(calls).toHaveLength(3);
    expect(result.current.state.kind).toBe('ready');
  });
});

describe('useOrderPreview: Antworten einer verworfenen Generation', () => {
  it('retry während der Bremse: eine noch laufende Antwort bleibt weder stehen noch wird sie gemerkt', async () => {
    const releases: ((value: PreviewOrderResult) => void)[] = [];
    const api: NewOrderApi = {
      async getMenu() {
        return { status: 'error' };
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
      previewOrder() {
        return new Promise<PreviewOrderResult>((resolve) => {
          releases.push(resolve);
        });
      },
      async createOrder() {
        return { status: 'unclear' };
      },
      async getOrderDetail() {
        return { status: 'not_found' };
      },
    };
    const memo = createPreviewMemo(() => 1_000_000);
    const { result, rerender } = renderHook(
      ({ draft }: { draft: OrderDraft }) =>
        useOrderPreview(api, draft, () => undefined, DELAY_MS, memo),
      { initialProps: { draft: draftWith(LARGE) } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
    rerender({ draft: draftWith(SMALL) });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
    // Die überholte erste Anfrage wird gebremst; die zweite (zum stehenden Zettel) läuft noch.
    await act(async () => {
      releases[0]?.({ status: 'rate_limited', retryAfterSeconds: 30 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(result.current.state.kind).toBe('rate_limited');

    act(() => {
      result.current.retry();
    });
    await act(async () => {
      releases[1]?.(accepted());
      await vi.advanceTimersByTimeAsync(0);
    });

    expect(result.current.state.kind).toBe('rate_limited');
    expect(memo.entries.has(DRAFT_ID)).toBe(false);
  });
});

describe('useOrderPreview: Lieferung ohne Ort', () => {
  const PLACE = {
    zone_id: '0d1d0d1d-0d1d-4d1d-8d1d-0000000000a1',
    name: 'Altdorf (erfunden)',
    postal_code: '99911',
  };

  function awaitingPlace(): PreviewOrderResult {
    const preview = OrderPreviewResponseSchema.parse({
      quote: {
        open: true,
        order_type: 'delivery',
        delivery: { awaiting_place: true },
        goods: { ok: true, lines: [], item_totals: [], subtotal_cents: 1400, tax_cents: 0 },
        charge: null,
      },
      verdict: { ok: false, incomplete: 'delivery_place_missing' },
      contact_name_expected: true,
      combo_suggestions: [],
      chosen_combos: { ok: true, groups: [] },
      time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
      manual_total: null,
    });
    return { status: 'ok', preview };
  }

  function deliveryWithoutPlace(): OrderDraft {
    const edit = addItem(createDraft(DRAFT_ID, 'delivery'), ITEM, LARGE);
    if (!edit.ok) throw new Error('test setup');
    return edit.draft;
  }

  function withPlace(draft: OrderDraft): OrderDraft {
    const edit = setPlace(draft, PLACE);
    if (!edit.ok) throw new Error('test setup');
    return edit.draft;
  }

  function apiCounting(calls: OrderQuoteDraft[]): NewOrderApi {
    return {
      async getMenu() {
        return { status: 'error' };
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
      async previewOrder(draft) {
        calls.push(draft);
        return awaitingPlace();
      },
      async createOrder() {
        return { status: 'unclear' };
      },
      async getOrderDetail() {
        return { status: 'not_found' };
      },
    };
  }

  it('fragt ohne Adresse und steht mit der Antwort als `ready` da', async () => {
    const calls: OrderQuoteDraft[] = [];
    const { result } = renderHook(() =>
      useOrderPreview(apiCounting(calls), deliveryWithoutPlace(), () => undefined, DELAY_MS),
    );
    expect(result.current.state.kind).toBe('pending');

    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });

    expect(calls[0]).toEqual({
      order_type: 'delivery',
      items: [{ item_id: ITEM, variant_id: LARGE, quantity: 1 }],
    });
    expect(result.current.state.kind).toBe('ready');
  });

  it('nimmt mit einem Ort den gemerkten Warenwert nicht für die neue Fassung, sondern fragt neu', async () => {
    const calls: OrderQuoteDraft[] = [];
    const api = apiCounting(calls);
    const memo = createPreviewMemo(() => 1_000_000);
    const noPlace = deliveryWithoutPlace();
    const { result, rerender } = renderHook(
      ({ draft }: { draft: OrderDraft }) =>
        useOrderPreview(api, draft, () => undefined, DELAY_MS, memo),
      { initialProps: { draft: noPlace } },
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
    expect(calls).toHaveLength(1);

    rerender({ draft: withPlace(noPlace) });
    expect(result.current.state.kind).toBe('pending');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });

    expect(calls).toHaveLength(2);
    expect(calls[1]).toHaveProperty('delivery_address');
  });

  it('zeigt beim Zurückschalten den gemerkten Warenwert sofort, ohne neue Anfrage', async () => {
    const calls: OrderQuoteDraft[] = [];
    const api = apiCounting(calls);
    const memo = createPreviewMemo(() => 1_000_000);
    const draft = deliveryWithoutPlace();
    const first = renderHook(() => useOrderPreview(api, draft, () => undefined, DELAY_MS, memo));
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS);
    });
    first.unmount();

    const second = renderHook(() => useOrderPreview(api, draft, () => undefined, DELAY_MS, memo));
    expect(second.result.current.state.kind).toBe('ready');
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS * 2);
    });
    expect(calls).toHaveLength(1);
  });

  it('offline: keine Anfrage und kein Betrag, auch ohne Ort', async () => {
    const calls: OrderQuoteDraft[] = [];
    const { result } = renderHook(() =>
      useOrderPreview(
        apiCounting(calls),
        deliveryWithoutPlace(),
        () => undefined,
        DELAY_MS,
        undefined,
        undefined,
        true,
      ),
    );
    await act(async () => {
      await vi.advanceTimersByTimeAsync(DELAY_MS * 2);
    });
    expect(calls).toEqual([]);
    expect(result.current.state.kind).toBe('offline');
  });
});
