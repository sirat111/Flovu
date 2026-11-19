import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { OrderPreviewResponseSchema, type OrderQuoteDraft } from '@fluvo/schemas';
import type { NewOrderApi, PreviewOrderResult } from '../api/new-order';
import {
  addItem,
  clearManualTotal,
  createDraft,
  setManualTotal,
  type DraftEdit,
  type OrderDraft,
} from './order-draft';
import { createPreviewMemo, useOrderPreview } from './use-order-preview';

// Vorschau mit gesetztem Gesamtpreis (ADR 0048): Ist am Entwurf ein Betrag gesetzt, geht er als
// `manual_total_cents` mit in `POST /api/orders/preview`; der Server nennt zahlbaren und berechneten
// Betrag. Setzen, Ändern und Zurücknehmen sind eine neue Fassung: die Seite fragt neu, und bis die
// Antwort da ist, steht die alte nicht mehr da — auch nicht aus dem Zwischenspeicher der Eingabe. Die Uhr
// ist gefälscht (Fake-Timer). Erfundene Testdaten.

const DELAY_MS = 400;
const DRAFT_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000b1';
const ITEM = '0f6f0f6f-0f6f-4f6f-8f6f-000000000023';
const LARGE = '0a7a0a7a-0a7a-4a7a-8a7a-000000002302';

const COMPUTED = 1400;

// Antwort des Servers zum gefragten Zettel: mit gesetztem, abweichendem Betrag `manual_total`.
function answer(draft: OrderQuoteDraft): PreviewOrderResult {
  const manual = draft.manual_total_cents;
  const preview = OrderPreviewResponseSchema.parse({
    quote: {
      open: true,
      order_type: 'pickup',
      goods: { ok: true, lines: [], item_totals: [], subtotal_cents: COMPUTED, tax_cents: 0 },
      charge: { kind: 'collect', computed_total_cents: COMPUTED, exceeds_limits: false },
    },
    verdict: { ok: true },
    contact_name_expected: true,
    combo_suggestions: [],
    chosen_combos: { ok: true, groups: [] },
    time: { now: { open: true }, raster_minutes: [], preselected_minutes: null, requested: null },
    manual_total:
      manual === undefined || manual === COMPUTED
        ? null
        : { total_cents: manual, computed_total_cents: COMPUTED },
  });
  return { status: 'ok', preview };
}

function fakeApi(calls: OrderQuoteDraft[]): NewOrderApi {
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
      return answer(draft);
    },
    async createOrder() {
      return { status: 'unclear' };
    },
    async getOrderDetail() {
      return { status: 'not_found' };
    },
  };
}

function ok(edit: DraftEdit): OrderDraft {
  if (!edit.ok) throw new Error(`test setup: ${edit.reason}`);
  return edit.draft;
}

function pickup(): OrderDraft {
  return ok(addItem(createDraft(DRAFT_ID, 'pickup'), ITEM, LARGE));
}

async function advance(ms: number): Promise<void> {
  await act(async () => {
    await vi.advanceTimersByTimeAsync(ms);
  });
}

function render(draft: OrderDraft, calls: OrderQuoteDraft[]) {
  const memo = createPreviewMemo(() => 1_000_000);
  return renderHook(
    ({ current }: { current: OrderDraft }) =>
      useOrderPreview(fakeApi(calls), current, () => undefined, DELAY_MS, memo),
    { initialProps: { current: draft } },
  );
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  vi.useRealTimers();
});

describe('useOrderPreview: gesetzter Gesamtpreis', () => {
  it('schickt manual_total_cents mit, wenn am Entwurf ein Betrag gesetzt ist', async () => {
    const calls: OrderQuoteDraft[] = [];
    const { result } = render(ok(setManualTotal(pickup(), 1250)), calls);
    await advance(DELAY_MS);

    expect(calls).toHaveLength(1);
    expect(calls[0]).toMatchObject({ order_type: 'pickup', manual_total_cents: 1250 });
    const { state } = result.current;
    if (state.kind !== 'ready') throw new Error(`expected ready, got ${state.kind}`);
    expect(state.preview.manual_total).toEqual({
      total_cents: 1250,
      computed_total_cents: COMPUTED,
    });
  });

  it('schickt das Feld nicht ohne gesetzten Betrag', async () => {
    const calls: OrderQuoteDraft[] = [];
    render(pickup(), calls);
    await advance(DELAY_MS);

    expect(calls).toHaveLength(1);
    expect(calls[0]).not.toHaveProperty('manual_total_cents');
  });

  it('Setzen ist eine neue Fassung: die alte Antwort steht nicht mehr da, die Seite fragt neu', async () => {
    const calls: OrderQuoteDraft[] = [];
    const draft = pickup();
    const { result, rerender } = render(draft, calls);
    await advance(DELAY_MS);
    expect(result.current.state.kind).toBe('ready');
    const before = result.current.versionKey;

    rerender({ current: ok(setManualTotal(draft, 1250)) });

    expect(result.current.versionKey).not.toBe(before);
    expect(result.current.state.kind).toBe('pending');
    await advance(DELAY_MS);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ manual_total_cents: 1250 });
    expect(result.current.state.kind).toBe('ready');
  });

  it('ein anderer gesetzter Betrag ist eine neue Fassung', async () => {
    const calls: OrderQuoteDraft[] = [];
    const set = ok(setManualTotal(pickup(), 1250));
    const { result, rerender } = render(set, calls);
    await advance(DELAY_MS);

    rerender({ current: ok(setManualTotal(set, 990)) });

    expect(result.current.state.kind).toBe('pending');
    await advance(DELAY_MS);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ manual_total_cents: 990 });
  });

  it('Zurücknehmen ist eine neue Fassung: die Antwort mit gesetztem Betrag steht nicht mehr da', async () => {
    const calls: OrderQuoteDraft[] = [];
    const set = ok(setManualTotal(pickup(), 1250));
    const { result, rerender } = render(set, calls);
    await advance(DELAY_MS);
    const { state } = result.current;
    if (state.kind !== 'ready') throw new Error('test setup: no answer');
    expect(state.preview.manual_total).not.toBeNull();

    rerender({ current: ok(clearManualTotal(set)) });

    expect(result.current.state.kind).toBe('pending');
    await advance(DELAY_MS);
    expect(calls).toHaveLength(2);
    expect(calls[1]).not.toHaveProperty('manual_total_cents');
    const after = result.current.state;
    if (after.kind !== 'ready') throw new Error(`expected ready, got ${after.kind}`);
    expect(after.preview.manual_total).toBeNull();
  });
});

// Nach der Rückkehr der Verbindung gilt keine Antwort von vor der Störung (ADR 0013): sofort `pending`,
// genau eine neue Anfrage — auch wenn bei der Rückkehr gerade gebremst wird.
describe('useOrderPreview: Rückkehr der Verbindung', () => {
  function renderOnline(api: NewOrderApi, draft: OrderDraft) {
    const memo = createPreviewMemo(() => 1_000_000);
    const online: { offline: boolean } = { offline: false };
    return renderHook(
      ({ offline }: { offline: boolean }) =>
        useOrderPreview(api, draft, () => undefined, DELAY_MS, memo, undefined, offline),
      { initialProps: online },
    );
  }

  it('ready → offline → online: sofort pending, genau eine neue Anfrage', async () => {
    const calls: OrderQuoteDraft[] = [];
    const { result, rerender } = renderOnline(fakeApi(calls), ok(setManualTotal(pickup(), 1250)));
    await advance(DELAY_MS);
    expect(result.current.state.kind).toBe('ready');
    expect(calls).toHaveLength(1);

    rerender({ offline: true });
    expect(result.current.state.kind).toBe('offline');
    rerender({ offline: false });

    expect(result.current.state.kind).toBe('pending');
    await advance(DELAY_MS);
    expect(calls).toHaveLength(2);
    expect(calls[1]).toMatchObject({ manual_total_cents: 1250 });
    expect(result.current.state.kind).toBe('ready');
    await advance(DELAY_MS * 3);
    expect(calls).toHaveLength(2);
  });

  it('Rückkehr während der Bremse: die alte Antwort steht nicht wieder da; nach der Frist genau eine Anfrage', async () => {
    const calls: OrderQuoteDraft[] = [];
    let releaseFirst: (value: PreviewOrderResult) => void = () => undefined;
    const base = fakeApi(calls);
    const api: NewOrderApi = {
      ...base,
      previewOrder(draft) {
        calls.push(draft);
        if (calls.length === 1) {
          return new Promise<PreviewOrderResult>((resolve) => {
            releaseFirst = resolve;
          });
        }
        return Promise.resolve(answer(draft));
      },
    };
    const memo = createPreviewMemo(() => 1_000_000);
    const first = pickup();
    const second = ok(setManualTotal(first, 1250));
    const { result, rerender } = renderHook(
      ({ current, offline }: { current: OrderDraft; offline: boolean }) =>
        useOrderPreview(api, current, () => undefined, DELAY_MS, memo, undefined, offline),
      { initialProps: { current: first, offline: false } },
    );
    await advance(DELAY_MS);
    // Der Zettel ändert sich, die Antwort dazu steht; die überholte erste Anfrage wird gebremst.
    rerender({ current: second, offline: false });
    await advance(DELAY_MS);
    expect(result.current.state.kind).toBe('ready');
    await act(async () => {
      releaseFirst({ status: 'rate_limited', retryAfterSeconds: 30 });
      await vi.advanceTimersByTimeAsync(0);
    });
    expect(calls).toHaveLength(2);

    rerender({ current: second, offline: true });
    rerender({ current: second, offline: false });

    expect(result.current.state.kind).not.toBe('ready');
    await advance(30_000);
    expect(calls).toHaveLength(3);
    expect(result.current.state.kind).toBe('ready');
  });
});

// Offline leert den ganzen Vorschau-Speicher: auch eine andere Eingabe steht danach nicht mit dem
// Betrag von vor der Störung da.
describe('useOrderPreview: gemerkte Antworten nach einer Störung', () => {
  const OTHER_ID = '0e5e0e5e-0e5e-4e5e-8e5e-0000000000b2';

  it('Eingabe B hat eine Summe; offline und zurück auf A; Umschalten auf B: pending und neue Anfrage', async () => {
    const calls: OrderQuoteDraft[] = [];
    const api = fakeApi(calls);
    const memo = createPreviewMemo(() => 1_000_000);
    const draftB = ok(addItem(createDraft(OTHER_ID, 'pickup'), ITEM, LARGE));
    const draftA = pickup();

    const b = renderHook(() =>
      useOrderPreview(api, draftB, () => undefined, DELAY_MS, memo, undefined, false),
    );
    await advance(DELAY_MS);
    expect(b.result.current.state.kind).toBe('ready');
    expect(calls).toHaveLength(1);
    b.unmount();

    const a = renderHook(
      ({ offline }: { offline: boolean }) =>
        useOrderPreview(api, draftA, () => undefined, DELAY_MS, memo, undefined, offline),
      { initialProps: { offline: true } },
    );
    a.rerender({ offline: false });
    await advance(DELAY_MS);
    const afterA = calls.length;
    a.unmount();

    const again = renderHook(() =>
      useOrderPreview(api, draftB, () => undefined, DELAY_MS, memo, undefined, false),
    );

    expect(again.result.current.state.kind).toBe('pending');
    await advance(DELAY_MS);
    expect(calls).toHaveLength(afterA + 1);
    expect(again.result.current.state.kind).toBe('ready');
  });
});
